import express from "express";
import {
  getOpinions,
  hideOpinionByAdmin,
  restoreOpinionByAdmin,
} from "../controllers/opinionHidingController.js";
import { admin, protect } from "../middleware/authMiddleware.js";
import { createJsonParser } from "../middleware/jsonParser.js";

const router = express.Router({ mergeParams: true });

// 非公開にした意見の文も返すため、管理者だけが取得できる（Issue #512）
router.get("/", protect, admin, getOpinions);

// 管理者が意見を1件ずつ非公開にする・元に戻す（Issue #512）。
// 未認証のリクエストでボディを読まないよう、パーサーより先に認可する
router.post(
  "/:type/:opinionId/hide",
  protect,
  admin,
  createJsonParser(),
  hideOpinionByAdmin
);
router.post("/:type/:opinionId/restore", protect, admin, restoreOpinionByAdmin);

export default router;
