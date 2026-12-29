/**
 * 意見（課題・解決策）を非公開にする・元に戻す API のコントローラー（管理者用、Issue #512）
 *
 * 目的: 管理者がテーマの意見を一覧し、1件ずつ非公開にする・元に戻す。
 * 注意: 必ず protect・admin を通した route だけで使う（非公開の意見の文を返すため）。
 */
import type { Request, Response } from "express";
import mongoose from "mongoose";
import {
  OPINION_HIDING_REASONS,
  isOpinionHidingReason,
} from "../constants/opinionVisibility.js";
import Theme from "../models/Theme.js";
import {
  type OpinionType,
  findHidingFollowUps,
  findRestoreFollowUps,
  hideOpinion,
  isOpinionType,
  listOpinions,
  restoreOpinion,
} from "../services/opinionHidingService.js";

/**
 * GET /api/themes/:themeId/opinions - テーマのすべての意見を、公開の状態とともに新しい順に返す
 */
export const getOpinions = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    if (!(await Theme.exists({ _id: themeId }))) {
      return res.status(404).json({ message: "Theme not found" });
    }
    return res.status(200).json({ opinions: await listOpinions(themeId) });
  } catch (error) {
    console.error("Error fetching opinions for theme %s:", themeId, error);
    return res.status(500).json({
      message: "Error fetching opinions",
      error: (error as Error).message,
    });
  }
};

/** 検証済みの、操作する意見と管理者 */
interface OpinionOperationTarget {
  themeId: string;
  type: OpinionType;
  opinionId: string;
  adminId: mongoose.Types.ObjectId;
}

/**
 * 意見を1件だけ操作し、結果を応答にする（非公開にする・元に戻すで共通）
 *
 * 応答: 200 操作した（更新後の意見と、prepareExtra の値）/ 400 ID・意見の種類の形式が不正 /
 *       404 テーマに意見が無い / 409 すでにその状態になっている / 500 失敗した
 * @param prepareExtra 応答に足す値を作る。操作の前に呼ぶ（後に呼ぶと、失敗したときに、
 *                     操作は済んでいるのに失敗したと伝えてしまうため）
 */
const respondToOpinionOperation = async (
  req: Request,
  res: Response,
  operation: (
    target: OpinionOperationTarget
  ) => ReturnType<typeof restoreOpinion>,
  statusMismatchMessage: string,
  prepareExtra: (target: OpinionOperationTarget) => Promise<object>
) => {
  const { themeId, type, opinionId } = req.params;
  if (
    !mongoose.Types.ObjectId.isValid(themeId) ||
    !mongoose.Types.ObjectId.isValid(opinionId)
  ) {
    return res.status(400).json({ message: "Invalid ID format" });
  }
  if (!isOpinionType(type)) {
    return res.status(400).json({ message: "Invalid opinion type" });
  }
  // protect・admin を通った後のため、管理者の ID は必ずある
  const adminId = req.user?.id;
  if (!adminId) {
    return res.status(401).json({ message: "Not authorized" });
  }

  // ObjectId の16進数は大文字でも同じものを指すため、DB の値と同じ小文字にそろえる
  // （テーマの ID は通知するルームの名前に、意見の ID は材料の ID との照合に使う）
  const target = {
    themeId: themeId.toLowerCase(),
    type,
    opinionId: opinionId.toLowerCase(),
    adminId: new mongoose.Types.ObjectId(String(adminId)),
  };
  try {
    const extra = await prepareExtra(target);
    const result = await operation(target);
    switch (result.kind) {
      case "done":
        return res.status(200).json({ ...result.opinion, ...extra });
      case "statusMismatch":
        return res.status(409).json({ message: statusMismatchMessage });
      case "opinionNotFound":
        return res.status(404).json({ message: "Opinion not found" });
      default: {
        const exhaustive: never = result;
        return exhaustive;
      }
    }
  } catch (error) {
    console.error("Error updating opinion %s:", opinionId, error);
    return res.status(500).json({
      message: "Error updating opinion",
      error: (error as Error).message,
    });
  }
};

/**
 * POST /api/themes/:themeId/opinions/:type/:opinionId/hide - 意見を1件だけ非公開にする
 *
 * 入力: ボディの reason（必須。理由の区分。参加者には件数とともに見せる）
 * 応答: 更新後の意見に、作り直しが要る生成物（staleOutputs・otherOpinionsStale）と、
 *       この意見への反応から抽出した公開中の意見（derivedOpinions）を添える
 */
export const hideOpinionByAdmin = async (req: Request, res: Response) => {
  const reason: unknown = req.body?.reason;
  if (!isOpinionHidingReason(reason)) {
    return res.status(400).json({
      message: `reason は次のいずれかを指定してください: ${OPINION_HIDING_REASONS.join(", ")}`,
    });
  }
  return respondToOpinionOperation(
    req,
    res,
    ({ themeId, type, opinionId, adminId }) =>
      hideOpinion(themeId, type, opinionId, reason, adminId),
    "この意見はすでに非公開です。一覧を読み直してください。",
    ({ themeId, type, opinionId }) =>
      findHidingFollowUps(themeId, type, opinionId)
  );
};

/**
 * POST /api/themes/:themeId/opinions/:type/:opinionId/restore - 非公開にした意見を1件だけ元に戻す
 *
 * 応答: 更新後の意見に、元に戻しても作り直すまで参加者に見えない生成物（staleOutputs・otherOpinionsStale）を添える。
 *       非公開の間に文が変わった意見を材料にしたものが当たる。文が変わっていなければ、どちらも空
 */
export const restoreOpinionByAdmin = (req: Request, res: Response) =>
  respondToOpinionOperation(
    req,
    res,
    ({ themeId, type, opinionId, adminId }) =>
      restoreOpinion(themeId, type, opinionId, adminId),
    "この意見は非公開ではありません。一覧を読み直してください。",
    ({ themeId, type, opinionId }) =>
      findRestoreFollowUps(themeId, type, opinionId)
  );
