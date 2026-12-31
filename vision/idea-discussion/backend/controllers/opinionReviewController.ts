/**
 * 確認待ちの意見（課題・解決策）を公開する API のコントローラー（管理者用、Issue #512 の第 2 段階）
 *
 * 注意: 必ず protect・admin を通した route だけで使う。
 */
import type { Request, Response } from "express";
import mongoose from "mongoose";
import { isOpinionType } from "../services/opinionHidingService.js";
import {
  type ReviewedOpinion,
  approveOpinions,
  countPendingOpinions,
} from "../services/opinionReviewService.js";

/** 1回に公開できる件数の上限 */
const MAX_APPROVALS_PER_REQUEST = 200;

/**
 * 公開する意見の一覧を検証する
 *
 * @returns 検証済みの値だけで組み立て直した一覧。1件でも不正なら null
 */
const parseReviewedOpinions = (value: unknown): ReviewedOpinion[] | null => {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_APPROVALS_PER_REQUEST
  ) {
    return null;
  }
  const opinions: ReviewedOpinion[] = [];
  for (const item of value) {
    const { type, id, version } = (item ?? {}) as Record<string, unknown>;
    if (
      !isOpinionType(type) ||
      typeof id !== "string" ||
      !mongoose.isObjectIdOrHexString(id) ||
      typeof version !== "number" ||
      !Number.isInteger(version)
    ) {
      return null;
    }
    opinions.push({ type, id: id.toLowerCase(), version });
  }
  return opinions;
};

/**
 * GET /api/themes/:themeId/opinions/pending-count - 確認待ちの意見の件数を返す
 *
 * 目的: 管理画面が、開いたままでも増えた件数に気づけるよう、意見の全件を読まずに定期的に確かめる。
 */
export const getPendingOpinionCount = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  if (!mongoose.isObjectIdOrHexString(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }
  try {
    const id = new mongoose.Types.ObjectId(themeId);
    const counts = await countPendingOpinions([id]);
    return res.status(200).json({ count: counts.get(String(id)) ?? 0 });
  } catch (error) {
    console.error("Error counting pending opinions of %s:", themeId, error);
    return res.status(500).json({
      message: "Error counting pending opinions",
      error: (error as Error).message,
    });
  }
};

/**
 * POST /api/themes/:themeId/opinions/approve - 確認待ちの意見をまとめて公開する
 *
 * 入力: ボディの opinions（{ type, id, version } の配列。version は管理者が読んだ文の版）
 * 応答: 200 公開した意見（approvedIds）と、公開しなかった意見（skippedIds）/ 400 入力が不正 / 500 失敗した
 */
export const approveOpinionsByAdmin = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  if (!mongoose.isObjectIdOrHexString(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }
  const opinions = parseReviewedOpinions(req.body?.opinions);
  if (opinions === null) {
    return res.status(400).json({
      message: `opinions は、意見の type・id・version の配列（1〜${MAX_APPROVALS_PER_REQUEST} 件）で指定してください。`,
    });
  }
  try {
    return res
      .status(200)
      .json(await approveOpinions(themeId.toLowerCase(), opinions));
  } catch (error) {
    console.error("Error approving opinions of theme %s:", themeId, error);
    return res.status(500).json({
      message: "Error approving opinions",
      error: (error as Error).message,
    });
  }
};
