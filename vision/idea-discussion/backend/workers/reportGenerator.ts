/**
 * レポート生成ワーカー
 *
 * 目的: 重要論点に関連する課題と解決策から市民向けレポートを生成し、DB に保存する。
 * 注意: レポートは上書きせずに版を重ねて保存する。
 */

import { relevantQuestionLinkCondition } from "../constants/questionLinkRelevance.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import ReportExample from "../models/ReportExample.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import { callLLM } from "../services/llmService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";

/** レポート生成 LLM レスポンスの型 */
interface ReportLLMResponse {
  introduction?: string;
  issues?: Array<{ title: string; description: string }>;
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

    const problems = await Problem.find({ _id: { $in: problemIds } });
    const solutions = await Solution.find({ _id: { $in: solutionIds } });

    const sortedProblems = problemIds
      .map((id) => problems.find((p) => String(p._id) === id.toString()))
      .filter(Boolean);

    const sortedSolutions = solutionIds
      .map((id) => solutions.find((s) => String(s._id) === id.toString()))
      .filter(Boolean);

    const problemStatements = sortedProblems.map((p) => p?.statement);
    const solutionStatements = sortedSolutions.map((s) => s?.statement);

    console.log(
      `[ReportGenerator] Found ${problemStatements.length} related problems and ${solutionStatements.length} related solutions, sorted by relevance.`
    );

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
        content: reportPrompt,
      },
      {
        role: "user" as const,
        content: `Generate a report example for the following question:
Question: ${question.questionText}

Related Problems (sorted by relevance - higher items are more relevant to the question):
${problemStatements.length > 0 ? problemStatements.map((p) => `- ${p}`).join("\n") : "- None provided"}

Related Solutions (sorted by relevance - higher items are more relevant to the question):
${solutionStatements.length > 0 ? solutionStatements.map((s) => `- ${s}`).join("\n") : "- None provided"}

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
        response
      );
      throw new Error(
        "Invalid response format from LLM for report example generation."
      );
    }
    // 検証で絞り込んだ型（introduction・issues が必ずある）で返す
    const llmResponse = {
      introduction: response.introduction,
      issues: response.issues,
    };

    console.log(
      `[ReportGenerator] LLM generated report example with ${llmResponse.issues.length} issues`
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
