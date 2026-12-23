/**
 * 参加者向けの参考資料の読み取りルート（issue #200）
 *
 * 目的: /api/themes/:themeId/reference-documents 以下に、参加者が参考資料を読むためのAPIを置く。
 * 注意: 管理者専用の themeDocumentRoutes（/documents）とは別のルーターにする。
 *       参加者に見せていないテーマ（draft・archived）は hideUnpublishedTheme が 404 にする（管理者は読める）。
 *       ログイン必須設定は server.ts の requireSiteLogin が /api 全体に掛けている。
 */
import express from "express";
import {
  getReferenceDocument,
  listReferenceDocuments,
} from "../controllers/themeReferenceDocumentController.js";
import { optionalProtect } from "../middleware/authMiddleware.js";
import { hideUnpublishedTheme } from "../middleware/themeVisibilityGuard.js";

const router = express.Router({ mergeParams: true });

router.use(optionalProtect, hideUnpublishedTheme);

router.get("/", listReferenceDocuments);
router.get("/:documentId", getReferenceDocument);

export default router;
