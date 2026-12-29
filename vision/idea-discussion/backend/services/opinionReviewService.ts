/**
 * 抽出した意見（課題・解決策）を、管理者が確かめてから公開する操作（Issue #512 の第 2 段階）
 *
 * 目的: 公開のしかたが after_review のテーマで、抽出した意見を「確認待ち」にし、管理者がまとめて公開できるようにする。
 * 仕様:
 *   - 確認待ちの意見は、非公開の意見と同じ規則で、参加者にも AI への入力にも出さない（constants/opinionVisibility.ts）
 *   - 公開するときは、管理者が読んだ版（version）を条件にする。会話の続きで文が書き換わっていたら公開しない。
 *     管理者が読んでいない文を公開しないため
 *   - 公開した意見の文が書き換わったら、確認待ちに戻す（workers/extractionWorker.ts）
 */
import type { Types } from "mongoose";
import type { OpinionVisibility } from "../constants/opinionVisibility.js";
import Problem from "../models/Problem.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import { linkItemToQuestions } from "../workers/linkingWorker.js";
import type { OpinionType } from "./opinionHidingService.js";
import { emitOpinionsChanged } from "./socketService.js";

/** 管理者が読んで、公開すると決めた意見 */
export interface ReviewedOpinion {
  type: OpinionType;
  id: string;
  /** 管理者が読んだ文の版 */
  version: number;
}

/** 新しく抽出した意見・書き換わった意見を、確認待ちにするテーマかを調べる */
export const requiresOpinionReview = async (
  themeId: string
): Promise<boolean> =>
  (await Theme.exists({
    _id: themeId,
    opinionPublicationMode: "after_review",
  })) !== null;

/**
 * 確認待ちの意見の件数を、テーマごとに数える（管理者が、確認を忘れていないか気づけるようにするため）
 *
 * @returns テーマの ID（文字列）ごとの件数。確認待ちの無いテーマは含まない
 */
export const countPendingOpinions = async (
  themeIds: Types.ObjectId[]
): Promise<Map<string, number>> => {
  const pipeline = [
    { $match: { themeId: { $in: themeIds }, visibility: "pending" } },
    { $group: { _id: "$themeId", count: { $sum: 1 } } },
  ];
  const [problems, solutions] = await Promise.all([
    Problem.aggregate<{ _id: Types.ObjectId; count: number }>(pipeline),
    Solution.aggregate<{ _id: Types.ObjectId; count: number }>(pipeline),
  ]);
  const counts = new Map<string, number>();
  for (const { _id, count } of [...problems, ...solutions]) {
    counts.set(String(_id), (counts.get(String(_id)) ?? 0) + count);
  }
  return counts;
};

/** 見せる意見が変わったことを知らせる。失敗しても、DB の操作は済んでいるため続ける */
export const notifyOpinionsChanged = (themeId: string): void => {
  try {
    emitOpinionsChanged(themeId);
  } catch (error) {
    console.error(
      "[OpinionReviewService] Failed to notify theme %s:",
      themeId,
      error
    );
  }
};

/** 公開した意見を、1件ずつ順に重要論点へ結び付ける（まとめて公開したときに、AI を一度に呼びすぎないため） */
const linkInOrder = async (opinions: ReviewedOpinion[]): Promise<void> => {
  for (const { id, type } of opinions) {
    await linkItemToQuestions(id, type);
  }
};

/**
 * 確認待ちの意見を、まとめて公開する
 *
 * @returns approvedIds は公開した意見。skippedIds は公開しなかった意見（管理者が読んだ後に文が書き換わった、
 *          すでに確認待ちでない、このテーマに無い、のいずれか）
 */
export const approveOpinions = async (
  themeId: string,
  opinions: ReviewedOpinion[]
): Promise<{ approvedIds: string[]; skippedIds: string[] }> => {
  const approved: ReviewedOpinion[] = [];
  const skippedIds: string[] = [];
  try {
    for (const opinion of opinions) {
      const condition = {
        _id: opinion.id,
        themeId,
        version: opinion.version,
        visibility: "pending" as const,
      };
      const update = {
        $set: { visibility: "public" satisfies OpinionVisibility },
      } as const;
      const options = { timestamps: false };
      const { modifiedCount } =
        opinion.type === "problem"
          ? await Problem.updateOne(condition, update, options)
          : await Solution.updateOne(condition, update, options);
      if (modifiedCount === 1) approved.push(opinion);
      else skippedIds.push(opinion.id);
    }
  } finally {
    // 途中で失敗しても、先に公開した分は知らせて結び付ける。やり直しても、公開済みの意見は対象にならないため
    if (approved.length > 0) {
      notifyOpinionsChanged(themeId);
      setTimeout(() => linkInOrder(approved), 0);
    }
  }
  return { approvedIds: approved.map(({ id }) => id), skippedIds };
};
