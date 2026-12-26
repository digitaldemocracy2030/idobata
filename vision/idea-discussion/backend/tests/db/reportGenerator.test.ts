/**
 * 意見まとめの生成のテスト
 *
 * 目的: 次のことを、本物の MongoDB で確かめる。
 *       - 課題と解決策に番号を付けて LLM に渡し、もとの意見の番号が無い項目を保存しないこと
 *       - 番号のある項目が 1 つも無ければ、保存しないこと
 *       - 意見が 1 件も紐付いていなければ、LLM を呼ばないこと
 * 前提: LLM だけを差し替える。LLM が指示に従うかどうかは、このテストでは確かめない。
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

import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import ReportExample from "../../models/ReportExample.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Solution from "../../models/Solution.js";
import { callLLM } from "../../services/llmService.js";
import { generateReportExample } from "../../workers/reportGenerator.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "./realMongo.js";

const introduction = "会議の長さについて意見が集まりました。";

beforeAll(async () => {
  await connectTestDb();
}, DB_STARTUP_TIMEOUT_MS);

afterAll(async () => {
  await disconnectTestDb();
});

beforeEach(() => {
  vi.mocked(callLLM).mockReset();
});

const createQuestion = () =>
  SharpQuestion.create({
    questionText: `定例会議の時間をどう短くするか？ ${new mongoose.Types.ObjectId()}`,
    themeId: new mongoose.Types.ObjectId(),
  });

/** 課題と解決策が 1 件ずつ紐付いた論点を作る */
async function createQuestionWithOpinions(): Promise<string> {
  const question = await createQuestion();
  const base = {
    themeId: question.themeId,
    sourceType: "chat",
    sourceOriginId: new mongoose.Types.ObjectId(),
    originalSnippets: [],
  };
  const problem = await Problem.create({
    ...base,
    statement: "会議が長い。",
  });
  const solution = await Solution.create({
    ...base,
    statement: "30分で区切る。",
  });
  const link = { questionId: question._id, relevanceScore: 0.9 };
  await QuestionLink.create([
    {
      ...link,
      linkedItemId: problem._id,
      linkedItemType: "problem",
      linkedItemTypeModel: "Problem",
      linkType: "prompts_question",
    },
    {
      ...link,
      linkedItemId: solution._id,
      linkedItemType: "solution",
      linkedItemTypeModel: "Solution",
      linkType: "answers_question",
    },
  ]);
  return String(question._id);
}

describe("意見まとめの生成", () => {
  it("番号を付けた意見を渡し、もとの意見の番号が無い項目を保存しない", async () => {
    const questionId = await createQuestionWithOpinions();
    vi.mocked(callLLM).mockResolvedValue({
      introduction,
      issues: [
        { sources: ["P1", "S1"], title: "会議の長さ", description: "長い。" },
        { sources: [], title: "番号なし", description: "作文" },
        { sources: ["P2"], title: "実在しない番号", description: "作文" },
        { title: "sources なし", description: "作文" },
      ],
    });

    await generateReportExample(questionId);

    const prompt = vi
      .mocked(callLLM)
      .mock.calls[0][0].map((message) => message.content)
      .join("\n");
    expect(prompt).toContain("[P1] 会議が長い。");
    expect(prompt).toContain("[S1] 30分で区切る。");
    const saved = await ReportExample.findOne({ questionId }).lean();
    expect(saved?.introduction).toBe(introduction);
    expect(saved?.issues).toMatchObject([
      { title: "会議の長さ", description: "長い。" },
    ]);
    expect(saved?.issues).toHaveLength(1);
  });

  it("番号のある項目が 1 つも無ければ、保存しない", async () => {
    const questionId = await createQuestionWithOpinions();
    vi.mocked(callLLM).mockResolvedValue({
      introduction,
      issues: [{ title: "番号なし", description: "作文" }],
    });

    await generateReportExample(questionId);

    expect(await ReportExample.countDocuments({ questionId })).toBe(0);
  });

  it("意見が 1 件も紐付いていなければ、LLM を呼ばない", async () => {
    const question = await createQuestion();

    await generateReportExample(String(question._id));

    expect(callLLM).not.toHaveBeenCalled();
  });
});
