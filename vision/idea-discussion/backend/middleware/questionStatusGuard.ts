/**
 * 重要論点の状態（下書き・公開中・取り下げ）によるアクセス制御（issue #272）
 *
 * 目的: 下書き・取り下げた論点では、レポート類（論点まとめ・イラストまとめ・市民意見レポート等）を生成させない。
 *       - 下書き: 削除できるため、生成中に削除されると生成物だけが残る（issue #276）。
 *         また、公開前の論点の内容が生成物を通じて参加者に見えることを防ぐ
 *       - 取り下げ: 取り下げた論点はレポート類の対象から外す。取り下げる前の生成物は記録として残す
 *       また、参加者に見せない論点（下書き、テーマが見せない設定の取り下げた論点）の生成物を返さない。
 * 注意: 状態を持たない既存の論点は公開中として扱う（constants/questionStatuses.ts）。
 *       論点が見つからない場合は判定せずに次へ進め、後続の処理（404 等）に任せる。
 */
import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import {
  isActiveQuestion,
  isQuestionShownToParticipants,
} from "../constants/questionStatuses.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";

/**
 * ルートパラメータ :questionId の論点が下書き・取り下げなら、レポート類の生成を 409 で断る
 */
export const rejectGenerationForInactiveQuestion = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const { questionId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    next();
    return;
  }
  try {
    const question = await SharpQuestion.findById(questionId)
      .select("status")
      .lean();
    if (question !== null && !isActiveQuestion(question)) {
      res.status(409).json({
        message:
          question.status === "withdrawn"
            ? "取り下げた重要論点では、レポート等を生成できません。"
            : "下書きの重要論点では、レポート等を生成できません。公開してから生成してください。",
      });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * ルートパラメータ :questionId の論点を参加者に見せないなら、論点の生成物を 404 で返さない
 *
 * 目的: 論点の詳細（getQuestionDetails）と同じ規則を、論点を個別に返すほかの API にも当てる。
 *       下書きの論点と、テーマが見せない設定の取り下げた論点は、存在しない論点と同じく扱う。
 * 注意: 管理者にも適用する（参加者向けの API であるため。管理者は管理画面の API で論点を確認する）。
 */
export const hideOutputsOfQuestionNotShownToParticipants = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const { questionId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    next();
    return;
  }
  try {
    const question = await SharpQuestion.findById(questionId)
      .select("themeId status")
      .lean();
    if (question === null) {
      next();
      return;
    }
    const theme = await Theme.findById(question.themeId)
      .select("showWithdrawnQuestions")
      .lean();
    if (theme === null || !isQuestionShownToParticipants(question, theme)) {
      res.status(404).json({ message: "Question not found" });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
};
