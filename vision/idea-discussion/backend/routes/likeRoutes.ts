import express from "express";
import { getLikeStatus, toggleLike } from "../controllers/likeController.js";
import { createJsonParser } from "../middleware/jsonParser.js";
import { rateLimiters } from "../middleware/rateLimiters.js";
import { requireLikeTargetAcceptingParticipation } from "../middleware/themeParticipationGuard.js";

const router = express.Router();

router.use(createJsonParser());

router.get("/:targetType/:targetId", getLikeStatus);

// いいねの切り替えは DB に書き込むため、参加者ごとに回数を制限する
router.post(
  "/:targetType/:targetId",
  rateLimiters.participantWrite,
  // draft・closed・archived のテーマの対象や、存在しない対象へのいいねを拒否する（issue #245）
  requireLikeTargetAcceptingParticipation,
  toggleLike
);

export default router;
