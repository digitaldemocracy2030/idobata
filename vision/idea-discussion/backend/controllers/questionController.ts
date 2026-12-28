/**
 * 質問コントローラー
 *
 * 目的: 重要論点の詳細取得・論点の公開・破棄・取り下げ（issue #293, #593）・文を伏せる操作（Issue #596）および各種レポート生成トリガーAPIを提供する。
 * 注意: 関連する課題・解決策には、リクエストした参加者（クエリの userId）自身の意見かどうかを isMine で付ける（issue #177）。
 */

import type { Request, Response } from "express";
import mongoose from "mongoose";
import { shownOpinionCondition } from "../constants/opinionVisibility.js";
import { relevantQuestionLinkCondition } from "../constants/questionLinkRelevance.js";
import {
  MAX_WITHDRAWAL_REASON_LENGTH,
  isActiveQuestion,
  isQuestionRedacted,
  isQuestionShownToParticipants,
  omitQuestionMaterials,
  toParticipantRedaction,
  toParticipantWithdrawal,
} from "../constants/questionStatuses.js";
import ChatThread from "../models/ChatThread.js";
import Like from "../models/Like.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import {
  getDebateAnalysis,
  getDebateAnalysisSummaries,
} from "../services/debateAnalysisGenerator.js";
import {
  getReportExample,
  withholdOutput,
} from "../services/opinionOutputs.js";
import { loadOwnThreadIds, toPublicOpinion } from "../services/ownOpinions.js";
import { getLatestClusterMap } from "../services/questionClusterMapService.js";
import {
  DRAFT_PUBLICATION_MODES,
  type DraftPublicationMode,
  discardDraftQuestion,
  discardDraftSet,
  publishDraftQuestion,
  publishDraftSet,
  redactWithdrawnQuestion,
  restoreRedactedQuestion,
  withdrawActiveQuestion,
} from "../services/questionSetService.js";
import { getVisualReport as getQuestionVisualReport } from "../services/questionVisualReportGenerator.js";
import type { ISharpQuestion } from "../types/index.js";
import { generateDebateAnalysisTask } from "../workers/debateAnalysisGenerator.js";
import { generateReportExample } from "../workers/reportGenerator.js";
import { generateVisualReport } from "../workers/visualReportGenerator.js";

/**
 * 論点を、参加者に返す形にする
 *
 * 注意: 取り下げの記録と伏せた記録は、参加者に見せてよい部分（理由・日時）だけを返す。
 *       文を伏せた論点（Issue #596）は、返してよい項目だけを選んで返す。
 *       論点に項目を足したときに、伏せた文が漏れないようにするため。
 */
const toParticipantQuestion = (question: ISharpQuestion) => {
  const { redaction, withdrawal, ...rest } = omitQuestionMaterials(question);
  const publicWithdrawal = withdrawal
    ? { withdrawal: toParticipantWithdrawal(withdrawal) }
    : {};
  if (redaction && isQuestionRedacted(question)) {
    return {
      _id: question._id,
      themeId: question.themeId,
      status: question.status,
      createdAt: question.createdAt,
      updatedAt: question.updatedAt,
      ...publicWithdrawal,
      redaction: toParticipantRedaction(redaction),
    };
  }
  return { ...rest, ...publicWithdrawal };
};

// GET /api/themes/:themeId/questions/:questionId/details - 特定の質問の詳細を取得
export const getQuestionDetails = async (req: Request, res: Response) => {
  const { questionId, themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }

    // 下書きの論点（issue #272）は、存在しない論点と同じく扱う。
    // 取り下げた論点は、読むだけのページのために返す
    if (!isQuestionShownToParticipants(question)) {
      return res.status(404).json({ message: "Question not found" });
    }

    // Find links related to this question
    // 関連度が閾値以上の紐付けだけを、論点に関連する意見として扱う（issue #263）
    const links = await QuestionLink.find({
      questionId: questionId,
      ...relevantQuestionLinkCondition,
    });

    // Separate problem and solution links
    const problemLinks = links.filter(
      (link) => link.linkedItemType === "problem"
    );
    const solutionLinks = links.filter(
      (link) => link.linkedItemType === "solution"
    );

    // Extract IDs
    const problemIds = problemLinks.map((link) => link.linkedItemId);
    const solutionIds = solutionLinks.map((link) => link.linkedItemId);

    // Fetch related problems and solutions
    // 非公開にした意見（Issue #512）は、一覧にも、下の対話参加人数・対話数にも含めない
    const relatedProblemsData = await Problem.find({
      _id: { $in: problemIds },
      ...shownOpinionCondition,
    }).lean();
    const relatedSolutionsData = await Solution.find({
      _id: { $in: solutionIds },
      ...shownOpinionCondition,
    }).lean();

    // リクエストした参加者自身の意見に isMine を付けるため、参加者のスレッドを集める（issue #177）
    const ownThreadIds = await loadOwnThreadIds(
      req.query.userId,
      question.themeId
    );

    // Combine with relevanceScore and sort by relevanceScore
    const relatedProblems = relatedProblemsData
      .map((problem) => {
        const link = problemLinks.find(
          (link) => link.linkedItemId.toString() === problem._id.toString()
        );
        return {
          ...toPublicOpinion(problem, ownThreadIds),
          relevanceScore: link?.relevanceScore || 0,
        };
      })
      .sort((a, b) => b.relevanceScore - a.relevanceScore);

    const relatedSolutions = relatedSolutionsData
      .map((solution) => {
        const link = solutionLinks.find(
          (link) => link.linkedItemId.toString() === solution._id.toString()
        );
        return {
          ...toPublicOpinion(solution, ownThreadIds),
          relevanceScore: link?.relevanceScore || 0,
        };
      })
      .sort((a, b) => b.relevanceScore - a.relevanceScore);

    const voteCount = await Like.countDocuments({
      targetId: questionId,
      targetType: "question",
    });

    // 文を伏せた論点（Issue #596）では、論点から作ったものも返さない。元の文やその言い換えが入っていることがあるため
    const isRedacted = isQuestionRedacted(question);
    // 非公開にした意見（Issue #512）を材料にしたものは、作り直すまで返さず、返さないことを withheldOutputs で伝える
    const report = await withholdOutput(
      isRedacted ? null : await getReportExample(questionId)
    );
    const visual = await withholdOutput(
      isRedacted ? null : await getQuestionVisualReport(questionId)
    );
    const debate = await withholdOutput(
      isRedacted ? null : await getDebateAnalysis(questionId)
    );

    // 対話参加人数と対話数を計算
    // 1. この質問に関連するProblemとSolutionのsourceOriginIdを取得
    const allRelatedIds = [...problemIds, ...solutionIds];

    // 2. これらのIDに関連するChatThreadを取得（sourceTypeが'chat'のもの）
    const relatedChatThreadIds: string[] = [];

    // ProblemとSolutionからsourceOriginIdを取得
    const relatedProblemsWithSource = await Problem.find({
      _id: { $in: problemIds },
      ...shownOpinionCondition,
      sourceType: "chat",
    })
      .select("sourceOriginId")
      .lean();

    const relatedSolutionsWithSource = await Solution.find({
      _id: { $in: solutionIds },
      ...shownOpinionCondition,
      sourceType: "chat",
    })
      .select("sourceOriginId")
      .lean();

    relatedChatThreadIds.push(
      ...relatedProblemsWithSource.map((p) => String(p.sourceOriginId)),
      ...relatedSolutionsWithSource.map((s) => String(s.sourceOriginId))
    );

    // 3. 重複を除去
    const uniqueChatThreadIds = [
      ...new Set(relatedChatThreadIds.map((id) => id.toString())),
    ];

    // 4. 対話参加人数（ユニークユーザー数）を計算
    const participantCount =
      uniqueChatThreadIds.length > 0
        ? await ChatThread.distinct("userId", {
            _id: { $in: uniqueChatThreadIds },
          }).then((users) => users.length)
        : 0;

    // 5. 対話数（オピニオンの数）= 関連するProblemとSolutionの総数
    const dialogueCount = relatedProblems.length + relatedSolutions.length;

    res.status(200).json({
      question: { ...toParticipantQuestion(question.toObject()), voteCount },
      relatedProblems,
      relatedSolutions,
      debateData: debate.output,
      reportExample: report.output,
      visualReport: visual.output ? visual.output.overallAnalysis : null,
      visualReportCreatedAt: visual.output?.createdAt ?? null,
      withheldOutputs: {
        debate: debate.withheld,
        report: report.withheld,
        visual: visual.withheld,
      },
      participantCount,
      dialogueCount,
    });
  } catch (error) {
    console.error("Error fetching details for question %s:", questionId, error);
    res.status(500).json({
      message: "Error fetching question details",
      error: (error as Error).message,
    });
  }
};

// POST /api/themes/:themeId/questions/:questionId/generate-debate-analysis - 論点まとめ生成
export const triggerDebateAnalysisGeneration = async (
  req: Request,
  res: Response
) => {
  const { questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }

    setTimeout(() => {
      generateDebateAnalysisTask(questionId).catch((err) => {
        console.error(
          "[API Trigger] Error during background debate analysis generation for %s:",
          questionId,
          err
        );
      });
    }, 0);

    console.log(
      `[API Trigger] Debate analysis generation triggered for questionId: ${questionId}`
    );
    res.status(202).json({
      message: `Debate analysis generation started for question ${questionId}`,
    });
  } catch (error) {
    console.error(
      "Error triggering debate analysis generation for question %s:",
      questionId,
      error
    );
    res.status(500).json({
      message: "Error triggering debate analysis generation",
      error: (error as Error).message,
    });
  }
};

// POST /api/themes/:themeId/questions/:questionId/generate-report - レポート例生成
export const triggerReportGeneration = async (req: Request, res: Response) => {
  const { questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }

    setTimeout(() => {
      generateReportExample(questionId).catch((err) => {
        console.error(
          "[API Trigger] Error during background report generation for %s:",
          questionId,
          err
        );
      });
    }, 0);

    console.log(
      `[API Trigger] Report generation triggered for questionId: ${questionId}`
    );
    res.status(202).json({
      message: `Report example generation started for question ${questionId}`,
    });
  } catch (error) {
    console.error(
      "Error triggering report generation for question %s:",
      questionId,
      error
    );
    res.status(500).json({
      message: "Error triggering report generation",
      error: (error as Error).message,
    });
  }
};

// POST /api/themes/:themeId/questions/:questionId/generate-visual-report - ビジュアルレポートドラフト生成
export const triggerVisualReportGeneration = async (
  req: Request,
  res: Response
) => {
  const { questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }

    setTimeout(() => {
      generateVisualReport(questionId).catch((err) => {
        console.error(
          "[API Trigger] Error during background visual report generation for %s:",
          questionId,
          err
        );
      });
    }, 0);

    console.log(
      `[API Trigger] Visual report generation triggered for questionId: ${questionId}`
    );
    res.status(202).json({
      message: `Visual report generation started for question ${questionId}`,
    });
  } catch (error) {
    console.error(
      "Error triggering visual report generation for question %s:",
      questionId,
      error
    );
    res.status(500).json({
      message: "Error triggering visual report generation",
      error: (error as Error).message,
    });
  }
};

// GET /api/themes/:themeId/questions/:questionId/visual-report - ビジュアルレポート取得
export const getVisualReport = async (req: Request, res: Response) => {
  const { questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    // 非公開にした意見（Issue #512）を材料にしたものは、まだ無いものと同じく扱う
    const { output: visualReport } = await withholdOutput(
      await getQuestionVisualReport(questionId)
    );

    if (!visualReport) {
      return res.status(404).json({ message: "Visual report not found" });
    }

    res.status(200).json(visualReport);
  } catch (error) {
    console.error(
      "Error getting visual report for question %s:",
      questionId,
      error
    );
    res.status(500).json({
      message: "Error getting visual report",
      error: (error as Error).message,
    });
  }
};

// GET /api/themes/:themeId/questions - 特定テーマの質問を取得
export const getQuestionsByTheme = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    const allQuestions = await SharpQuestion.find({ themeId }).sort({
      createdAt: -1,
    });
    // 下書きの論点（issue #272）は、公開するかを判断する管理者にだけ返す
    const questions =
      req.user?.role === "admin"
        ? allQuestions
        : allQuestions
            .filter(isActiveQuestion)
            .map((question) => omitQuestionMaterials(question.toObject()));
    return res.status(200).json(questions);
  } catch (error) {
    console.error("Error fetching questions for theme %s:", themeId, error);
    res.status(500).json({
      message: "Error fetching theme questions",
      error: (error as Error).message,
    });
  }
};

/**
 * GET /api/themes/:themeId/questions/debate-analysis-summaries - 論点ごとの、最新の論点まとめの要約を返す（管理者用）
 *
 * 目的: 会を開く人が、論点まとめが空になったことに、参加者の画面を開かなくても気づけるようにする。
 * 内容: { summaries: { [questionId]: { isEmpty, opinionCount, createdAt } } } を返す。まだ作っていない論点は含まない。
 */
export const getQuestionDebateAnalysisSummaries = async (
  req: Request,
  res: Response
) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    const questions = await SharpQuestion.find({ themeId })
      .select("_id")
      .lean();
    const summaries = await getDebateAnalysisSummaries(
      questions.map((question) => question._id)
    );
    return res.status(200).json({ summaries });
  } catch (error) {
    console.error(
      "Error fetching debate analysis summaries for theme %s:",
      themeId,
      error
    );
    return res.status(500).json({
      message: "Error fetching debate analysis summaries",
      error: (error as Error).message,
    });
  }
};

/**
 * GET /api/themes/:themeId/questions/like-counts - 重要論点ごとの「気になる」の数を返す（管理者用、issue #178）
 *
 * 目的: 管理者が、テーマのどの重要論点に「気になる」が集まったかを把握できるようにする。
 * 内容: { likeCounts: { [questionId]: 件数 } } を返す。「気になる」が付いていない論点は 0 とする。
 */
export const getQuestionLikeCounts = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    const questions = await SharpQuestion.find({ themeId })
      .select("_id")
      .lean();
    const questionIds = questions.map((question) => question._id);

    // 論点ごとの件数を1回の集計で数える（論点ごとに countDocuments を呼ばない）
    const likeAggregation: { _id: unknown; count: number }[] =
      await Like.aggregate([
        {
          $match: {
            targetType: "question",
            targetId: { $in: questionIds },
          },
        },
        { $group: { _id: "$targetId", count: { $sum: 1 } } },
      ]);
    const countByQuestionId = new Map(
      likeAggregation.map((row) => [String(row._id), row.count])
    );

    const likeCounts = Object.fromEntries(
      questionIds.map((questionId) => [
        String(questionId),
        countByQuestionId.get(String(questionId)) ?? 0,
      ])
    );
    return res.status(200).json({ likeCounts });
  } catch (error) {
    console.error(
      "Error fetching question like counts for theme %s:",
      themeId,
      error
    );
    return res.status(500).json({
      message: "Error fetching question like counts",
      error: (error as Error).message,
    });
  }
};

/**
 * クラスタリング方式で重要論点を作ったときの、意見の散布図を返す（管理者用。issue #301）
 *
 * 内容: { clusterMap: 散布図 | null } を返す。論点が残っている記録が無ければ null。
 */
export const getQuestionClusterMap = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    const result = await getLatestClusterMap(themeId);
    switch (result.kind) {
      case "themeNotFound":
        return res.status(404).json({ message: "Theme not found" });
      case "found":
        return res.status(200).json({ clusterMap: result.map });
      default: {
        const exhaustive: never = result;
        return exhaustive;
      }
    }
  } catch (error) {
    console.error(
      "Error fetching question cluster map for theme %s:",
      themeId,
      error
    );
    return res.status(500).json({
      message: "Error fetching question cluster map",
      error: (error as Error).message,
    });
  }
};

/**
 * 取り下げの理由・文を伏せる理由を、前後の空白を除いて検証する
 *
 * @returns 指定が無ければ null、1〜MAX_WITHDRAWAL_REASON_LENGTH 文字の文字列なら理由、それ以外は undefined
 */
const parseWithdrawalReason = (
  rawReason: unknown
): string | null | undefined => {
  if (rawReason === undefined || rawReason === null) {
    return null;
  }
  const reason = typeof rawReason === "string" ? rawReason.trim() : "";
  return reason.length === 0 || reason.length > MAX_WITHDRAWAL_REASON_LENGTH
    ? undefined
    : reason;
};

/** まとめて公開するときの、公開中の論点の扱いとして正しい値かを判定する */
const isDraftPublicationMode = (
  value: unknown
): value is DraftPublicationMode =>
  DRAFT_PUBLICATION_MODES.some((mode) => mode === value);

/** 取り下げの理由が不正・不足しているときの応答の文言 */
const INVALID_WITHDRAWAL_REASON_MESSAGE = `公開中の論点を取り下げる理由を1〜${MAX_WITHDRAWAL_REASON_LENGTH}文字で入力してください。`;

/** 生成・公開・破棄・取り下げのいずれかが進行中のときの応答の文言 */
const QUESTION_SET_IN_PROGRESS_MESSAGE =
  "このテーマの重要論点の生成・公開・破棄・取り下げのいずれかが進行中です。終わってからやり直してください。";

/**
 * POST /api/themes/:themeId/questions/drafts/publish - 下書きのセットをまとめて公開する（管理者用、issue #293）
 *
 * 目的: 下書きをすべて公開する。公開中の論点は、残すか入れ替えるかを選ぶ（Issue #593）。
 * 入力: ボディの mode（必須。add: 公開中の論点を残して追加する / replace: 取り下げて入れ替える）。
 *       ボディの withdrawalReason（replace で公開中の論点があるときは必須。前後の空白を除いて1〜MAX_WITHDRAWAL_REASON_LENGTH 文字）
 * 応答: 200 公開した（publishedCount: 公開した数、withdrawnCount: 取り下げた数）/
 *       400 入力が不正、または取り下げる論点があるのに理由が無い / 404 テーマが無い /
 *       409 下書きが無い、または作り直し・公開・破棄のいずれかが進行中
 * 注意: replace では、公開中のセットを取り下げてから下書きのセットを公開する（questionSetService.ts）。元に戻せない。
 */
export const publishDraftQuestions = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }
  const mode: unknown = req.body?.mode;
  if (!isDraftPublicationMode(mode)) {
    return res.status(400).json({
      message: `mode は次のいずれかを指定してください: ${DRAFT_PUBLICATION_MODES.join(", ")}`,
    });
  }
  const reason = parseWithdrawalReason(req.body?.withdrawalReason);
  if (reason === undefined) {
    return res.status(400).json({ message: INVALID_WITHDRAWAL_REASON_MESSAGE });
  }
  // protect・admin を通った後のため、管理者の ID は必ずある
  const adminId = req.user?.id;
  if (!adminId) {
    return res.status(401).json({ message: "Not authorized" });
  }

  try {
    const result = await publishDraftSet(
      themeId,
      mode,
      reason,
      new mongoose.Types.ObjectId(String(adminId))
    );
    switch (result.kind) {
      case "done":
        return res.status(200).json({
          message: "Draft questions published successfully",
          publishedCount: result.publishedCount,
          withdrawnCount: result.withdrawnCount,
        });
      case "reasonRequired":
        return res
          .status(400)
          .json({ message: INVALID_WITHDRAWAL_REASON_MESSAGE });
      case "noDrafts":
        return res.status(409).json({
          message: "公開する下書きがありません。一覧を読み直してください。",
        });
      case "inProgress":
        return res
          .status(409)
          .json({ message: QUESTION_SET_IN_PROGRESS_MESSAGE });
      case "themeNotFound":
        return res.status(404).json({ message: "Theme not found" });
      default: {
        const exhaustive: never = result;
        return exhaustive;
      }
    }
  } catch (error) {
    console.error(
      "Error during publication of draft questions of theme %s:",
      themeId,
      error
    );
    return res.status(500).json({
      message: "Error during publication of draft questions",
      error: (error as Error).message,
    });
  }
};

/**
 * DELETE /api/themes/:themeId/questions/drafts - 下書きのセットをまとめて破棄する（管理者用、issue #293）
 *
 * 目的: 作り直した論点のセットを公開しないと決めたときに、まとめて捨てる。公開中のセットはそのまま残る。
 * 内容: 下書きと、ひもづくレポート類・「気になる」を物理削除する（参加者の会話は残す。questionDraftService.ts）。
 * 応答: 200 破棄した（discardedCount: 破棄した数）/ 400 テーマ ID の形式が不正 / 404 テーマが無い /
 *       409 作り直し・公開・破棄のいずれかが進行中 / 500 削除に失敗した（もう一度実行すれば破棄しきれる）
 */
export const discardDraftQuestions = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    const result = await discardDraftSet(themeId);
    switch (result.kind) {
      case "done":
        return res.status(200).json({
          message: "Draft questions discarded successfully",
          discardedCount: result.discardedCount,
        });
      case "inProgress":
        return res
          .status(409)
          .json({ message: QUESTION_SET_IN_PROGRESS_MESSAGE });
      case "themeNotFound":
        return res.status(404).json({ message: "Theme not found" });
      default: {
        const exhaustive: never = result;
        return exhaustive;
      }
    }
  } catch (error) {
    console.error(
      "Error during discarding draft questions of theme %s:",
      themeId,
      error
    );
    return res.status(500).json({
      message: "Error during discarding draft questions",
      error: (error as Error).message,
    });
  }
};

/**
 * 論点を1件だけ操作し、結果を応答にする（公開・破棄・取り下げ・文を伏せる・元に戻すで共通。Issue #593, #596）
 *
 * 応答: 200 操作した / 400 ID の形式が不正 / 404 テーマか論点が無い /
 *       409 論点がその操作のできる状態でない、またはほかの操作が進行中 / 500 失敗した
 * @param operation 検証済みのテーマ ID と論点 ID を受け取って行う操作
 * @param statusMismatchMessage 論点が操作のできる状態でないときに、管理者に見せる文
 */
const respondToSingleQuestionOperation = async (
  req: Request,
  res: Response,
  operation: (
    themeId: string,
    questionId: string
  ) => ReturnType<typeof publishDraftQuestion>,
  statusMismatchMessage: string
) => {
  const { themeId, questionId } = req.params;
  if (
    !mongoose.Types.ObjectId.isValid(themeId) ||
    !mongoose.Types.ObjectId.isValid(questionId)
  ) {
    return res.status(400).json({ message: "Invalid ID format" });
  }

  try {
    const result = await operation(themeId, questionId);
    switch (result.kind) {
      case "done":
        return res
          .status(200)
          .json({ message: "Question updated successfully" });
      case "statusMismatch":
        return res.status(409).json({ message: statusMismatchMessage });
      case "inProgress":
        return res
          .status(409)
          .json({ message: QUESTION_SET_IN_PROGRESS_MESSAGE });
      case "questionNotFound":
        return res.status(404).json({ message: "Question not found" });
      case "themeNotFound":
        return res.status(404).json({ message: "Theme not found" });
      default: {
        const exhaustive: never = result;
        return exhaustive;
      }
    }
  } catch (error) {
    console.error("Error updating question %s:", questionId, error);
    return res.status(500).json({
      message: "Error updating question",
      error: (error as Error).message,
    });
  }
};

/** 下書きでない論点を、公開・破棄しようとしたときの応答の文言 */
const NOT_DRAFT_MESSAGE =
  "この論点は下書きではありません。一覧を読み直してください。";

/**
 * POST /api/themes/:themeId/questions/:questionId/publish - 下書きの論点を1件だけ公開する（管理者用、Issue #593）
 *
 * 注意: 公開中の論点と、ほかの下書きはそのまま残る。
 */
export const publishQuestion = (req: Request, res: Response) =>
  respondToSingleQuestionOperation(
    req,
    res,
    publishDraftQuestion,
    NOT_DRAFT_MESSAGE
  );

/**
 * DELETE /api/themes/:themeId/questions/:questionId - 下書きの論点を1件だけ破棄する（管理者用、Issue #593）
 *
 * 注意: 公開中・取り下げた論点は、参加者が見た・会話した可能性があるため削除しない（409）。
 */
export const discardQuestion = (req: Request, res: Response) =>
  respondToSingleQuestionOperation(
    req,
    res,
    discardDraftQuestion,
    NOT_DRAFT_MESSAGE
  );

/**
 * POST /api/themes/:themeId/questions/:questionId/withdraw - 公開中の論点を1件だけ取り下げる（管理者用、Issue #593）
 *
 * 入力: ボディの withdrawalReason（必須。前後の空白を除いて1〜MAX_WITHDRAWAL_REASON_LENGTH 文字）。参加者にも見せる
 */
export const withdrawQuestion = async (req: Request, res: Response) => {
  const reason = parseWithdrawalReason(req.body?.withdrawalReason);
  if (!reason) {
    return res.status(400).json({ message: INVALID_WITHDRAWAL_REASON_MESSAGE });
  }
  // protect・admin を通った後のため、管理者の ID は必ずある
  const adminId = req.user?.id;
  if (!adminId) {
    return res.status(401).json({ message: "Not authorized" });
  }
  return respondToSingleQuestionOperation(
    req,
    res,
    (themeId, questionId) =>
      withdrawActiveQuestion(
        themeId,
        questionId,
        reason,
        new mongoose.Types.ObjectId(String(adminId))
      ),
    "この論点は公開中ではありません。一覧を読み直してください。"
  );
};

/**
 * POST /api/themes/:themeId/questions/:questionId/redact - 取り下げた論点の文を伏せる（管理者用、Issue #596）
 *
 * 入力: ボディの redactionReason（必須。前後の空白を除いて1〜MAX_WITHDRAWAL_REASON_LENGTH 文字）。参加者にも見せる
 * 注意: 公開中・下書きの論点は伏せられない（409）。公開中の論点は、先に取り下げる。
 */
export const redactQuestion = async (req: Request, res: Response) => {
  const reason = parseWithdrawalReason(req.body?.redactionReason);
  if (!reason) {
    return res.status(400).json({
      message: `論点の文を伏せる理由を1〜${MAX_WITHDRAWAL_REASON_LENGTH}文字で入力してください。`,
    });
  }
  // protect・admin を通った後のため、管理者の ID は必ずある
  const adminId = req.user?.id;
  if (!adminId) {
    return res.status(401).json({ message: "Not authorized" });
  }
  return respondToSingleQuestionOperation(
    req,
    res,
    (themeId, questionId) =>
      redactWithdrawnQuestion(
        themeId,
        questionId,
        reason,
        new mongoose.Types.ObjectId(String(adminId))
      ),
    "この論点は、取り下げ済みでないか、すでに文を伏せています。一覧を読み直してください。"
  );
};

/**
 * POST /api/themes/:themeId/questions/:questionId/restore - 伏せた論点の文を元に戻す（管理者用、Issue #596）
 *
 * 注意: 文が参加者にまた見えるようになる。論点は取り下げたまま。
 */
export const restoreQuestion = async (req: Request, res: Response) => {
  // protect・admin を通った後のため、管理者の ID は必ずある
  const adminId = req.user?.id;
  if (!adminId) {
    return res.status(401).json({ message: "Not authorized" });
  }
  return respondToSingleQuestionOperation(
    req,
    res,
    (themeId, questionId) =>
      restoreRedactedQuestion(
        themeId,
        questionId,
        new mongoose.Types.ObjectId(String(adminId))
      ),
    "この論点の文は伏せられていません。一覧を読み直してください。"
  );
};
