/**
 * 参加者に見せない意見の検索と集計（Issue #512）
 *
 * 目的: 紐付け（QuestionLink）や生成物など、意見の状態を持たないデータを読む箇所で、見せない意見を除けるようにする。
 *       規則は constants/opinionVisibility.ts にある。
 */
import type { Types } from "mongoose";
import {
  OPINION_HIDING_REASONS,
  type OpinionHidingReason,
  notShownOpinionCondition,
} from "../constants/opinionVisibility.js";
import Problem from "../models/Problem.js";
import Solution from "../models/Solution.js";

/** 非公開にした意見の、参加者に見せてよい集計（件数と、理由の区分ごとの件数） */
interface HiddenOpinionCounts {
  total: number;
  byReason: Record<OpinionHidingReason, number>;
}

/** 意見の ID のうち、参加者に見せない意見が1件でもあるかを調べる */
export const includesOpinionNotShown = async (
  opinionIds: Types.ObjectId[]
): Promise<boolean> => {
  const condition = { _id: { $in: opinionIds }, ...notShownOpinionCondition };
  const [problem, solution] = await Promise.all([
    Problem.exists(condition),
    Solution.exists(condition),
  ]);
  return problem !== null || solution !== null;
};

/** 管理者が非公開にした意見を、理由の区分ごとに数える（参加者に見せてよい値だけを返す） */
export const countHiddenOpinions = async (
  themeId: string
): Promise<HiddenOpinionCounts> => {
  const condition = { themeId, visibility: "hidden" } as const;
  const [problems, solutions] = await Promise.all([
    Problem.find(condition).select("hiding.reason").lean(),
    Solution.find(condition).select("hiding.reason").lean(),
  ]);
  const reasons = [...problems, ...solutions].map(
    (opinion) => opinion.hiding?.reason ?? "other"
  );
  const byReason = Object.fromEntries(
    OPINION_HIDING_REASONS.map((reason) => [
      reason,
      reasons.filter((candidate) => candidate === reason).length,
    ])
  ) as Record<OpinionHidingReason, number>;
  return { total: reasons.length, byReason };
};

/**
 * テーマの意見のうち、参加者に見せないものの ID を集める
 *
 * 目的: 紐付け（QuestionLink）など、意見の状態を持たないデータを数える・読むときに、見せない意見を除く。
 */
export const findOpinionIdsNotShown = async (
  themeIds: readonly (string | Types.ObjectId)[]
): Promise<Types.ObjectId[]> => {
  const condition = {
    themeId: { $in: [...themeIds] },
    ...notShownOpinionCondition,
  };
  const [problems, solutions] = await Promise.all([
    Problem.find(condition).select("_id").lean(),
    Solution.find(condition).select("_id").lean(),
  ]);
  return [...problems, ...solutions].map((opinion) => opinion._id);
};
