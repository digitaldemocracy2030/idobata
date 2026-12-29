/**
 * 意見（課題・解決策）を非公開にする・元に戻す操作（Issue #512）
 *
 * 目的: 個人情報や中傷が入った意見を、管理者が1件ずつ参加者から見えなくし、間違えたら元に戻せるようにする。
 * 仕様:
 *   - 文は消さない。参加者に見せるかどうかの規則は constants/opinionVisibility.ts にある
 *   - 操作したら、テーマのページを開いている参加者に、読み直すよう知らせる（文も ID も送らない）
 *   - 元に戻したら、重要論点への結び付けをやり直す。非公開の間は結び付けをしないため、その間に作った論点や
 *     書き換わった文が結び付きに反映されていないことがある
 * 注意: 条件付きの1回の更新で状態を変えるため、同時に操作しても、記録は1つだけ残る。
 */
import { Types } from "mongoose";
import type {
  OpinionHidingReason,
  OpinionVisibility,
} from "../constants/opinionVisibility.js";
import {
  resolveOpinionVisibility,
  shownOpinionCondition,
} from "../constants/opinionVisibility.js";
import OtherOpinions from "../models/OtherOpinions.js";
import Problem from "../models/Problem.js";
import Solution from "../models/Solution.js";
import type { IProblem, ISolution } from "../types/index.js";
import { linkItemToQuestions } from "../workers/linkingWorker.js";
import { findOutputsMadeFromOpinion } from "./opinionOutputs.js";
import { findGroupSourceIds } from "./otherOpinionSources.js";
import { emitOpinionsChanged } from "./socketService.js";

/** 意見の種類の一覧 */
const OPINION_TYPES = ["problem", "solution"] as const;
export type OpinionType = (typeof OPINION_TYPES)[number];

/** 値が、意見の種類として正しいかを判定する */
export const isOpinionType = (value: unknown): value is OpinionType =>
  OPINION_TYPES.some((type) => type === value);

/** 管理画面に返す意見 */
interface AdminOpinion {
  _id: Types.ObjectId;
  type: OpinionType;
  statement: string;
  createdAt: Date;
  visibility: OpinionVisibility;
  /** いま非公開の意見だけが持つ */
  hiding?: { reason: OpinionHidingReason; hiddenAt: Date };
}

/** 操作の結果。statusMismatch は、すでに非公開・すでに公開で、操作できない */
type OpinionOperationResult =
  | { kind: "opinionNotFound" }
  | { kind: "statusMismatch" }
  | { kind: "done"; opinion: AdminOpinion };

/**
 * 意見の公開の状態を、管理者に返す形にする
 *
 * 注意: 元に戻した意見の以前の記録は返さない（いま非公開だと取り違えないようにするため）。
 */
export const toAdminVisibility = ({
  visibility: storedVisibility,
  hiding,
}: Pick<IProblem | ISolution, "visibility" | "hiding">): Pick<
  AdminOpinion,
  "visibility" | "hiding"
> => {
  const visibility = resolveOpinionVisibility(storedVisibility);
  return {
    visibility,
    ...(visibility === "hidden" && hiding
      ? { hiding: { reason: hiding.reason, hiddenAt: hiding.hiddenAt } }
      : {}),
  };
};

const toAdminOpinion = (
  type: OpinionType,
  opinion: Pick<
    IProblem | ISolution,
    "statement" | "createdAt" | "visibility" | "hiding"
  > & { _id: Types.ObjectId }
): AdminOpinion => ({
  _id: opinion._id,
  type,
  statement: opinion.statement,
  createdAt: opinion.createdAt,
  ...toAdminVisibility(opinion),
});

/** 課題と解決策を合わせて、管理者に返す形にし、新しい順に並べる */
const toNewestFirst = (
  problems: Parameters<typeof toAdminOpinion>[1][],
  solutions: Parameters<typeof toAdminOpinion>[1][]
): AdminOpinion[] =>
  [
    ...problems.map((problem) => toAdminOpinion("problem", problem)),
    ...solutions.map((solution) => toAdminOpinion("solution", solution)),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

/** テーマのすべての意見を、非公開のものも含めて新しい順に返す（管理者用） */
export const listOpinions = async (
  themeId: string
): Promise<AdminOpinion[]> => {
  const [problems, solutions] = await Promise.all([
    Problem.find({ themeId }).lean(),
    Solution.find({ themeId }).lean(),
  ]);
  return toNewestFirst(problems, solutions);
};

/**
 * 状態の条件に当たる意見を1件だけ更新し、テーマのページを開いている参加者に知らせる
 *
 * 注意: 更新日時は変えない（元に戻したときに、参加者への応答を非公開にする前と同じにするため）。
 */
const updateOpinion = async (
  themeId: string,
  type: OpinionType,
  opinionId: string,
  condition: object,
  $set: object
): Promise<OpinionOperationResult> => {
  const own = { _id: opinionId, themeId };
  const options = { returnDocument: "after", timestamps: false } as const;
  const updated =
    type === "problem"
      ? await Problem.findOneAndUpdate(
          { ...own, ...condition },
          { $set },
          options
        ).lean()
      : await Solution.findOneAndUpdate(
          { ...own, ...condition },
          { $set },
          options
        ).lean();
  if (updated === null) {
    const exists =
      type === "problem"
        ? await Problem.exists(own)
        : await Solution.exists(own);
    return { kind: exists === null ? "opinionNotFound" : "statusMismatch" };
  }
  // 通知に失敗しても、操作は済んでいる。参加者の画面は、次に読み直したときに変わる
  try {
    emitOpinionsChanged(themeId);
  } catch (error) {
    console.error(
      "[OpinionHidingService] Failed to notify theme %s:",
      themeId,
      error
    );
  }
  return { kind: "done", opinion: toAdminOpinion(type, updated) };
};

/**
 * 意見を1件だけ、理由の区分とともに非公開にする
 *
 * 注意: 前に非公開にして元に戻した記録があれば、新しい記録で置き換える。
 * @param themeId 意見が属するテーマの ID（呼び出し側で ObjectId 形式であることを検証済みであること）
 * @param opinionId 意見の ID（同上）
 * @param hiddenBy 操作する管理者の ID
 */
export const hideOpinion = (
  themeId: string,
  type: OpinionType,
  opinionId: string,
  reason: OpinionHidingReason,
  hiddenBy: Types.ObjectId
): Promise<OpinionOperationResult> =>
  updateOpinion(themeId, type, opinionId, shownOpinionCondition, {
    visibility: "hidden",
    hiding: { reason, hiddenAt: new Date(), hiddenBy },
  });

/**
 * 非公開にした意見を、1件だけ元に戻す。非公開にした記録は消さず、戻した日時と管理者を足す
 *
 * @param restoredBy 操作する管理者の ID
 */
export const restoreOpinion = async (
  themeId: string,
  type: OpinionType,
  opinionId: string,
  restoredBy: Types.ObjectId
): Promise<OpinionOperationResult> => {
  const result = await updateOpinion(
    themeId,
    type,
    opinionId,
    { visibility: "hidden" },
    {
      visibility: "public",
      "hiding.restoredAt": new Date(),
      "hiding.restoredBy": restoredBy,
    }
  );
  if (result.kind === "done") {
    setTimeout(() => linkItemToQuestions(opinionId, type), 0);
  }
  return result;
};

/**
 * 指定した意見に反応して始めた対話から抽出した、公開中の意見を、新しい順に返す
 *
 * 目的: 「私もそう思う」と反応した参加者が同じ内容を話すと、別の公開の意見になる。もとの意見を非公開にしても
 *       こちらは残るため、管理者に確かめてもらう。違う内容を話していることも多いので、自動では非公開にしない。
 * 仕様: その意見を材料にした「その他の意見」の要約（以前の版も含む）に反応した場合も含める。
 */
const findDerivedOpinions = async (
  themeId: string,
  type: OpinionType,
  opinionId: string
): Promise<AdminOpinion[]> => {
  const versions = await OtherOpinions.find({
    themeId,
    [type === "problem" ? "groups.problemIds" : "groups.solutionIds"]:
      opinionId,
  }).lean();
  const groupIds = versions.flatMap((version) =>
    version.groups
      .filter((group) =>
        findGroupSourceIds(version, group).some(
          (id) => String(id) === opinionId
        )
      )
      .map(({ _id }) => _id)
  );
  const condition = {
    themeId,
    ...shownOpinionCondition,
    $or: [
      {
        "originOpinion.type": type,
        "originOpinion.id": new Types.ObjectId(opinionId),
      },
      {
        "originOpinion.type": "otherOpinion" as const,
        "originOpinion.id": { $in: groupIds },
      },
    ],
  };
  const [problems, solutions] = await Promise.all([
    Problem.find(condition).lean(),
    Solution.find(condition).lean(),
  ]);
  return toNewestFirst(problems, solutions);
};

/** 意見を非公開にしても内容が残りうるもの（作り直しが要る生成物と、反応から抽出した意見）を調べる */
export const findHidingFollowUps = async (
  themeId: string,
  type: OpinionType,
  opinionId: string
): Promise<{
  staleOutputs: Awaited<ReturnType<typeof findOutputsMadeFromOpinion>>;
  otherOpinionsStale: boolean;
  derivedOpinions: AdminOpinion[];
}> => {
  const [staleOutputs, otherOpinions, derivedOpinions] = await Promise.all([
    findOutputsMadeFromOpinion(themeId, opinionId),
    OtherOpinions.findOne({ themeId }).sort({ version: -1 }).lean(),
    findDerivedOpinions(themeId, type, opinionId),
  ]);
  return {
    staleOutputs,
    derivedOpinions,
    otherOpinionsStale:
      otherOpinions?.groups.some((group) =>
        findGroupSourceIds(otherOpinions, group).some(
          (id) => String(id) === opinionId
        )
      ) ?? false,
  };
};
