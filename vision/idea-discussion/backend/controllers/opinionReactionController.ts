/**
 * 意見に付いた反応のコントローラー（Issue #275）
 *
 * 目的: 「私もそう思う」「自分の場合は少し違う」の件数を、意見ごとに管理者へ返す。
 * 注意: 参加者に件数を見せると多数派に流れやすくなるため、参加者向けの API には件数を足さない。
 */
import type { Request, Response } from "express";
import mongoose from "mongoose";
import Theme from "../models/Theme.js";
import { summarizeOpinionReactions } from "../services/opinionReactions.js";

/**
 * GET /api/themes/:themeId/opinion-reactions - 反応が付いた意見と件数を返す（管理者用）
 */
export const getOpinionReactions = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    const theme = await Theme.exists({ _id: themeId });
    if (!theme) {
      return res.status(404).json({ message: "Theme not found" });
    }

    const opinions = await summarizeOpinionReactions(themeId);
    return res.status(200).json({ opinions });
  } catch (error) {
    console.error(
      "Error fetching opinion reactions for theme %s:",
      themeId,
      error
    );
    return res.status(500).json({
      message: "Error fetching opinion reactions",
      error: (error as Error).message,
    });
  }
};
