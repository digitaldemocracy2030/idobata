import express from "express";
import {
  getUserInfo,
  updateUserDisplayName,
  uploadProfileImage,
} from "../controllers/userController.js";
import { createJsonParser } from "../middleware/jsonParser.js";
import { rateLimiters } from "../middleware/rateLimiters.js";
import { uploadSingle } from "../middleware/uploadMiddleware.js";

const router = express.Router();

router.use(createJsonParser());

router.get("/:userId", getUserInfo);

// 参加者の書き込みは、参加者ごとに回数を制限する（ディスク・DB への書き込みを伴うため）
router.put("/:userId", rateLimiters.participantWrite, updateUserDisplayName);

router.post(
  "/:userId/profile-image",
  rateLimiters.participantWrite,
  // userId は送る側が自由に作れるため、画像を保存する前に IP ごとの合計でも制限する
  rateLimiters.profileImagePerIp,
  uploadSingle("profileImage"),
  uploadProfileImage
);

export default router;
