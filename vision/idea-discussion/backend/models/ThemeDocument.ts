/**
 * ThemeDocument モデル（issue #200）
 *
 * 目的: 管理者がテーマに添付した参考資料のテキストを保持する。
 *       チャットAIは、このテキストの全文を前提知識として参照する。
 * 注意: 原本ファイルは保存しない（機密ファイルを抱えるリスクと、ファイル配信の設計を避けるため）。
 *       text は抽出結果、または管理者が編集した結果である。
 *       sourceGuide は text から LLM が生成し、管理者が編集できる。sourceGuideStatus が ready のときだけ参加者に公開する。
 */

import mongoose from "mongoose";
import {
  THEME_DOCUMENT_FILE_TYPES,
  THEME_DOCUMENT_SOURCE_GUIDE_STATUSES,
} from "../constants/themeDocuments.js";
import type { IThemeDocument } from "../types/index.js";

const themeDocumentSchema = new mongoose.Schema<IThemeDocument>(
  {
    themeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Theme",
      required: true,
      index: true,
    },
    fileName: { type: String, required: true },
    fileType: {
      type: String,
      enum: THEME_DOCUMENT_FILE_TYPES,
      required: true,
    },
    text: { type: String, required: true },
    // ソースガイド（issue #200）。生成前・生成に失敗したときは null
    sourceGuide: {
      type: new mongoose.Schema(
        {
          summary: { type: String, required: true },
          topics: { type: [String], required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    sourceGuideStatus: {
      type: String,
      enum: THEME_DOCUMENT_SOURCE_GUIDE_STATUSES,
      default: "none",
    },
    // ソースガイドの版（意味は types/index.ts の IThemeDocument を参照）
    sourceGuideRevision: { type: Number, default: 0 },
    // 本文の版（意味は types/index.ts の IThemeDocument を参照）
    textRevision: { type: Number, default: 0 },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminUser",
    },
  },
  { timestamps: true }
);

const ThemeDocument = mongoose.model<IThemeDocument>(
  "ThemeDocument",
  themeDocumentSchema
);

export default ThemeDocument;
