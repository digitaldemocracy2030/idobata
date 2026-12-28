/**
 * 議論分析生成サービス
 *
 * 目的: 重要論点に関連する課題・解決策から議論分析（対立軸・合意点・対立点）を生成・取得する。
 * 注意: パイプライン設定（debate_analysis ステージ）からモデルとプロンプトを解決し、
 *       プロンプトの後に、意見に無いことを書かせないルールと、論点と課題・解決策を付けて LLM を呼び出す。
 *       もとの意見の番号が足りない項目は、保存する前に落とす（summarySources.ts）。
 */

import mongoose from "mongoose";
import {
  DEBATE_SOURCES_RULE,
  SUMMARY_GROUNDING_RULE,
} from "../constants/defaultPrompts.js";
import { shownOpinionCondition } from "../constants/opinionVisibility.js";
import { relevantQuestionLinkCondition } from "../constants/questionLinkRelevance.js";
import DebateAnalysis from "../models/DebateAnalysis.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import { callLLM } from "./llmService.js";
import { resolveStageConfig } from "./pipelineConfigService.js";
import { numberOpinions, readSources } from "./summarySources.js";

/** 合意点・対立点・対立軸を書くのに要る、もとの意見の数 */
const MIN_SOURCES = 2;

/** LLM が返す論点まとめ。形が違うこともあるので、使う前に確かめる */
interface DebateLLMResponse {
  axes?: {
    title?: string;
    options?: { label?: string; description?: string; sources?: unknown }[];
  }[];
  agreementPoints?: { text?: string; sources?: unknown }[];
  disagreementPoints?: { text?: string; sources?: unknown }[];
}

const toArray = <T>(value: T[] | undefined): T[] =>
  Array.isArray(value) ? value : [];

/**
 * もとの意見が足りない項目を落とす
 *
 * - 対立軸: もとの意見がある選択肢だけを残す。選択肢が 2 つ以上残り、もとの意見が合わせて 2 件以上あるものだけを残す
 * - 合意点: 課題どうし、または解決策どうしで、もとの意見が 2 件以上あるものだけを残す。
 *   1 件の課題と、それに応えた解決策は、同じ話から出ていることが多く、2 人が同じことを述べたとは言えないため
 * - 対立点: もとの意見が 2 件以上あるものだけを残す
 * @throws 項目があるのに、実在する番号が 1 つも無いとき（番号を付ける指示が守られていない。空のまとめで前の版を隠さない）
 */
function keepGroundedItems(
  response: DebateLLMResponse,
  ids: ReadonlySet<string>
) {
  const axes = toArray(response.axes);
  const agreements = toArray(response.agreementPoints);
  const disagreements = toArray(response.disagreementPoints);

  const items = [
    // 選択肢の無い対立軸も、もとの意見が無い項目として数える（空のまとめで前の版を隠さない）
    ...axes.flatMap((axis) => {
      const options = toArray(axis?.options);
      return options.length > 0 ? options : [{}];
    }),
    ...agreements,
    ...disagreements,
  ];
  if (
    items.length > 0 &&
    items.every((item) => readSources(item, ids).length === 0)
  ) {
    throw new Error("Debate analysis has no item with a valid source");
  }

  const hasEnoughSources = (sources: string[]) => sources.length >= MIN_SOURCES;
  /** 課題どうし、または解決策どうしで足りているか */
  const hasEnoughOfOneType = (sources: string[]) =>
    ["P", "S"].some((type) =>
      hasEnoughSources(sources.filter((id) => id.startsWith(type)))
    );
  const toPoints = (
    points: { text?: string; sources?: unknown }[],
    isEnough: (sources: string[]) => boolean
  ) =>
    points
      .filter((point) => isEnough(readSources(point, ids)))
      .map((point) => point.text)
      .filter((text): text is string => typeof text === "string" && !!text);

  return {
    axes: axes
      .map((axis) => ({
        title: axis?.title,
        options: toArray(axis?.options).filter(
          (option) => readSources(option, ids).length > 0
        ),
      }))
      .filter(
        ({ options }) =>
          options.length >= 2 &&
          new Set(options.flatMap((option) => readSources(option, ids))).size >=
            MIN_SOURCES
      )
      .map(({ title, options }) => ({
        title,
        options: options.map(({ label, description }) => ({
          label,
          description,
        })),
      })),
    agreementPoints: toPoints(agreements, hasEnoughOfOneType),
    disagreementPoints: toPoints(disagreements, hasEnoughSources),
  };
}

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

/** 論点まとめの最新の結果の要約（管理画面で、空のまとめに気づけるようにするため） */
export interface DebateAnalysisSummary {
  /** 対立軸・合意点・対立点が1つも無いか */
  isEmpty: boolean;
  /** まとめの材料にした意見（課題と解決策）の数 */
  opinionCount: number;
  createdAt: Date;
}

/**
 * 論点ごとに、最新の論点まとめの要約を返す
 * @param questionIds - 重要論点の ID
 * @returns 論点 ID → 要約。論点まとめをまだ作っていない論点は含まない
 */
export async function getDebateAnalysisSummaries(
  questionIds: mongoose.Types.ObjectId[]
): Promise<Record<string, DebateAnalysisSummary>> {
  // 版の古い順に並べ、同じ論点では後の（新しい）版で上書きする
  const analyses = await DebateAnalysis.find({
    questionId: { $in: questionIds },
  })
    .sort({ version: 1 })
    .lean();
  return Object.fromEntries(
    analyses.map((analysis) => [
      String(analysis.questionId),
      {
        isEmpty:
          !analysis.axes?.length &&
          !analysis.agreementPoints?.length &&
          !analysis.disagreementPoints?.length,
        opinionCount:
          (analysis.sourceProblemIds?.length ?? 0) +
          (analysis.sourceSolutionIds?.length ?? 0),
        createdAt: analysis.createdAt,
      },
    ])
  );
}

/**
 * 指定した質問IDの議論分析を生成してDBに保存する
 * @param questionId - 重要論点の ID
 * @returns 新規作成した議論分析ドキュメント。紐付いた意見が無ければ、作らずに undefined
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
      `[DebateAnalysisGenerator] Found ${problemStatements.length} related problems and ${solutionStatements.length} related solutions, sorted by relevance.`
    );

    const opinions = numberOpinions(problemStatements, solutionStatements);
    if (opinions.ids.size === 0) {
      console.warn(
        `[DebateAnalysisGenerator] Question ${questionId} has no linked opinions. Skipping debate analysis generation.`
      );
      return;
    }

    const markdownContent = `
# ${question.questionText}

## 課題点
${opinions.problems.join("\n")}

## 解決策
${opinions.solutions.join("\n")}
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

${SUMMARY_GROUNDING_RULE}

${DEBATE_SOURCES_RULE}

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
    )) as DebateLLMResponse;
    if (!completion) {
      throw new Error("Failed to generate debate analysis");
    }
    const grounded = keepGroundedItems(completion, opinions.ids);
    console.log(
      `[DebateAnalysisGenerator] Kept ${grounded.axes.length}/${toArray(completion.axes).length} axes, ${grounded.agreementPoints.length}/${toArray(completion.agreementPoints).length} agreements, ${grounded.disagreementPoints.length}/${toArray(completion.disagreementPoints).length} disagreements with valid sources`
    );

    const latestAnalysis = await DebateAnalysis.findOne({
      questionId: question._id,
    }).sort({ version: -1 }); // Sort by version descending to get the highest

    const nextVersion = latestAnalysis ? latestAnalysis.version + 1 : 1; // Calculate next version

    const newDebateAnalysis = new DebateAnalysis({
      questionId: question._id,
      questionText: question.questionText,
      ...grounded,
      // 実際に材料にした意見だけを記録する。後で非公開にされたら、この版を参加者に見せない（Issue #512）
      sourceProblemIds: problems.map((problem) => problem._id),
      sourceSolutionIds: solutions.map((solution) => solution._id),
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
