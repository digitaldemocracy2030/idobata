import express from "express";
import { getLikeStatus, toggleLike } from "../controllers/likeController.js";
import { createJsonParser } from "../middleware/jsonParser.js";
import { rateLimiters } from "../middleware/rateLimiters.js";
import {
  hideLikeTargetNotShownToParticipants,
  requireLikeTargetAcceptingParticipation,
} from "../middleware/themeParticipationGuard.js";

const router = express.Router();

router.use(createJsonParser());

// 無い対象と、参加者に見せない対象（非公開の意見・下書きの論点・準備中やアーカイブ済みのテーマの対象）に、同じ 404 を返す
router.get(
  "/:targetType/:targetId",
  hideLikeTargetNotShownToParticipants,
  getLikeStatus
);

// いいねの切り替えは DB に書き込むため、参加者ごとに回数を制限する
router.post(
  "/:targetType/:targetId",
  rateLimiters.participantWrite,
  // draft・closed・archived のテーマの対象や、存在しない対象へのいいねを拒否する（issue #245）
  requireLikeTargetAcceptingParticipation,
  toggleLike
);

export default router;
