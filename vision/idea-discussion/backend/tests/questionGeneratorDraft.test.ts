/**
 * 重要論点の生成で、新しい論点を下書きとして保存することのテスト（issue #272）
 *
 * 目的: 生成した論点が、管理者が公開するまで参加者に見えないことを検証する。
 *       - 新しく作る論点は status: draft で保存する
 *       - 同じ文の論点がすでにある場合は、その論点の状態を変えない（公開中の論点を下書きに戻さない）
 *       また、作り直し（issue #293）のために、次のことを検証する。
 *       - 保存した論点（同じ文ですでにあった論点を含む）の ID を返す
 *       - 論点を1件も保存できなかったとき・保存が一部でも失敗したときは、例外を投げて失敗を伝える
 *         （古い下書きを消させないため）
 * 前提: テーマ・LLM・パイプライン設定・リンキングはモックする。テーマは生成方法を選んでいない（既定の LLM 方式）。
 *       重要論点の保存（findOneAndUpdate による upsert）に渡す内容を検査する。
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

// 生成方法を選んでいないテーマ（既定の LLM 方式で生成する。issue #296）
vi.mock("../models/Theme.js", () => ({
  default: {
    findById: vi.fn(() => ({
      select: () => ({
        lean: () => Promise.resolve({}),
      }),
    })),
  },
}));
vi.mock("../models/Problem.js", () => ({
  default: {
    find: vi.fn(() => ({
      lean: vi
        .fn()
        .mockResolvedValue([
          { statement: "在宅勤務の日に、上司へ相談しづらい。" },
        ]),
    })),
    // 確認待ちの課題（Issue #512）は無いものとする
    countDocuments: vi.fn().mockResolvedValue(0),
  },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    findOneAndUpdate: vi.fn().mockResolvedValue({
      _id: "650000000000000000000011",
    }),
  },
}));
vi.mock("../services/llmService.js", () => ({
  callLLM: vi.fn().mockResolvedValue({
    questions: [
      {
        question: "在宅勤務の日でも、上司に気軽に相談できるようにするには？",
        tagLine: "在宅の日の相談",
        tags: ["在宅勤務"],
      },
    ],
  }),
}));
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn().mockResolvedValue({
    model: "google/gemini-3.8-flash",
    prompt: "重要論点を生成してください。",
  }),
}));
vi.mock("../workers/linkingWorker.js", () => ({
  linkQuestionToAllItems: vi.fn(),
}));

import Problem from "../models/Problem.js";
import SharpQuestion from "../models/SharpQuestion.js";
import { callLLM } from "../services/llmService.js";
import { QuestionGenerationError } from "../services/questionGenerationErrors.js";
import { generateSharpQuestions } from "../workers/questionGenerator.js";

describe("generateSharpQuestions の論点の状態", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("新しく作る論点は下書きとして保存し、既にある同じ文の論点の状態は変えない", async () => {
    await generateSharpQuestions("650000000000000000000001");

    expect(SharpQuestion.findOneAndUpdate).toHaveBeenCalledTimes(1);
    const [, update] = vi.mocked(SharpQuestion.findOneAndUpdate).mock
      .calls[0] as unknown as [
      unknown,
      {
        $setOnInsert?: Record<string, unknown>;
        $set?: Record<string, unknown>;
      },
    ];
    // 新規作成のときだけ下書きにする（$setOnInsert）。既存の論点を更新する $set では状態を触らない
    expect(update.$setOnInsert?.status).toBe("draft");
    expect(update.$set?.status).toBeUndefined();
  });
});

describe("generateSharpQuestions の結果と失敗（issue #293）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("保存した論点の ID を返す", async () => {
    // 前提: LLM が2つの論点を返し、それぞれ別の ID で保存される
    vi.mocked(callLLM).mockResolvedValueOnce({
      questions: [
        {
          question: "在宅勤務の日でも、上司に気軽に相談できるようにするには？",
          tagLine: "在宅の日の相談",
          tags: [],
        },
        {
          question: "評価への納得感を高めるにはどうすればよいだろうか？",
          tagLine: "評価の納得感",
          tags: [],
        },
      ],
    });
    vi.mocked(SharpQuestion.findOneAndUpdate)
      .mockResolvedValueOnce({ _id: "650000000000000000000021" })
      .mockResolvedValueOnce({ _id: "650000000000000000000022" });

    const savedIds = await generateSharpQuestions("650000000000000000000001");

    expect(savedIds).toEqual([
      "650000000000000000000021",
      "650000000000000000000022",
    ]);
  });

  test("LLM が論点を1つも返さなかったときは、例外を投げる", async () => {
    vi.mocked(callLLM).mockResolvedValueOnce({ questions: [] });

    await expect(
      generateSharpQuestions("650000000000000000000001")
    ).rejects.toThrow();
  });

  test("LLM の呼び出しに失敗したときは、例外を投げる", async () => {
    vi.mocked(callLLM).mockRejectedValueOnce(
      new Error("OpenRouter の利用上限に達しました")
    );

    await expect(
      generateSharpQuestions("650000000000000000000001")
    ).rejects.toThrow();
  });

  test("課題が1件も無いときは、LLM を呼ばず、管理者に理由を伝える例外を投げる（issue #296）", async () => {
    vi.mocked(Problem.find).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValue([]),
    } as never);

    await expect(
      generateSharpQuestions("650000000000000000000001")
    ).rejects.toBeInstanceOf(QuestionGenerationError);
    expect(callLLM).not.toHaveBeenCalled();
  });

  test("論点の保存が一部でも失敗したときは、例外を投げる（作り直しで古い下書きを消させないため）", async () => {
    // 前提: LLM は2つの論点を返し、2つ目の保存だけが DB の障害で失敗する
    vi.mocked(callLLM).mockResolvedValueOnce({
      questions: [
        {
          question: "在宅勤務の日でも、上司に気軽に相談できるようにするには？",
          tagLine: "在宅の日の相談",
          tags: [],
        },
        {
          question: "評価への納得感を高めるにはどうすればよいだろうか？",
          tagLine: "評価の納得感",
          tags: [],
        },
      ],
    });
    vi.mocked(SharpQuestion.findOneAndUpdate)
      .mockResolvedValueOnce({ _id: "650000000000000000000021" })
      .mockRejectedValueOnce(new Error("DB への接続が切れました"));

    await expect(
      generateSharpQuestions("650000000000000000000001")
    ).rejects.toThrow();
  });

  test("論点の保存にすべて失敗したときは、例外を投げる", async () => {
    vi.mocked(SharpQuestion.findOneAndUpdate).mockRejectedValueOnce(
      new Error("DB への接続が切れました")
    );

    await expect(
      generateSharpQuestions("650000000000000000000001")
    ).rejects.toThrow();
  });
});
