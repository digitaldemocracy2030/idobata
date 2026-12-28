/**
 * インポートコントローラー
 *
 * 目的: テーマ別の汎用データインポートAPIを提供する。
 *       インポート後に非同期で抽出処理をトリガーする。
 * 注意: 種類（sourceType）の "chat" は、意見の出所が対話であることを表す値として内部で使っている
 *       （抽出は "chat" を会話の ID として読み、意見の書き手や通知先も "chat" で見分ける）。
 *       取り込みの種類としては受け付けない。
 */

import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import ImportedItem from "../models/ImportedItem.js";
import Theme from "../models/Theme.js";
import { processExtraction } from "../workers/extractionWorker.js";

/** 取り込みの種類（sourceType）に使えない値。対話から抽出した意見の印として、内部で使っている */
const RESERVED_SOURCE_TYPE = "chat";

/**
 * @description Handle theme-specific generic data import
 * @route POST /api/themes/:themeId/import/generic
 * @access Private (or Public, depending on requirements)
 */
export const importGenericDataByTheme = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const { themeId } = req.params;
  const { sourceType, content, metadata } = req.body;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res
      .status(400)
      .json({ success: false, message: "Invalid theme ID format" });
  }

  // Basic validation
  if (!sourceType || !content) {
    return res.status(400).json({
      success: false,
      message: "Missing required fields: sourceType and content",
    });
  }

  // 種類と本文は、文字列で受け取る
  if (typeof sourceType !== "string" || typeof content !== "string") {
    return res.status(400).json({
      success: false,
      message: "sourceType and content must be strings",
    });
  }

  // "chat" の行は、抽出が会話として探して見つけられず、受け付けたまま（pending）で止まる
  if (sourceType === RESERVED_SOURCE_TYPE) {
    return res.status(400).json({
      success: false,
      message: `sourceType "${RESERVED_SOURCE_TYPE}" is reserved for chat threads. Use another value such as "other_import".`,
    });
  }

  try {
    // テーマの存在と状態を確かめる。管理者による取り込みなので、draft（下書き準備）と
    // closed（締め切り後の取り込み）は許可し、archived（完全非公開）だけ拒否する（issue #245）
    const theme = await Theme.findById(themeId).select("status").lean();
    if (theme === null) {
      return res
        .status(404)
        .json({ success: false, message: "Theme not found" });
    }
    if (theme.status === "archived") {
      return res.status(409).json({
        success: false,
        message: "Cannot import into an archived theme",
      });
    }

    // Create the item in the database with themeId
    const newItem = await ImportedItem.create({
      sourceType,
      content,
      metadata: metadata || {},
      status: "pending",
      themeId, // Add themeId to the imported item
    });

    // Trigger asynchronous extraction
    setTimeout(() => {
      const jobData = {
        sourceType: newItem.sourceType,
        sourceOriginId: String(newItem._id),
        content: newItem.content,
        metadata: newItem.metadata,
        themeId: String(newItem.themeId), // Include themeId in job data
      };

      processExtraction({ data: jobData }).catch((err) => {
        console.error(
          "[Async Extraction Call] Error for imported item %s:",
          newItem._id,
          err
        );
      });
      console.log(
        `[ImportController] Triggered async extraction for item ${newItem._id} in theme ${themeId}`
      );
    }, 0);

    res.status(201).json({ success: true, data: newItem });
  } catch (error) {
    console.error("Error importing generic data for theme %s:", themeId, error);
    res.status(500).json({
      success: false,
      message: "Server error during import",
      error: (error as Error).message,
    });
  }
};
