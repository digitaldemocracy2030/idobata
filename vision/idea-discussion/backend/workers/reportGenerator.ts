/**
 * レポート生成ワーカー
 *
 * 目的: 重要論点に関連する課題と解決策から市民向けレポートを生成し、DB に保存する。
 * 注意: レポートは上書きせずに版を重ねて保存する。
 *       もとの意見の番号が無い項目は、保存する前に落とす（summarySources.ts）。
 */

import {
  REPORT_SOURCES_RULE,
  SUMMARY_GROUNDING_RULE,
} from "../constants/defaultPrompts.js";
import { shownOpinionCondition } from "../constants/opinionVisibility.js";
import { relevantQuestionLinkCondition } from "../constants/questionLinkRelevance.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import ReportExample from "../models/ReportExample.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import { callLLM } from "../services/llmService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import { numberOpinions, readSources } from "../services/summarySources.js";
import { contentForLog } from "../utils/llmContentLog.js";

/** レポート生成 LLM レスポンスの型 */
interface ReportLLMResponse {
  introduction?: string;
  issues?: Array<{ title: string; description: string; sources?: unknown }>;
}

async function generateReportExample(questionId: string): Promise<void> {
  console.log(
    `[ReportGenerator] Starting report example generation for questionId: ${questionId}`
  );
  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      console.error(
        `[ReportGenerator] SharpQuestion not found for id: ${questionId}`
      );
      return;
    }
    console.log(`[ReportGenerator] Found question: "${question.questionText}"`);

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
      `[ReportGenerator] Found ${problemStatements.length} related problems and ${solutionStatements.length} related solutions, sorted by relevance.`
    );

    const opinions = numberOpinions(problemStatements, solutionStatements);
    if (opinions.ids.size === 0) {
      console.warn(
        `[ReportGenerator] Question ${questionId} has no linked opinions. Skipping report generation.`
      );
      return;
    }

    // パイプライン設定からレポートステージのモデルとプロンプトを解決
    const themeId = question.themeId?.toString();
    if (!themeId) {
      console.warn(
        `[ReportGenerator] Question ${questionId} does not have a themeId. Skipping report generation.`
      );
      return;
    }
    const { model: reportModel, prompt: reportPrompt } =
      await resolveStageConfig(themeId, "report");

    const messages = [
      {
        role: "system" as const,
        content: `${reportPrompt}

${SUMMARY_GROUNDING_RULE}

${REPORT_SOURCES_RULE}`,
      },
      {
        role: "user" as const,
        content: `Generate a report example for the following question:
Question: ${question.questionText}

Related Problems (sorted by relevance - higher items are more relevant to the question):
${opinions.problems.join("\n") || "- None provided"}

Related Solutions (sorted by relevance - higher items are more relevant to the question):
${opinions.solutions.join("\n") || "- None provided"}

Please provide the output as a JSON object with "introduction" and "issues" keys as described. When considering the problems and solutions, prioritize those listed at the top as they are more relevant to the question.`,
      },
    ];

    console.log("[ReportGenerator] Calling LLM to generate report example...");
    const response = (await callLLM(messages, true, reportModel, {
      purpose: "report",
    })) as ReportLLMResponse;
    if (
      !response ||
      typeof response !== "object" ||
      !response.introduction ||
      !Array.isArray(response.issues) ||
      response.issues.length === 0
    ) {
      console.error(
        "[ReportGenerator] Failed to get valid JSON response from LLM:",
        contentForLog(response)
      );
      throw new Error(
        "Invalid response format from LLM for report example generation."
      );
    }
    const groundedIssues = response.issues.filter(
      (issue) => readSources(issue, opinions.ids).length > 0
    );
    if (groundedIssues.length === 0) {
      throw new Error("Report example has no issue with a valid source");
    }
    // 検証で絞り込んだ型（introduction・issues が必ずある）で返す
    const llmResponse = {
      introduction: response.introduction,
      issues: groundedIssues.map(({ title, description }) => ({
        title,
        description,
      })),
    };

    console.log(
      `[ReportGenerator] Kept ${llmResponse.issues.length}/${response.issues.length} issues with valid sources`
    );

    // レポートは上書きせずに版を重ねて残しておく
    const latestReportExample = await ReportExample.findOne({
      questionId: questionId,
    }).sort({ version: -1 });
    const nextVersion = latestReportExample
      ? latestReportExample.version + 1
      : 1;

    const reportExample = new ReportExample({
      questionId: questionId,
      introduction: llmResponse.introduction,
      issues: llmResponse.issues,
      // 実際に材料にした意見だけを記録する。後で非公開にされたら、この版を参加者に見せない（Issue #512）
      sourceProblemIds: problems.map((problem) => problem._id),
      sourceSolutionIds: solutions.map((solution) => solution._id),
      version: nextVersion,
    });

    await reportExample.save();
    console.log(
      `[ReportGenerator] Successfully saved report example with ID: ${reportExample._id}`
    );
  } catch (error) {
    console.error(
      "[ReportGenerator] Error generating report example for questionId %s:",
      questionId,
      error
    );
  }
}

export { generateReportExample };
