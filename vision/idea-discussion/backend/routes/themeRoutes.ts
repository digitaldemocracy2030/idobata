import express from "express";
import { getOpinionReactions } from "../controllers/opinionReactionController.js";
import {
  createTheme,
  deleteTheme,
  emergencyUpdatePipelineConfig,
  getAllThemes,
  getDefaultPrompt,
  getPipelineDefaults,
  getThemeById,
  getThemeDetail,
  getThemeModelSettings,
  updateTheme,
} from "../controllers/themeController.js";
import {
  exportTheme,
  importTheme,
} from "../controllers/themeExportController.js";
import {
  admin,
  optionalProtect,
  protect,
} from "../middleware/authMiddleware.js";
import { createJsonParser } from "../middleware/jsonParser.js";

// デフォルトのJSONボディパーサー（100KB制限）
const jsonParser = createJsonParser();
// テーマインポート用の大容量JSONボディパーサー（16MB制限）。
// 参考資料の合計の上限（100万字、UTF-8 で約3MB）を引き上げたため、資料以外のデータに使える量が
// 引き上げ前（10MB）より減らないよう広げた（issue #273）
const largeJsonParser = createJsonParser({ limit: "16mb" });

const router = express.Router();

router.get("/default-prompt", protect, admin, getDefaultPrompt);
router.get("/pipeline-defaults", protect, admin, getPipelineDefaults);

router.get("/", optionalProtect, getAllThemes);

router.get("/:themeId", optionalProtect, getThemeById);

// テーマで使われるモデルと、それがどこで決まったか（Issue #568）
router.get("/:themeId/model-settings", protect, admin, getThemeModelSettings);

// 意見ごとの「私もそう思う」「自分の場合は少し違う」の件数は、管理者だけが取得できる（Issue #275）
router.get("/:themeId/opinion-reactions", protect, admin, getOpinionReactions);

router.get("/:themeId/detail", optionalProtect, getThemeDetail);

// 認証・認可を先に実行してから JSON ボディをパースすることで、
// 未認証リクエストに対して不要なボディ処理を行わないようにする
router.post("/", protect, admin, jsonParser, createTheme);

router.put("/:themeId", protect, admin, jsonParser, updateTheme);

// 公開中テーマのパイプライン設定緊急修正（変更ログ記録付き）
router.post(
  "/:themeId/pipeline-config/emergency-update",
  protect,
  admin,
  jsonParser,
  emergencyUpdatePipelineConfig
);

router.delete("/:themeId", protect, admin, deleteTheme);

// テーマのエクスポート/インポート
router.get("/:themeId/export", protect, admin, exportTheme);
// テーマインポート: 認証・認可後に 10MB 制限のボディパーサーを適用
router.post("/import", protect, admin, largeJsonParser, importTheme);

export default router;
