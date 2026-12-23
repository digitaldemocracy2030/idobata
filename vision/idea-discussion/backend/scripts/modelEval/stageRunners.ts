/**
 * ステージごとの検証の実行
 *
 * 目的: 候補モデル1つ・ステージ1つの検証を、本番と同じワーカーのコードで実行し、出力を集める（issue #268）。
 * 手順: 1. 検証用のテーマを作り、pipelineConfig で対象ステージにだけ候補モデルを設定する。
 *          ほかのステージには BLOCKED_MODEL を設定し、副作用の LLM 呼び出しを止める。
 *       2. データセットから、そのステージの入力をテーマに入れる。
 *       3. ワーカー（またはコントローラー）を呼び、DB に保存された出力を読み出す。
 * 注意: 接続先は検証専用の DB であること。確認は run.ts が接続前に行う。
 *       後段ステージ（linking 以降）には、データセットの固定の課題・解決策・論点・正解の紐付けを与え、
 *       前段のモデルの出力差が混ざらないようにする。
 */
import type { Request, Response } from "express";
import type { Types } from "mongoose";
import { PIPELINE_STAGES } from "../../constants/pipelineStages.js";
import { handleNewMessageByTheme } from "../../controllers/chatController.js";
import ChatThread from "../../models/ChatThread.js";
import DebateAnalysis from "../../models/DebateAnalysis.js";
import ImportedItem from "../../models/ImportedItem.js";
import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import QuestionVisualReport from "../../models/QuestionVisualReport.js";
import ReportExample from "../../models/ReportExample.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Solution from "../../models/Solution.js";
import Theme from "../../models/Theme.js";
import { generateDebateAnalysis } from "../../services/debateAnalysisGenerator.js";
import { generateQuestionVisualReport } from "../../services/questionVisualReportGenerator.js";
import { processExtraction } from "../../workers/extractionWorker.js";
import { linkQuestionToAllItems } from "../../workers/linkingWorker.js";
import { generateSharpQuestions } from "../../workers/questionGenerator.js";
import { generateReportExample } from "../../workers/reportGenerator.js";
import type { EvalDataset } from "./dataset/types.js";
import type { EvalStageId } from "./evalConfig.js";
import { BLOCKED_MODEL } from "./llmCallRecorder.js";
import {
  checkGeneratedQuestions,
  countSentences,
  scoreLinking,
} from "./metrics.js";

/** 1回の検証で集めた出力と、自動採点の結果 */
interface StageOutput {
  outputs: unknown;
  metrics: unknown;
}

/** 課題・解決策を保存するときの sourceType（固定データであることが分かる値にする） */
const FIXED_SOURCE_TYPE = "model_eval_fixture";
/** 固定の正解の紐付けに付ける関連度（レポート系ステージが必ず使う値にする） */
const GOLD_LINK_RELEVANCE_SCORE = 1;

/**
 * 検証用のテーマを作る
 *
 * 対象ステージにだけ候補モデルを設定し、ほかのステージは BLOCKED_MODEL にする。
 */
async function createRunTheme(
  dataset: EvalDataset,
  stageId: EvalStageId,
  model: string
): Promise<Types.ObjectId> {
  const pipelineConfig = Object.fromEntries(
    PIPELINE_STAGES.map((stage) => [
      stage.id,
      { model: stage.id === stageId ? model : BLOCKED_MODEL },
    ])
  );
  const theme = await Theme.create({
    title: `${dataset.theme.title}（検証: ${stageId} / ${model}）`,
    description: dataset.theme.description,
    pipelineConfig,
  });
  return theme._id;
}

/** データセットの ID と、保存したドキュメントの ID の対応 */
interface SeededIds {
  statementIds: Map<string, Types.ObjectId>;
  questionIds: Map<string, Types.ObjectId>;
}

/** 固定の課題・解決策をテーマに入れる（problemsOnly なら課題だけ） */
async function seedStatements(
  dataset: EvalDataset,
  themeId: Types.ObjectId,
  { problemsOnly }: { problemsOnly: boolean }
): Promise<Map<string, Types.ObjectId>> {
  const statementIds = new Map<string, Types.ObjectId>();
  for (const statement of dataset.statements) {
    if (problemsOnly && statement.type !== "problem") {
      continue;
    }
    const StatementModel = statement.type === "problem" ? Problem : Solution;
    const saved = await StatementModel.create({
      statement: statement.statement,
      // 固定データには元の対話がないため、テーマの ID を出所として入れる
      sourceOriginId: themeId,
      sourceType: FIXED_SOURCE_TYPE,
      version: 1,
      themeId,
    });
    statementIds.set(statement.id, saved._id);
  }
  return statementIds;
}

/** 固定の課題・解決策と論点をテーマに入れる */
async function seedStatementsAndQuestions(
  dataset: EvalDataset,
  themeId: Types.ObjectId
): Promise<SeededIds> {
  const statementIds = await seedStatements(dataset, themeId, {
    problemsOnly: false,
  });
  const questionIds = new Map<string, Types.ObjectId>();
  for (const question of dataset.questions) {
    const saved = await SharpQuestion.create({
      questionText: question.questionText,
      tagLine: question.tagLine,
      tags: question.tags,
      themeId,
    });
    questionIds.set(question.id, saved._id);
  }
  return { statementIds, questionIds };
}

/** 正解の紐付けを、関連度 1 の紐付けとして保存する */
async function seedGoldLinks(
  dataset: EvalDataset,
  { statementIds, questionIds }: SeededIds
): Promise<void> {
  for (const link of dataset.goldLinks) {
    const isProblem = link.linkType === "prompts_question";
    await QuestionLink.create({
      questionId: questionIds.get(link.questionId),
      linkedItemId: statementIds.get(link.statementId),
      linkedItemType: isProblem ? "problem" : "solution",
      linkedItemTypeModel: isProblem ? "Problem" : "Solution",
      linkType: link.linkType,
      relevanceScore: GOLD_LINK_RELEVANCE_SCORE,
      rationale: "検証用データセットの正解の紐付け",
    });
  }
}

/** 抽出された課題・解決策を、出所ごとに読み出す */
async function readExtracted(sourceOriginId: Types.ObjectId) {
  const [problems, solutions] = await Promise.all([
    Problem.find({ sourceOriginId }).lean(),
    Solution.find({ sourceOriginId }).lean(),
  ]);
  return {
    problems: problems.map((p) => p.statement),
    solutions: solutions.map((s) => s.statement),
  };
}

/** 抽出件数の合計を数える */
function summarizeExtraction(
  results: { problems: string[]; solutions: string[] }[]
) {
  return {
    sources: results.length,
    problems: results.reduce((sum, r) => sum + r.problems.length, 0),
    solutions: results.reduce((sum, r) => sum + r.solutions.length, 0),
    emptySources: results.filter(
      (r) => r.problems.length + r.solutions.length === 0
    ).length,
  };
}

/**
 * チャットの抽出（extraction_chat）
 *
 * 本番では、参加者の発言に AI が応答するたびに、スレッド全体を入力として抽出を実行する
 * （抽出プロンプトは最新の参加者の発言に注目し、既に抽出した課題・解決策を更新する）。
 * 同じ流れを再現するため、参加者の発言ごとに「その発言への AI の応答まで」をスレッドに入れて抽出する。
 */
async function runExtractionChat(
  dataset: EvalDataset,
  themeId: Types.ObjectId
): Promise<StageOutput> {
  const outputs = [];
  for (const thread of dataset.chatThreads) {
    const saved = await ChatThread.create({
      userId: `model-eval-${thread.id}`,
      themeId,
      messages: [],
    });
    for (const [index, message] of thread.messages.entries()) {
      if (message.role !== "user") {
        continue;
      }
      // 本番では AI の応答を保存したあとに抽出するため、直後の AI の応答までを入れる
      const turnEnd = Math.min(index + 2, thread.messages.length);
      await ChatThread.updateOne(
        { _id: saved._id },
        { $set: { messages: thread.messages.slice(0, turnEnd) } }
      );
      await processExtraction({
        data: {
          sourceType: "chat",
          sourceOriginId: String(saved._id),
          themeId: String(themeId),
        },
      });
    }
    outputs.push({
      sourceId: thread.id,
      expectedPoints: thread.expectedPoints,
      ...(await readExtracted(saved._id)),
    });
  }
  return { outputs, metrics: summarizeExtraction(outputs) };
}

/** インポートテキストの抽出（extraction_import） */
async function runExtractionImport(
  dataset: EvalDataset,
  themeId: Types.ObjectId
): Promise<StageOutput> {
  const outputs = [];
  for (const item of dataset.importedItems) {
    const saved = await ImportedItem.create({
      sourceType: item.sourceType,
      content: item.content,
      status: "pending",
      themeId,
    });
    await processExtraction({
      data: {
        sourceType: item.sourceType,
        sourceOriginId: String(saved._id),
        themeId: String(themeId),
      },
    });
    const reloaded = await ImportedItem.findById(saved._id).lean();
    outputs.push({
      sourceId: item.id,
      content: item.content,
      expectedPoints: item.expectedPoints,
      importStatus: reloaded?.status ?? null,
      ...(await readExtracted(saved._id)),
    });
  }
  return { outputs, metrics: summarizeExtraction(outputs) };
}

/** コントローラーの応答を受け取る、最小限の Response の代わり */
function createCapturingResponse() {
  const captured: { status: number; body: unknown } = {
    status: 200,
    body: null,
  };
  const res = {
    status(code: number) {
      captured.status = code;
      return res;
    },
    json(body: unknown) {
      captured.body = body;
      return res;
    },
  };
  return { res, captured };
}

/**
 * チャット対話（chat）
 *
 * データセットの各チャットについて、参加者の発言ごとに「それまでの対話」を入れたスレッドを作り、
 * 次の発言を送って AI の応答を1つ得る。応答がデータセットの続きとずれても、次の発言の入力は変わらない。
 */
async function runChat(
  dataset: EvalDataset,
  themeId: Types.ObjectId
): Promise<StageOutput> {
  const outputs = [];
  for (const thread of dataset.chatThreads) {
    for (const [index, message] of thread.messages.entries()) {
      if (message.role !== "user") {
        continue;
      }
      // スレッドは「利用者 × テーマ」で1つのため、発言ごとに別の利用者にする
      const userId = `model-eval-${thread.id}-${index}`;
      const history = thread.messages.slice(0, index);
      const saved =
        history.length > 0
          ? await ChatThread.create({ userId, themeId, messages: history })
          : null;
      const { res, captured } = createCapturingResponse();
      // コントローラーが読む項目だけを持つ Request の代わり
      const req = {
        params: { themeId: String(themeId) },
        body: {
          userId,
          message: message.content,
          ...(saved ? { threadId: String(saved._id) } : {}),
        },
      } as unknown as Request;
      await handleNewMessageByTheme(req, res as unknown as Response);

      const body = captured.body as { response?: unknown } | null;
      const reply = typeof body?.response === "string" ? body.response : null;
      outputs.push({
        sourceId: thread.id,
        turnIndex: index,
        userMessage: message.content,
        httpStatus: captured.status,
        reply,
        sentenceCount: reply === null ? null : countSentences(reply),
      });
    }
  }
  const replies = outputs.filter((o) => o.sentenceCount !== null);
  return {
    outputs,
    metrics: {
      turns: outputs.length,
      failedTurns: outputs.length - replies.length,
      // プロンプトの「最大でも4文以内」を超えた応答の数
      overFourSentences: replies.filter((o) => (o.sentenceCount ?? 0) > 4)
        .length,
    },
  };
}

/** 重要論点生成（question_generation） */
async function runQuestionGeneration(
  dataset: EvalDataset,
  themeId: Types.ObjectId
): Promise<StageOutput> {
  await seedStatements(dataset, themeId, { problemsOnly: true });
  await generateSharpQuestions(String(themeId));
  const questions = await SharpQuestion.find({ themeId }).lean();
  const outputs = questions.map((q) => ({
    question: q.questionText,
    tagLine: q.tagLine ?? "",
    tags: q.tags ?? [],
  }));
  return { outputs, metrics: checkGeneratedQuestions(outputs) };
}

/** 保存した ID から、データセットの ID を引く表を作る */
function invertIds(ids: Map<string, Types.ObjectId>): Map<string, string> {
  return new Map(
    [...ids].map(([datasetId, docId]) => [String(docId), datasetId])
  );
}

/** リンキング判定（linking） */
async function runLinking(
  dataset: EvalDataset,
  themeId: Types.ObjectId
): Promise<StageOutput> {
  const seeded = await seedStatementsAndQuestions(dataset, themeId);
  for (const questionId of seeded.questionIds.values()) {
    await linkQuestionToAllItems(String(questionId));
  }

  const statementByDocId = invertIds(seeded.statementIds);
  const questionByDocId = invertIds(seeded.questionIds);
  const links = await QuestionLink.find({
    questionId: { $in: [...seeded.questionIds.values()] },
  }).lean();
  const outputs = links.map((link) => ({
    questionId: questionByDocId.get(String(link.questionId)) ?? "unknown",
    statementId: statementByDocId.get(String(link.linkedItemId)) ?? "unknown",
    linkType: link.linkType,
    relevanceScore: link.relevanceScore ?? null,
    rationale: link.rationale ?? null,
  }));
  return { outputs, metrics: scoreLinking(dataset, outputs) };
}

/** 論点ごとに出力を生成して読み出す、レポート系ステージの共通の流れ */
async function runPerQuestion(
  dataset: EvalDataset,
  themeId: Types.ObjectId,
  generateAndRead: (questionId: Types.ObjectId) => Promise<unknown>
): Promise<StageOutput> {
  const seeded = await seedStatementsAndQuestions(dataset, themeId);
  await seedGoldLinks(dataset, seeded);
  const outputs = [];
  for (const [datasetQuestionId, questionId] of seeded.questionIds) {
    // 1つの論点で失敗しても、ほかの論点の比較は続ける。失敗は出力に残して採点で数える
    try {
      outputs.push({
        questionId: datasetQuestionId,
        output: await generateAndRead(questionId),
        error: null,
      });
    } catch (error) {
      outputs.push({
        questionId: datasetQuestionId,
        output: null,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return {
    outputs,
    metrics: {
      questions: outputs.length,
      missingOutputs: outputs.filter((o) => o.output === null).length,
    },
  };
}

/**
 * 1つのステージを、1つの候補モデルで検証する
 *
 * @returns 集めた出力と自動採点の結果
 */
export async function runStage(
  dataset: EvalDataset,
  stageId: EvalStageId,
  model: string
): Promise<StageOutput> {
  const themeId = await createRunTheme(dataset, stageId, model);
  switch (stageId) {
    case "chat":
      return runChat(dataset, themeId);
    case "extraction_chat":
      return runExtractionChat(dataset, themeId);
    case "extraction_import":
      return runExtractionImport(dataset, themeId);
    case "question_generation":
      return runQuestionGeneration(dataset, themeId);
    case "linking":
      return runLinking(dataset, themeId);
    case "report":
      return runPerQuestion(dataset, themeId, async (questionId) => {
        await generateReportExample(String(questionId));
        return ReportExample.findOne({ questionId }).lean();
      });
    case "debate_analysis":
      return runPerQuestion(dataset, themeId, async (questionId) => {
        await generateDebateAnalysis(String(questionId));
        return DebateAnalysis.findOne({ questionId }).lean();
      });
    case "visual_report":
      return runPerQuestion(dataset, themeId, async (questionId) => {
        await generateQuestionVisualReport(String(questionId));
        return QuestionVisualReport.findOne({ questionId }).lean();
      });
    default: {
      const exhaustive: never = stageId;
      throw new Error(`未対応のステージです: ${exhaustive}`);
    }
  }
}
