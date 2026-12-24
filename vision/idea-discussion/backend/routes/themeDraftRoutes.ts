/**
 * テーマ設定の下書きを作るルート（issue #201, #241）
 *
 * 目的: /api/themes 以下に、管理画面のテーマの編集で使う API を置く。
 *       - POST /api/themes/:themeId/draft: テーマの情報からタイトル・説明・タグの下書きを作って返す
 * 注意: 管理者（admin）だけに許可する。未認証のリクエストでボディを読まないよう、パーサーより先に認可する。
 */
import express from "express";
import { createThemeDraft } from "../controllers/themeDraftController.js";
import { admin, protect } from "../middleware/authMiddleware.js";
import { createJsonParser } from "../middleware/jsonParser.js";

const router = express.Router();

const jsonParser = createJsonParser();

router.post("/:themeId/draft", protect, admin, jsonParser, createThemeDraft);

export default router;
