/**
 * テーマの参考資料を管理するルート（issue #200）
 *
 * 目的: /api/themes/:themeId/documents 以下に、参考資料の一覧・添付・テキスト編集・削除のAPIを置く。
 * 注意: 参考資料はチャットAIの前提になるため、すべて管理者（admin）だけに許可する。
 *       未認証のリクエストでファイルやボディを読まないよう、パーサーより先に認可する。
 */
import express from "express";
import {
  addThemeDocument,
  deleteThemeDocument,
  generateThemeDocumentSourceGuides,
  listThemeDocuments,
  regenerateThemeDocumentSourceGuide,
  updateThemeDocument,
  updateThemeDocumentSourceGuide,
} from "../controllers/themeDocumentController.js";
import { admin, protect } from "../middleware/authMiddleware.js";
import { createJsonParser } from "../middleware/jsonParser.js";
import { uploadThemeDocumentFile } from "../middleware/themeDocumentUpload.js";

const router = express.Router({ mergeParams: true });

// テキストの編集では資料の全文（テーマ合計で最大100万字。UTF-8 で約3MB）を受け取るため、既定の 100KB より広げる
const documentTextJsonParser = createJsonParser({ limit: "4mb" });
// 削除では変更理由だけを受け取る
const jsonParser = createJsonParser();

router.use(protect, admin);

router.get("/", listThemeDocuments);
router.post("/", uploadThemeDocumentFile, addThemeDocument);
// ソースガイドの一括作成（issue #273）。/:documentId より前に置き、資料IDと取り違えないようにする
router.post("/source-guides/generate", generateThemeDocumentSourceGuides);
router.put("/:documentId", documentTextJsonParser, updateThemeDocument);
router.delete("/:documentId", jsonParser, deleteThemeDocument);
// ソースガイド（issue #200）の編集と再生成
router.put(
  "/:documentId/source-guide",
  jsonParser,
  updateThemeDocumentSourceGuide
);
router.post(
  "/:documentId/source-guide/regenerate",
  regenerateThemeDocumentSourceGuide
);

export default router;
