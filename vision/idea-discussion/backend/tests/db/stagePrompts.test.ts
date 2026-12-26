/**
 * 論点分析・レポート生成・ビジュアルレポートのプロンプトのテスト
 *
 * 目的: 管理画面で変えられ、参加者にも公開するプロンプトが、実際に LLM へ渡るものと同じであることを確かめる。
 *       - テーマで変えていなければ、既定のプロンプト（pipelineStages.ts）が渡る
 *       - テーマで変えていれば、変えたプロンプトが渡り、既定のプロンプトは渡らない
 *       - どちらの場合も、論点の文と、紐付いた課題が渡る
 *       - どちらの場合も、意見に無いことを書かせないルールが、プロンプトの後に渡る
 * 前提: 本物の MongoDB を使い、LLM だけを差し替える。LLM の返事は空にして、保存の処理まで進めない。
 */
import mongoose from "mongoose";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../../services/llmService.js", () => ({ callLLM: vi.fn() }));

import {
  DEBATE_SOURCES_RULE,
  REPORT_SOURCES_RULE,
  SUMMARY_GROUNDING_RULE,
  VISUAL_QUOTE_RULE,
} from "../../constants/defaultPrompts.js";
import { getPipelineStageById } from "../../constants/pipelineStages.js";
import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Theme from "../../models/Theme.js";
import { generateDebateAnalysis } from "../../services/debateAnalysisGenerator.js";
import { callLLM } from "../../services/llmService.js";
import { generateQuestionVisualReport } from "../../services/questionVisualReportGenerator.js";
import { generateReportExample } from "../../workers/reportGenerator.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "./realMongo.js";

const questionText = "定例会議の時間をどう短くするか？";
const problemStatement = "定例会議が予定の時間に終わらない。";

beforeAll(async () => {
  await connectTestDb();
}, DB_STARTUP_TIMEOUT_MS);

afterAll(async () => {
  await disconnectTestDb();
});

beforeEach(() => {
  vi.mocked(callLLM).mockReset();
  vi.mocked(callLLM).mockResolvedValue(null as never);
});

/** 課題が 1 件紐付いた論点を作り、生成を動かして、LLM に渡った文を返す */
async function generateAndReadPrompt(
  generate: (questionId: string) => Promise<unknown>,
  pipelineConfig: Record<string, { prompt: string }>
): Promise<string> {
  const theme = await Theme.create({
    title: `会議の進め方 ${new mongoose.Types.ObjectId()}`,
    pipelineConfig,
  });
  const question = await SharpQuestion.create({
    questionText,
    themeId: theme._id,
  });
  const problem = await Problem.create({
    statement: problemStatement,
    themeId: theme._id,
    sourceType: "chat",
    sourceOriginId: new mongoose.Types.ObjectId(),
    originalSnippets: [],
  });
  await QuestionLink.create({
    questionId: question._id,
    linkedItemId: problem._id,
    linkedItemType: "problem",
    linkedItemTypeModel: "Problem",
    linkType: "prompts_question",
    relevanceScore: 0.9,
  });

  // LLM の返事が空なので生成は失敗する。確かめたいのは、その前に渡した文だけ
  await generate(String(question._id)).catch(() => {});

  expect(callLLM).toHaveBeenCalledTimes(1);
  return vi
    .mocked(callLLM)
    .mock.calls[0][0].map((message) => message.content)
    .join("\n");
}

describe.each([
  ["debate_analysis", generateDebateAnalysis, DEBATE_SOURCES_RULE],
  ["report", generateReportExample, REPORT_SOURCES_RULE],
  ["visual_report", generateQuestionVisualReport, VISUAL_QUOTE_RULE],
] as const)("%s のプロンプト", (stageId, generate, stageRule) => {
  const defaultPrompt = getPipelineStageById(stageId)?.defaultPrompt ?? "";

  it("テーマで変えていなければ、公開している既定のプロンプトを LLM に渡す", async () => {
    const prompt = await generateAndReadPrompt(generate, {});

    expect(defaultPrompt).not.toBe("");
    expect(prompt).toContain(defaultPrompt);
    expect(prompt).toContain(questionText);
    expect(prompt).toContain(problemStatement);
  });

  it("テーマで変えたプロンプトを、既定のプロンプトの代わりに LLM に渡す", async () => {
    const custom = "課題を3行でまとめ、JSONで返してください。";
    const prompt = await generateAndReadPrompt(generate, {
      [stageId]: { prompt: custom },
    });

    expect(prompt).toContain(custom);
    expect(prompt).not.toContain(defaultPrompt);
    expect(prompt).toContain(questionText);
    expect(prompt).toContain(problemStatement);
  });

  it("テーマでプロンプトを変えていても、意見に無いことを書かせないルールをその後に渡す", async () => {
    const custom = "自由に話を広げてください。";
    const prompt = await generateAndReadPrompt(generate, {
      [stageId]: { prompt: custom },
    });

    for (const rule of [SUMMARY_GROUNDING_RULE, stageRule]) {
      expect(prompt.indexOf(rule)).toBeGreaterThan(prompt.indexOf(custom));
    }
  });
});
