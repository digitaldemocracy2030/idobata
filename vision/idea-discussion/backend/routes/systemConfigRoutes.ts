/**
 * システム設定ルート
 *
 * 目的: LLM と埋め込みの接続先・モデル・API キーなどのシステム設定を管理するエンドポイントを定義する（Issue #552）。
 * 注意: 設定の取得・更新・削除と、接続先のモデルの一覧の取得は admin 権限が必要。
 *       利用上限の状態（credit-status）は、AI の処理を実行する editor もバナーで見られるよう、ログインしていれば取得できる。
 */

import express from "express";
import {
  deleteOpenrouterApiKey,
  getCreditStatus,
  getSystemConfig,
  getThemeModelsOverview,
  getUsage,
  listProviderModels,
  updateSystemConfig,
} from "../controllers/systemConfigController.js";
import { admin, protect } from "../middleware/authMiddleware.js";
import { createJsonParser } from "../middleware/jsonParser.js";

const router = express.Router();

// 認証・認可後にボディパースを実行することで、未認証リクエストに対して不要な処理を行わない
router.get("/", protect, admin, getSystemConfig);

// 個別にモデルを選んでいるテーマと、埋め込みの作り直しが必要なテーマ（システム設定の画面用、admin のみ）
router.get("/theme-models", protect, admin, getThemeModelsOverview);

// OpenRouter の APIキーが利用上限に達しているか（管理画面のバナー表示用）
// 返すのは上限に達しているかの真偽値だけのため、admin に限らずログイン中のユーザーに返す
router.get("/credit-status", protect, getCreditStatus);

// OpenRouter の APIキーの当月の利用額・上限・次のリセット日時（ダッシュボード表示用、admin のみ）
router.get("/usage", protect, admin, getUsage);

router.put("/", protect, admin, createJsonParser(), updateSystemConfig);

router.delete("/", protect, admin, deleteOpenrouterApiKey);

// 接続先のモデルの一覧（入力した URL・キーで問い合わせる。接続の確認も兼ねる）
router.post("/models", protect, admin, createJsonParser(), listProviderModels);

export default router;
