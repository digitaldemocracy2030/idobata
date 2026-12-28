/**
 * いいねコントローラー
 *
 * 目的: いいねのトグル操作および状態取得APIを提供する。
 * 注意: 認証基盤が入ったら認証対応が必要。
 */

import type { Request, Response } from "express";
import mongoose from "mongoose";
import { parseLikeTargetType } from "../constants/likeTargetTypes.js";
import Like from "../models/Like.js";
import { includesOpinionNotShown } from "../services/opinionVisibilityService.js";

// TODO: 認証基盤が入ったら認証対応
export const toggleLike = async (req: Request, res: Response) => {
  const { userId } = req.body;
  const { targetId } = req.params;
  const targetType = parseLikeTargetType(req.params.targetType);

  if (!userId) {
    return res.status(400).json({ message: "userId is required" });
  }
  // userId は DB の検索条件に使うため、文字列以外（{ $ne: null } などのクエリ演算子）は拒否する
  if (typeof userId !== "string") {
    return res.status(400).json({ message: "userId must be a string" });
  }
  if (!targetType) {
    return res.status(400).json({ message: "Invalid target type" });
  }

  if (!mongoose.Types.ObjectId.isValid(targetId)) {
    return res.status(400).json({ message: "Invalid target ID format" });
  }

  try {
    const existingLike = await Like.findOne({
      userId,
      targetId,
      targetType,
    });

    if (existingLike) {
      await Like.findByIdAndDelete(existingLike._id);

      const count = await Like.countDocuments({ targetId, targetType });

      return res.status(200).json({
        liked: false,
        count,
      });
    }

    await Like.create({
      userId,
      targetId,
      targetType,
    });

    const count = await Like.countDocuments({ targetId, targetType });

    return res.status(201).json({
      liked: true,
      count,
    });
  } catch (error) {
    console.error(
      "Error toggling like for %s %s:",
      targetType,
      targetId,
      error
    );
    res.status(500).json({
      message: "Error toggling like status",
      error: (error as Error).message,
    });
  }
};

// TODO: 認証基盤が入ったら認証対応
export const getLikeStatus = async (req: Request, res: Response) => {
  const { userId } = req.query;
  const { targetId } = req.params;
  const targetType = parseLikeTargetType(req.params.targetType);

  if (!targetType) {
    return res.status(400).json({ message: "Invalid target type" });
  }
  // userId は省略できる。指定するなら 1 つの文字列だけを受け付ける（?userId=a&userId=b などは拒否する）
  if (userId !== undefined && typeof userId !== "string") {
    return res.status(400).json({ message: "userId must be a string" });
  }

  if (!mongoose.Types.ObjectId.isValid(targetId)) {
    return res.status(400).json({ message: "Invalid target ID format" });
  }

  try {
    // 非公開にした意見（Issue #512）は、存在しない対象と同じく扱う
    if (
      targetType !== "question" &&
      (await includesOpinionNotShown([new mongoose.Types.ObjectId(targetId)]))
    ) {
      return res.status(404).json({ message: "Target not found" });
    }

    const count = await Like.countDocuments({ targetId, targetType });

    let liked = false;
    if (userId) {
      const userLike = await Like.findOne({
        userId,
        targetId,
        targetType,
      });
      liked = !!userLike;
    }

    res.status(200).json({
      liked,
      count,
    });
  } catch (error) {
    console.error(
      "Error getting like status for %s %s:",
      targetType,
      targetId,
      error
    );
    res.status(500).json({
      message: "Error getting like status",
      error: (error as Error).message,
    });
  }
};
