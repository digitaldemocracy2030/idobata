/**
 * 参加者の書き込み API を、テーマの状態（status）で制限するミドルウェア（issue #245）
 *
 * 目的: 参加を受け付けていないテーマ（active 以外）に、チャット投稿やいいねが入らないようにする。
 *       - テーマが存在しない・準備中（draft）・アーカイブ済み（archived）: 404（存在しないものとして扱う）
 *       - 受付終了（closed）: 409（テーマは見えるが、書き込みは受け付けない）
 * 使い方: 書き込みのルートで、コントローラーの前に置く。
 *       - requireThemeAcceptingParticipation: ルートパラメータ :themeId のテーマを確かめる
 *       - requireLikeTargetAcceptingParticipation: :targetType・:targetId の対象が属するテーマを確かめる
 *       いいねの状態の取得には、hideLikeTargetNotShownToParticipants を置く。書き込みと同じ探し方で、
 *       無い対象と、参加者に見せない対象に、同じ 404 を返す。
 * 注意: - 管理者にも適用する（書き込みは参加者としての操作であるため）
 *       - ID の形式が不正な場合は 400 を返す。DB の読み込みに失敗した場合は next(error) に渡す
 *       - 応答の形式は themeVisibilityGuard.ts と同じ { message } とする
 */
import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import {
  type LikeTargetType,
  parseLikeTargetType,
} from "../constants/likeTargetTypes.js";
import { shownOpinionCondition } from "../constants/opinionVisibility.js";
import {
  isActiveQuestion,
  isQuestionShownToParticipants,
} from "../constants/questionStatuses.js";
import {
  isAcceptingParticipation,
  isHiddenFromParticipants,
} from "../constants/themeStatuses.js";
import Problem from "../models/Problem.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";

/**
 * テーマの状態を確かめ、書き込みを受け付けない場合は 404 か 409 を返す
 *
 * @returns 応答を返した（拒否した）場合は true
 */
const rejectIfNotAccepting = async (
  themeId: unknown,
  res: Response
): Promise<boolean> => {
  const theme = await Theme.findById(themeId).select("status").lean();
  if (theme === null || isHiddenFromParticipants(theme.status)) {
    res.status(404).json({ message: "Theme not found" });
    return true;
  }
  if (!isAcceptingParticipation(theme.status)) {
    res
      .status(409)
      .json({ message: "This theme is not accepting participation" });
    return true;
  }
  return false;
};

/**
 * ルートパラメータ :themeId のテーマが参加を受け付けていなければ、拒否する
 */
export const requireThemeAcceptingParticipation = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const { themeId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    res.status(400).json({ message: "Invalid theme ID format" });
    return;
  }
  try {
    if (!(await rejectIfNotAccepting(themeId, res))) {
      next();
    }
  } catch (error) {
    next(error);
  }
};

/** いいねの対象の種類ごとに、対象が属するテーマの ID を調べる関数（対象がなければ null） */
const likeTargetThemeFinders = {
  // 下書きの論点（issue #272）は参加者に見せていないため、存在しない対象と同じく扱う
  question: async (id: string) => {
    const question = await SharpQuestion.findById(id)
      .select("themeId status")
      .lean();
    return question && isActiveQuestion(question) ? question : null;
  },
  // 非公開にした意見（Issue #512）も、存在しない対象と同じく扱う
  problem: (id: string) =>
    Problem.findOne({ _id: id, ...shownOpinionCondition })
      .select("themeId")
      .lean(),
  solution: (id: string) =>
    Solution.findOne({ _id: id, ...shownOpinionCondition })
      .select("themeId")
      .lean(),
} as const satisfies Record<LikeTargetType, unknown>;

/**
 * いいねの対象（論点・課題・解決策）が属するテーマが参加を受け付けていなければ、拒否する
 *
 * 注意: 対象が存在しない場合は 404 を返す。いいねの取り消しも書き込みなので、同じ規則で拒否する。
 */
export const requireLikeTargetAcceptingParticipation = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const { targetId } = req.params;
  const targetType = parseLikeTargetType(req.params.targetType);
  if (!targetType) {
    res.status(400).json({ message: "Invalid target type" });
    return;
  }
  if (!mongoose.Types.ObjectId.isValid(targetId)) {
    res.status(400).json({ message: "Invalid target ID format" });
    return;
  }
  try {
    const target = await likeTargetThemeFinders[targetType](targetId);
    if (target === null) {
      res.status(404).json({ message: "Target not found" });
      return;
    }
    if (!(await rejectIfNotAccepting(target.themeId, res))) {
      next();
    }
  } catch (error) {
    next(error);
  }
};

/**
 * いいねの状態の取得で、対象が属するテーマの ID を調べる関数（対象が無い・参加者に見せないなら null）
 *
 * 注意: 書き込みとの違いは、取り下げた論点を通すこと（参加者に見せていて、読むだけにしている）。
 */
const likeTargetThemeFindersForRead = {
  ...likeTargetThemeFinders,
  question: async (id: string) => {
    const question = await SharpQuestion.findById(id)
      .select("themeId status")
      .lean();
    return question && isQuestionShownToParticipants(question)
      ? question
      : null;
  },
} as const satisfies Record<LikeTargetType, unknown>;

/**
 * いいねの状態の取得で、対象が無いか、参加者に見せないものなら、404 を返す
 *
 * 目的: 非公開にした意見・下書きの論点・準備中やアーカイブ済みのテーマの対象を、無い対象と同じ応答にする。
 *       応答が違うと、ID を順に試すだけで、参加者に見せないものがあることが分かる。
 * 注意: - 受付終了（closed）のテーマの対象と、取り下げた論点は、参加者に見せているので通す
 *       - 種類・ID の形式が不正な場合は、判定せずに次へ進める（400 はコントローラーが返す）
 *       - 管理者にも適用する（参加者向けの API で、管理者かどうかを見ていないため）
 */
export const hideLikeTargetNotShownToParticipants = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const { targetId } = req.params;
  const targetType = parseLikeTargetType(req.params.targetType);
  if (!targetType || !mongoose.Types.ObjectId.isValid(targetId)) {
    next();
    return;
  }
  try {
    const target = await likeTargetThemeFindersForRead[targetType](targetId);
    const theme =
      target && (await Theme.findById(target.themeId).select("status").lean());
    if (!theme || isHiddenFromParticipants(theme.status)) {
      res.status(404).json({ message: "Target not found" });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
};
