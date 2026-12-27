import express from "express";
import {
  discardDraftQuestions,
  discardQuestion,
  getQuestionClusterMap,
  getQuestionDebateAnalysisSummaries,
  getQuestionDetails,
  getQuestionLikeCounts,
  getQuestionsByTheme,
  getVisualReport,
  publishDraftQuestions,
  publishQuestion,
  redactQuestion,
  restoreQuestion,
  triggerDebateAnalysisGeneration,
  triggerReportGeneration,
  triggerVisualReportGeneration,
  withdrawQuestion,
} from "../controllers/questionController.js";
import {
  admin,
  optionalProtect,
  protect,
} from "../middleware/authMiddleware.js";
import { createJsonParser } from "../middleware/jsonParser.js";
import {
  hideOutputsOfQuestionNotShownToParticipants,
  rejectGenerationForInactiveQuestion,
} from "../middleware/questionStatusGuard.js";
import { rateLimiters } from "../middleware/rateLimiters.js";
import {
  hideUnpublishedTheme,
  requireQuestionInTheme,
} from "../middleware/themeVisibilityGuard.js";

const router = express.Router({ mergeParams: true });

// 参加者に見せていないテーマ（draft・archived）の論点は、非管理者に返さない（issue #151）
router.get("/", optionalProtect, hideUnpublishedTheme, getQuestionsByTheme);

// 論点ごとの「気になる」の数は、管理者だけが取得できる（issue #178）
router.get("/like-counts", protect, admin, getQuestionLikeCounts);

// 論点まとめが空になったかなどの要約は、管理者だけが取得できる
router.get(
  "/debate-analysis-summaries",
  protect,
  admin,
  getQuestionDebateAnalysisSummaries
);

// クラスタリング方式で論点を作ったときの意見の散布図は、管理者だけが取得できる（issue #301）
router.get("/cluster-map", protect, admin, getQuestionClusterMap);

// 管理者が下書きをまとめて公開・破棄する（issue #293）。公開中の論点は、残すか入れ替えるかを選ぶ。
// 未認証のリクエストでボディを読まないよう、パーサーより先に認可する
router.post(
  "/drafts/publish",
  protect,
  admin,
  createJsonParser(),
  publishDraftQuestions
);
router.delete("/drafts", protect, admin, discardDraftQuestions);

// 管理者が論点を1件ずつ公開・破棄・取り下げる（Issue #593）。取り下げの理由は参加者にも見せる
router.post("/:questionId/publish", protect, admin, publishQuestion);
router.post(
  "/:questionId/withdraw",
  protect,
  admin,
  createJsonParser(),
  withdrawQuestion
);
// 取り下げた論点の文を伏せる・元に戻す（Issue #596）。伏せる理由は参加者にも見せる
router.post(
  "/:questionId/redact",
  protect,
  admin,
  createJsonParser(),
  redactQuestion
);
router.post("/:questionId/restore", protect, admin, restoreQuestion);
router.delete("/:questionId", protect, admin, discardQuestion);

// 論点を個別に返す API では、URL のテーマに属さない論点も返さない（issue #151）
router.get(
  "/:questionId/details",
  optionalProtect,
  hideUnpublishedTheme,
  requireQuestionInTheme,
  getQuestionDetails
);

// 生成系は LLM の費用がかかり、結果が公開されるため管理者だけに許可する。
// 下書き・取り下げた論点では、生成させない（issue #272）。
// 未認証のリクエストでボディを読まないよう、パーサーより先に認可する
router.post(
  "/:questionId/generate-visual-report",
  protect,
  admin,
  rejectGenerationForInactiveQuestion,
  rateLimiters.generation,
  createJsonParser(),
  triggerVisualReportGeneration
);
router.post(
  "/:questionId/generate-report",
  protect,
  admin,
  rejectGenerationForInactiveQuestion,
  rateLimiters.generation,
  createJsonParser(),
  triggerReportGeneration
);
router.post(
  "/:questionId/generate-debate-analysis",
  protect,
  admin,
  rejectGenerationForInactiveQuestion,
  rateLimiters.generation,
  createJsonParser(),
  triggerDebateAnalysisGeneration
);

// 下書きの論点（issue #272）と、文を伏せた論点（Issue #596）の生成物は、公開の取得 API でも返さない
router.get(
  "/:questionId/visual-report",
  optionalProtect,
  hideUnpublishedTheme,
  requireQuestionInTheme,
  hideOutputsOfQuestionNotShownToParticipants,
  getVisualReport
);

export default router;
