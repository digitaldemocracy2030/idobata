import express from "express";
import {
  getAdminThreadMessagesByTheme,
  getAdminThreadsByTheme,
  getThreadByUserAndQuestion,
  getThreadByUserAndTheme,
  getThreadExtractionsByTheme,
  getThreadMessagesByTheme,
  handleNewMessageByTheme,
} from "../controllers/chatController.js";
import {
  admin,
  optionalProtect,
  protect,
} from "../middleware/authMiddleware.js";
import { createJsonParser } from "../middleware/jsonParser.js";
import { rateLimiters } from "../middleware/rateLimiters.js";
import { requireThemeAcceptingParticipation } from "../middleware/themeParticipationGuard.js";
import { hideUnpublishedTheme } from "../middleware/themeVisibilityGuard.js";

const router = express.Router({ mergeParams: true });

router.use(createJsonParser());

// 管理者用: テーマのスレッド一覧取得（protect + admin 必須）
router.get("/admin/threads", protect, admin, getAdminThreadsByTheme);

// 管理者用: スレッドのメッセージ取得（protect + admin 必須）
router.get(
  "/admin/threads/:threadId/messages",
  protect,
  admin,
  getAdminThreadMessagesByTheme
);

router.post(
  "/messages",
  requireThemeAcceptingParticipation,
  rateLimiters.chatPerUser,
  rateLimiters.chatPerUserPerDay,
  rateLimiters.chatPerIp,
  rateLimiters.chatPerIpPerDay,
  handleNewMessageByTheme
);

router.get(
  "/threads/:threadId/extractions",
  optionalProtect,
  hideUnpublishedTheme,
  getThreadExtractionsByTheme
);

router.get(
  "/threads/:threadId/messages",
  optionalProtect,
  hideUnpublishedTheme,
  getThreadMessagesByTheme
);

// 既存のエンドポイント: theme IDとuser IDでスレッドを取得 (theme-level chats)
router.get(
  "/thread",
  optionalProtect,
  hideUnpublishedTheme,
  getThreadByUserAndTheme
);

// 新しいエンドポイント: question IDとuser IDでスレッドを取得 (question-specific chats)
router.get(
  "/thread-by-question",
  optionalProtect,
  hideUnpublishedTheme,
  getThreadByUserAndQuestion
);

export default router;
