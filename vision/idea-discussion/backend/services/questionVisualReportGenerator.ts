/**
 * ビジュアルレポート生成サービス
 *
 * 目的: 重要論点に関連する課題・解決策からグラフィックレコーディング風のHTMLレポートを生成・取得する。
 * 注意: パイプライン設定（visual_report ステージ）からモデルとプロンプトを解決し、
 *       プロンプトの後に、意見に無いことを書かせないルールと、論点と課題・解決策を付けて LLM を呼び出す。
 *       themeId が存在しない場合は pipelineStages.ts の既定値にフォールバックする。
 */

import mongoose from "mongoose";
import {
  SUMMARY_GROUNDING_RULE,
  VISUAL_QUOTE_RULE,
} from "../constants/defaultPrompts.js";
import { shownOpinionCondition } from "../constants/opinionVisibility.js";
import { getPipelineStageById } from "../constants/pipelineStages.js";
import { relevantQuestionLinkCondition } from "../constants/questionLinkRelevance.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import QuestionVisualReport from "../models/QuestionVisualReport.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import { extractHtmlDocument } from "../utils/extractHtmlDocument.js";
import { resolveTierModel } from "./llmConnectionService.js";
import { callLLM } from "./llmService.js";
import { resolveStageConfig } from "./pipelineConfigService.js";

/**
 * 指定した質問IDの最新のビジュアルレポートを取得する
 * @param questionId - 重要論点の ID
 * @returns 最新のビジュアルレポートドキュメント。存在しない場合は null
 */
export async function getVisualReport(questionId: string) {
  return QuestionVisualReport.findOne({
    questionId: new mongoose.Types.ObjectId(questionId),
  }).sort({ version: -1 });
}

/**
 * 指定した質問IDのビジュアルレポートを生成してDBに保存する
 * @param questionId - 重要論点の ID
 * @returns 新規作成したビジュアルレポートドキュメント。紐付いた意見が無ければ、作らずに undefined
 */
export async function generateQuestionVisualReport(questionId: string) {
  try {
    console.log(
      `[VisualReportGenerator] Starting visual report generation for questionId: ${questionId}`
    );

    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      console.error(
        `[VisualReportGenerator] SharpQuestion not found for id: ${questionId}`
      );
      throw new Error("Question not found");
    }

    const links = await QuestionLink.find({
      questionId: questionId,
      ...relevantQuestionLinkCondition,
    });

    const problemLinks = links.filter(
      (link) => link.linkedItemType === "problem"
    );
    const solutionLinks = links.filter(
      (link) => link.linkedItemType === "solution"
    );

    problemLinks.sort(
      (a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0)
    );
    solutionLinks.sort(
      (a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0)
    );

    const problemIds = problemLinks.map((link) => link.linkedItemId);
    const solutionIds = solutionLinks.map((link) => link.linkedItemId);

    // 非公開にした意見（Issue #512）は材料にしない
    const problems = await Problem.find({
      _id: { $in: problemIds },
      ...shownOpinionCondition,
    });
    const solutions = await Solution.find({
      _id: { $in: solutionIds },
      ...shownOpinionCondition,
    });

    const sortedProblems = problemIds
      .map((id) => problems.find((p) => String(p._id) === id.toString()))
      .filter(Boolean);

    const sortedSolutions = solutionIds
      .map((id) => solutions.find((s) => String(s._id) === id.toString()))
      .filter(Boolean);

    const problemStatements = sortedProblems
      .map((p) => p?.statement)
      .filter((s): s is string => typeof s === "string");
    const solutionStatements = sortedSolutions
      .map((s) => s?.statement)
      .filter((s): s is string => typeof s === "string");

    console.log(
      `[VisualReportGenerator] Found ${problemStatements.length} related problems and ${solutionStatements.length} related solutions, sorted by relevance.`
    );

    if (problemStatements.length + solutionStatements.length === 0) {
      console.warn(
        `[VisualReportGenerator] Question ${questionId} has no linked opinions. Skipping visual report generation.`
      );
      return;
    }

    const markdownContent = `
# ${question.questionText}

## 課題点
${problemStatements.map((statement, index) => `${index + 1}. ${statement}`).join("\n")}

## 解決策
${solutionStatements.map((statement, index) => `${index + 1}. ${statement}`).join("\n")}
`;

    // パイプライン設定からビジュアルレポートステージのモデルとプロンプトを解決
    // themeId が存在しない場合は、図表の段のモデル（OpenRouter で未登録なら pipelineStages.ts の defaultModel）と、
    // 既定のプロンプトを使う
    const themeId = question.themeId?.toString();
    const visualStage = getPipelineStageById("visual_report");
    if (!visualStage) {
      throw new Error("visual_report stage is not defined");
    }
    const { model: visualModel, prompt: visualInstructions } = themeId
      ? await resolveStageConfig(themeId, "visual_report")
      : {
          model: await resolveTierModel("visual", visualStage.defaultModel),
          prompt: visualStage.defaultPrompt,
        };
    const visualPrompt = `
${visualInstructions}

${SUMMARY_GROUNDING_RULE}

${VISUAL_QUOTE_RULE}

## 変換する文章/記事
${markdownContent}
---
レスポンスは完全なHTML+CSSコードのみを返してください。`;

    console.log(
      "[VisualReportGenerator] Calling LLM to generate visual report..."
    );
    const completion = (await callLLM(
      [{ role: "user", content: visualPrompt }],
      false,
      visualModel,
      { purpose: "visual_report" }
    )) as string;
    if (!completion) {
      throw new Error("Failed to generate visual report");
    }
    const overallAnalysis = extractHtmlDocument(completion);

    // Find the latest existing report for this questionId to determine the next version
    const latestReport = await QuestionVisualReport.findOne({
      questionId: question._id,
    }).sort({ version: -1 }); // Sort by version descending to get the highest

    const nextVersion = latestReport ? latestReport.version + 1 : 1; // Calculate next version

    // Create a new report instance with the incremented version
    const newVisualReport = new QuestionVisualReport({
      questionId: question._id,
      questionText: question.questionText,
      overallAnalysis,
      // 実際に材料にした意見だけを記録する。後で非公開にされたら、この版を参加者に見せない（Issue #512）
      sourceProblemIds: problems.map((problem) => problem._id),
      sourceSolutionIds: solutions.map((solution) => solution._id),
      version: nextVersion, // Use the calculated next version
    });

    // Save the new report document
    await newVisualReport.save();

    console.log(
      `[VisualReportGenerator] Successfully saved new visual report (version ${nextVersion}) for questionId: ${questionId}`
    );

    return newVisualReport; // Return the newly created report
  } catch (error) {
    console.error(
      "[VisualReportGenerator] Error generating visual report for questionId %s:",
      questionId,
      error
    );
    throw error;
  }
}
