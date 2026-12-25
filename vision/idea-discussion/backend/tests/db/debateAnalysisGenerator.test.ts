/**
 * 論点まとめ（議論分析）の生成のテスト（issue #221）
 *
 * 目的: 次のことを、本物の MongoDB で確かめる。
 *       - 対立軸に書いた内容を対立点に繰り返さず、無ければ空の配列にする指示が LLM に渡り、
 *         透明性の表示と管理画面に出るプロンプト（pipelineStages.ts）の指示とも同じであること
 *       - 対立点が空の配列のまとめを、保存して読み出せること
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

import { getPipelineStageById } from "../../constants/pipelineStages.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import {
  generateDebateAnalysis,
  getDebateAnalysis,
} from "../../services/debateAnalysisGenerator.js";
import { callLLM } from "../../services/llmService.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "./realMongo.js";

const axes = [
  {
    title: "会議の長さ",
    options: [
      { label: "30分に区切る", description: "集中して話せる" },
      { label: "時間を決めない", description: "結論が出るまで話せる" },
    ],
  },
];

let questionId: string;

beforeAll(async () => {
  await connectTestDb();
}, DB_STARTUP_TIMEOUT_MS);

afterAll(async () => {
  await disconnectTestDb();
});

beforeEach(async () => {
  await SharpQuestion.deleteMany({});
  const question = await SharpQuestion.create({
    questionText: "定例会議の時間をどう短くするか？",
    themeId: new mongoose.Types.ObjectId(),
  });
  questionId = String(question._id);
  vi.mocked(callLLM).mockReset();
  vi.mocked(callLLM).mockResolvedValue({
    axes,
    agreementPoints: ["議題を前日までに共有する"],
    disagreementPoints: [],
  });
});

/** プロンプトのうち、対立点に何を書くかを指示する行を返す */
const disagreementRule = (prompt: string | undefined): string | undefined =>
  prompt?.split("\n").find((line) => line.trim().startsWith("- 対立点:"));

describe("論点まとめの生成", () => {
  it("対立軸に書いた内容を対立点に繰り返さず、無ければ空にする指示を LLM に渡す", async () => {
    await generateDebateAnalysis(questionId);

    const rule = disagreementRule(
      vi.mocked(callLLM).mock.calls[0][0][0].content as string
    );
    expect(rule).toContain("対立軸に入らなかった");
    expect(rule).toContain("繰り返さない");
    expect(rule).toContain("空の配列");
    expect(rule).toBe(
      disagreementRule(getPipelineStageById("debate_analysis")?.defaultPrompt)
    );
  });

  it("対立点が空の配列でも、保存して読み出せる", async () => {
    await generateDebateAnalysis(questionId);

    const saved = (await getDebateAnalysis(questionId))?.toObject();
    expect(saved?.disagreementPoints).toEqual([]);
    expect(saved?.agreementPoints).toEqual(["議題を前日までに共有する"]);
    expect(saved?.axes).toMatchObject(axes);
  });
});
