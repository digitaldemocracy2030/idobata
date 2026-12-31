/**
 * 意見（課題・解決策）を非公開にする・元に戻す操作（Issue #512）
 *
 * 目的: 個人情報や中傷が入った意見を、管理者が1件ずつ参加者から見えなくし、間違えたら元に戻せるようにする。
 * 仕様:
 *   - 文は消さない。参加者に見せるかどうかの規則は constants/opinionVisibility.ts にある
 *   - 操作したら、テーマのページを開いている参加者に、読み直すよう知らせる（文も ID も送らない）
 *   - 元に戻したら、重要論点への結び付けをやり直す。非公開の間は結び付けをしないため、その間に作った論点や
 *     書き換わった文が結び付きに反映されていないことがある
 *   - 非公開の間も、書いた本人の発言の続きで、意見の文は変わりうる（workers/extractionWorker.ts）。
 *     非公開にしたときの文の版を記録し、元に戻すときに版が進んでいたら、戻す前に作った生成物を、作り直すまで
 *     参加者に見せない（outputsStaleBefore。services/opinionOutputs.ts）。直す前の文から作られているため
 * 注意: 条件付きの1回の更新で状態を変えるため、同時に操作しても、記録は1つだけ残る。
 */
import { type PipelineStage, Types } from "mongoose";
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
import {
  findGroupSourceIds,
  versionMadeFromOpinionCondition,
} from "./otherOpinionSources.js";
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
  /** 文の版。確認待ちの意見を公開するときに、管理者が読んだ文かを確かめるために使う */
  version: number;
  visibility: OpinionVisibility;
  /** いま非公開の意見だけが持つ */
  hiding?: { reason: OpinionHidingReason; hiddenAt: Date };
}

/** 作り直しが要る生成物 */
interface StaleOutputs {
  staleOutputs: Awaited<ReturnType<typeof findOutputsMadeFromOpinion>>;
  otherOpinionsStale: boolean;
}

/** まだ非公開にしていない意見（公開中と確認待ち）の条件 */
const notHiddenCondition = { visibility: { $ne: "hidden" } } as const;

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
    "statement" | "createdAt" | "version" | "visibility" | "hiding"
  > & { _id: Types.ObjectId }
): AdminOpinion => ({
  _id: opinion._id,
  type,
  statement: opinion.statement,
  createdAt: opinion.createdAt,
  version: opinion.version,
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
 *       更新は集約パイプラインで書く。意見のいまの文の版（$version）を、同じ1回の更新の中で読むため。
 *       パイプラインの値は Mongoose が型を変換しないので、日時と ID は、呼び出し側で Date・ObjectId にして渡す。
 * @param pipeline 更新の段の一覧
 */
const updateOpinion = async (
  themeId: string,
  type: OpinionType,
  opinionId: string,
  condition: object,
  pipeline: PipelineStage[]
): Promise<OpinionOperationResult> => {
  const own = { _id: opinionId, themeId };
  const options = {
    returnDocument: "after",
    timestamps: false,
    updatePipeline: true,
  } as const;
  const updated =
    type === "problem"
      ? await Problem.findOneAndUpdate(
          { ...own, ...condition },
          pipeline,
          options
        ).lean()
      : await Solution.findOneAndUpdate(
          { ...own, ...condition },
          pipeline,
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
 * 仕様: 確認待ちの意見も非公開にできる（公開しないと決めたとき）。参加者には、件数と理由の区分だけを見せる。
 *       そのときの文の版を記録する（元に戻すときに、非公開の間に文が変わったかを確かめるため）。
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
  updateOpinion(themeId, type, opinionId, notHiddenCondition, [
    {
      $set: {
        visibility: "hidden",
        // $literal で、前の記録に足さずに置き換える
        hiding: { $literal: { reason, hiddenAt: new Date(), hiddenBy } },
      },
    },
    { $set: { "hiding.hiddenVersion": "$version" } },
  ]);

/** 非公開の間に、意見の文が変わったか（版を記録する前に非公開にした意見は、分からないので、変わったものとする） */
const hasChangedWhileHidden = ({
  version,
  hiding,
}: Pick<IProblem | ISolution, "version" | "hiding">): boolean =>
  hiding?.hiddenVersion !== version;

/**
 * 非公開にした意見を、1件だけ元に戻す。非公開にした記録は消さず、戻した日時と管理者を足す
 *
 * 仕様: 非公開の間に文が変わっていたら、戻す前に作った生成物を、作り直すまで参加者に見せない
 *       （outputsStaleBefore に、戻した日時を記録する）。変わっていなければ、前の記録のままにする。
 * @param restoredBy 操作する管理者の ID
 */
export const restoreOpinion = async (
  themeId: string,
  type: OpinionType,
  opinionId: string,
  restoredBy: Types.ObjectId
): Promise<OpinionOperationResult> => {
  const restoredAt = new Date();
  const result = await updateOpinion(
    themeId,
    type,
    opinionId,
    { visibility: "hidden" },
    [
      {
        $set: {
          visibility: "public",
          "hiding.restoredAt": restoredAt,
          "hiding.restoredBy": restoredBy,
          // hasChangedWhileHidden と同じ規則を、同じ1回の更新の中で当てる
          outputsStaleBefore: {
            $cond: [
              { $eq: ["$version", "$hiding.hiddenVersion"] },
              { $ifNull: ["$outputsStaleBefore", "$$REMOVE"] },
              restoredAt,
            ],
          },
        },
      },
    ]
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
    ...versionMadeFromOpinionCondition(type, opinionId),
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

/**
 * 指定した意見を材料にした、最新の生成物と「その他の意見」の最新の版を調べる
 *
 * @param madeBefore - 指定すると、この日時までに作ったものだけを数える
 */
const findStaleOutputs = async (
  themeId: string,
  opinionId: string,
  madeBefore?: Date
): Promise<StaleOutputs> => {
  const [staleOutputs, otherOpinions] = await Promise.all([
    findOutputsMadeFromOpinion(themeId, opinionId, madeBefore),
    OtherOpinions.findOne({ themeId }).sort({ version: -1 }).lean(),
  ]);
  return {
    staleOutputs,
    otherOpinionsStale:
      otherOpinions !== null &&
      (madeBefore === undefined || otherOpinions.createdAt <= madeBefore) &&
      otherOpinions.groups.some((group) =>
        findGroupSourceIds(otherOpinions, group).some(
          (id) => String(id) === opinionId
        )
      ),
  };
};

/** 意見を非公開にしても内容が残りうるもの（作り直しが要る生成物と、反応から抽出した意見）を調べる */
export const findHidingFollowUps = async (
  themeId: string,
  type: OpinionType,
  opinionId: string
): Promise<StaleOutputs & { derivedOpinions: AdminOpinion[] }> => {
  const [stale, derivedOpinions] = await Promise.all([
    findStaleOutputs(themeId, opinionId),
    findDerivedOpinions(themeId, type, opinionId),
  ]);
  return { ...stale, derivedOpinions };
};

/**
 * 意見を元に戻しても、作り直すまで参加者に見えない生成物を調べる
 *
 * 仕様: 非公開の間に文が変わった意見を材料にした生成物が当たる。文が変わっていなければ、何も返さない。
 * 注意: 元に戻す操作の前に呼ぶ。操作と同じ規則（hasChangedWhileHidden）で、これから付く記録を先に見積もる。
 */
export const findRestoreFollowUps = async (
  themeId: string,
  type: OpinionType,
  opinionId: string
): Promise<StaleOutputs> => {
  const own = { _id: opinionId, themeId, visibility: "hidden" } as const;
  const fields = "version hiding outputsStaleBefore";
  const opinion =
    type === "problem"
      ? await Problem.findOne(own).select(fields).lean()
      : await Solution.findOne(own).select(fields).lean();
  // 非公開でない意見は、操作が断られる
  if (opinion === null) {
    return { staleOutputs: [], otherOpinionsStale: false };
  }
  const staleBefore = hasChangedWhileHidden(opinion)
    ? new Date()
    : opinion.outputsStaleBefore;
  return staleBefore === undefined
    ? { staleOutputs: [], otherOpinionsStale: false }
    : findStaleOutputs(themeId, opinionId, staleBefore);
};
