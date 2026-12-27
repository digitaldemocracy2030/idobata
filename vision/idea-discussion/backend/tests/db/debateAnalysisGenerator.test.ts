/**
 * 論点まとめ（議論分析）の生成のテスト（issue #221）
 *
 * 目的: 次のことを、本物の MongoDB で確かめる。
 *       - 対立軸に書いた内容を対立点に繰り返さず、無ければ空の配列にする指示が LLM に渡り、
 *         透明性の表示と管理画面に出るプロンプト（pipelineStages.ts）の指示とも同じであること
 *       - 対立点が空の配列のまとめを、保存して読み出せること
 *       - もとの意見の番号が足りない項目を保存しないこと。番号がまったく無い返事では、前の版を残すこと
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

import { getPipelineStageById } from "../../constants/pipelineStages.js";
import DebateAnalysis from "../../models/DebateAnalysis.js";
import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Solution from "../../models/Solution.js";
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

/** LLM の返事。もとの意見の番号が付いている */
const llmAxes = [
  {
    title: "会議の長さ",
    options: [
      { sources: ["P1"], ...axes[0].options[0] },
      { sources: ["P2"], ...axes[0].options[1] },
    ],
  },
];

let questionId: string;

/** 論点に、課題を紐付ける */
async function linkProblems(
  targetId: mongoose.Types.ObjectId,
  statements: string[]
) {
  for (const statement of statements) {
    const problem = await Problem.create({
      statement,
      themeId: new mongoose.Types.ObjectId(),
      sourceType: "chat",
      sourceOriginId: new mongoose.Types.ObjectId(),
      originalSnippets: [],
    });
    await QuestionLink.create({
      questionId: targetId,
      linkedItemId: problem._id,
      linkedItemType: "problem",
      linkedItemTypeModel: "Problem",
      linkType: "prompts_question",
      relevanceScore: 0.9,
    });
  }
}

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
  await linkProblems(question._id, [
    "会議が長くて集中が続かない。",
    "時間を区切ると、結論が出ないまま終わる。",
  ]);
  vi.mocked(callLLM).mockReset();
  vi.mocked(callLLM).mockResolvedValue({
    axes: llmAxes,
    agreementPoints: [
      { sources: ["P1", "P2"], text: "議題を前日までに共有する" },
    ],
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

  it("もとの意見の番号が足りない対立軸・合意点・対立点を保存しない", async () => {
    const [short, long] = axes[0].options;
    vi.mocked(callLLM).mockResolvedValue({
      axes: [
        ...llmAxes,
        // 片方の立場に、もとの意見が無い
        {
          title: "作られた対立",
          options: [
            { sources: ["P1"], ...short },
            { sources: [], ...long },
          ],
        },
        // 渡していない番号
        {
          title: "実在しない番号",
          options: [
            { sources: ["P1"], ...short },
            { sources: ["P9"], ...long },
          ],
        },
        // 1 件の意見だけから、両方の立場を作っている
        {
          title: "1 件だけの対立",
          options: [
            { sources: ["P1"], ...short },
            { sources: ["P1"], ...long },
          ],
        },
      ],
      agreementPoints: [
        { sources: ["P1", "P2"], text: "2 件が述べた" },
        { sources: ["P1", "P1"], text: "1 件だけが述べた" },
        { sources: ["P1", "S1"], text: "1 件と実在しない番号" },
        "番号が無い",
      ],
      disagreementPoints: [{ text: "番号が無い" }],
    } as never);

    await generateDebateAnalysis(questionId);

    const saved = (await getDebateAnalysis(questionId))?.toObject();
    expect(saved?.axes.map((axis) => axis.title)).toEqual(["会議の長さ"]);
    expect(saved?.agreementPoints).toEqual(["2 件が述べた"]);
    expect(saved?.disagreementPoints).toEqual([]);
  });

  it("1 件の課題と、それに応えた解決策だけの合意点は保存しない。対立点なら保存する", async () => {
    const solution = await Solution.create({
      statement: "会議を30分で区切る。",
      themeId: new mongoose.Types.ObjectId(),
      sourceType: "chat",
      sourceOriginId: new mongoose.Types.ObjectId(),
      originalSnippets: [],
    });
    await QuestionLink.create({
      questionId: new mongoose.Types.ObjectId(questionId),
      linkedItemId: solution._id,
      linkedItemType: "solution",
      linkedItemTypeModel: "Solution",
      linkType: "answers_question",
      relevanceScore: 0.9,
    });
    vi.mocked(callLLM).mockResolvedValue({
      axes: [],
      agreementPoints: [
        { sources: ["P1", "S1"], text: "課題と、その解決策" },
        { sources: ["P1", "P2", "S1"], text: "課題が 2 件" },
      ],
      disagreementPoints: [{ sources: ["P2", "S1"], text: "食い違い" }],
    } as never);

    await generateDebateAnalysis(questionId);

    const saved = await getDebateAnalysis(questionId);
    expect(saved?.agreementPoints).toEqual(["課題が 2 件"]);
    expect(saved?.disagreementPoints).toEqual(["食い違い"]);
  });

  it("「[p1]」や「P1, P2」のように書かれた番号も読む", async () => {
    vi.mocked(callLLM).mockResolvedValue({
      axes: [],
      agreementPoints: [
        { sources: ["[p1]", "[P2]"], text: "括弧つき" },
        { sources: "P1, P2", text: "1 つの文字列" },
      ],
      disagreementPoints: [],
    } as never);

    await generateDebateAnalysis(questionId);

    expect((await getDebateAnalysis(questionId))?.agreementPoints).toEqual([
      "括弧つき",
      "1 つの文字列",
    ]);
  });

  it("改行やタブで区切った番号も、すべて読む", async () => {
    vi.mocked(callLLM).mockResolvedValue({
      axes: [],
      agreementPoints: [
        { sources: "P1\nP2", text: "改行" },
        { sources: "P1\tP2", text: "タブ" },
        { sources: ["P1\r\nP2"], text: "配列の中の改行" },
      ],
      disagreementPoints: [],
    } as never);

    await generateDebateAnalysis(questionId);

    expect((await getDebateAnalysis(questionId))?.agreementPoints).toEqual([
      "改行",
      "タブ",
      "配列の中の改行",
    ]);
  });

  it("対立も合意も無いという返事は、空のまとめとして保存する", async () => {
    vi.mocked(callLLM).mockResolvedValue({
      axes: [],
      agreementPoints: [],
      disagreementPoints: [],
    });

    await generateDebateAnalysis(questionId);

    expect((await getDebateAnalysis(questionId))?.toObject()).toMatchObject({
      axes: [],
      agreementPoints: [],
      disagreementPoints: [],
    });
  });

  it("番号がまったく付いていない返事では失敗し、前の版を残す", async () => {
    await generateDebateAnalysis(questionId);
    vi.mocked(callLLM).mockResolvedValue({
      axes,
      agreementPoints: ["議題を前日までに共有する"],
      disagreementPoints: [],
    } as never);

    await expect(generateDebateAnalysis(questionId)).rejects.toThrow(
      "valid source"
    );

    expect((await getDebateAnalysis(questionId))?.version).toBe(1);
  });

  it.each([
    ["選択肢が空", { title: "会議の長さ", options: [] }],
    ["選択肢の欄が無い", { title: "会議の長さ" }],
  ])("%s の対立軸だけが返ったら失敗し、前の版を残す", async (_name, axis) => {
    await generateDebateAnalysis(questionId);
    vi.mocked(callLLM).mockResolvedValue({
      axes: [axis],
      agreementPoints: [],
      disagreementPoints: [],
    } as never);

    await expect(generateDebateAnalysis(questionId)).rejects.toThrow(
      "valid source"
    );

    expect((await getDebateAnalysis(questionId))?.version).toBe(1);
  });

  it("選択肢の無い対立軸が混ざっていても、もとの意見がある項目は保存する", async () => {
    vi.mocked(callLLM).mockResolvedValue({
      axes: [{ title: "選択肢が無い", options: [] }],
      agreementPoints: [{ sources: ["P1", "P2"], text: "2 件が述べた" }],
      disagreementPoints: [],
    } as never);

    await generateDebateAnalysis(questionId);

    const saved = await getDebateAnalysis(questionId);
    expect(saved?.axes).toHaveLength(0);
    expect(saved?.agreementPoints).toEqual(["2 件が述べた"]);
  });

  it("意見が 1 件も紐付いていなければ、LLM を呼ばず、まとめを作らない", async () => {
    const empty = await SharpQuestion.create({
      questionText: "意見の無い論点",
      themeId: new mongoose.Types.ObjectId(),
    });

    await generateDebateAnalysis(String(empty._id));

    expect(callLLM).not.toHaveBeenCalled();
    expect(await DebateAnalysis.countDocuments({ questionId: empty._id })).toBe(
      0
    );
  });
});
