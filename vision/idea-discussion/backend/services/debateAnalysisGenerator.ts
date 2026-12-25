/**
 * 議論分析生成サービス
 *
 * 目的: 重要論点に関連する課題・解決策から議論分析（対立軸・合意点・対立点）を生成・取得する。
 * 注意: パイプライン設定（debate_analysis ステージ）からモデルとプロンプトを解決し、
 *       プロンプトの後に論点と課題・解決策を付けて LLM を呼び出す。
 */

import mongoose from "mongoose";
import { relevantQuestionLinkCondition } from "../constants/questionLinkRelevance.js";
import DebateAnalysis from "../models/DebateAnalysis.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import { callLLM } from "./llmService.js";
import { resolveStageConfig } from "./pipelineConfigService.js";

/**
 * 指定した質問IDの最新の議論分析を取得する
 * @param questionId - 重要論点の ID
 * @returns 最新の議論分析ドキュメント。存在しない場合は null
 */
export async function getDebateAnalysis(questionId: string) {
  return DebateAnalysis.findOne({
    questionId: new mongoose.Types.ObjectId(questionId),
  }).sort({ version: -1 });
}

/**
 * 指定した質問IDの議論分析を生成してDBに保存する
 * @param questionId - 重要論点の ID
 * @returns 新規作成した議論分析ドキュメント
 */
export async function generateDebateAnalysis(questionId: string) {
  try {
    console.log(
      `[DebateAnalysisGenerator] Starting debate analysis generation for questionId: ${questionId}`
    );

    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      console.error(
        `[DebateAnalysisGenerator] SharpQuestion not found for id: ${questionId}`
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

    const problems = await Problem.find({ _id: { $in: problemIds } });
    const solutions = await Solution.find({ _id: { $in: solutionIds } });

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
      `[DebateAnalysisGenerator] Found ${problemStatements.length} related problems and ${solutionStatements.length} related solutions, sorted by relevance.`
    );

    const markdownContent = `
# ${question.questionText}

## 課題点
${problemStatements.map((statement, index) => `${index + 1}. ${statement}`).join("\n")}

## 解決策
${solutionStatements.map((statement, index) => `${index + 1}. ${statement}`).join("\n")}
`;

    // パイプライン設定から論点分析ステージのモデルとプロンプトを解決
    const themeId = question.themeId?.toString();
    if (!themeId) {
      console.warn(
        `[DebateAnalysisGenerator] Question ${questionId} does not have a themeId. Skipping debate analysis generation.`
      );
      return;
    }
    const { model: debateModel, prompt: debateInstructions } =
      await resolveStageConfig(themeId, "debate_analysis");
    const debatePrompt = `
${debateInstructions}

## 入力テキスト
${markdownContent}
---

日本語でJSONのみを返してください。JSONの前後にバッククォートやコメントは不要です。`;

    console.log(
      "[DebateAnalysisGenerator] Calling LLM to generate debate analysis..."
    );
    const completion = (await callLLM(
      [{ role: "user", content: debatePrompt }],
      true,
      debateModel,
      { purpose: "debate_analysis" }
    )) as {
      axes?: object[];
      agreementPoints?: string[];
      disagreementPoints?: string[];
    };
    if (!completion) {
      throw new Error("Failed to generate debate analysis");
    }

    const latestAnalysis = await DebateAnalysis.findOne({
      questionId: question._id,
    }).sort({ version: -1 }); // Sort by version descending to get the highest

    const nextVersion = latestAnalysis ? latestAnalysis.version + 1 : 1; // Calculate next version

    const newDebateAnalysis = new DebateAnalysis({
      questionId: question._id,
      questionText: question.questionText,
      axes: completion.axes || [],
      agreementPoints: completion.agreementPoints || [],
      disagreementPoints: completion.disagreementPoints || [],
      sourceProblemIds: problemIds,
      sourceSolutionIds: solutionIds,
      version: nextVersion, // Use the calculated next version
    });

    await newDebateAnalysis.save();

    console.log(
      `[DebateAnalysisGenerator] Successfully saved new debate analysis (version ${nextVersion}) for questionId: ${questionId}`
    );

    return newDebateAnalysis; // Return the newly created analysis
  } catch (error) {
    console.error(
      "[DebateAnalysisGenerator] Error generating debate analysis for questionId %s:",
      questionId,
      error
    );
    throw error;
  }
}
