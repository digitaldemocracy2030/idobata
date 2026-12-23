import express from "express";
import { getProblemsByTheme } from "../controllers/adminController.js";
import { optionalProtect } from "../middleware/authMiddleware.js";
import { hideUnpublishedTheme } from "../middleware/themeVisibilityGuard.js";

const router = express.Router({ mergeParams: true });

// 参加者に見せていないテーマ（draft・archived）の課題は、参加者に 404 を返す（issue #245）
router.get("/", optionalProtect, hideUnpublishedTheme, getProblemsByTheme);

export default router;
