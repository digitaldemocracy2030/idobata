/**
 * 課題・解決策の抽出と重要論点の生成で、LLM に渡す指示のテスト
 *
 * 目的: 参加者が読みやすい文を作らせるための、次の指示を検証する。
 *       - チャットからの抽出: 1件の文を 120 字以内にし、発言者を「ユーザー」と書かない
 *       - 重要論点の生成: 「詳しく書く」指示をやめ、文字数の指定（50〜100 文字）とそろえる。
 *         理想像を極端な状態にしない
 *       - 重要論点の生成（LLM 方式）: 「〜は望ましいだろうか？」型を作らせず、すべて「どうすれば〜できるだろうか？」の形にする
 *         （重要論点は賛否を集める道具ではなく、参加者に考えを広げてもらう入口であるため）
 *         個数は多くて6個とし、話題が少ないときに数をそろえさせない
 *       - インポートからの抽出: 既定の指針の例に、投稿に書かれていない場や経緯を示さない（issue #224）
 * 前提: 観測するのは、モックした LLM（callLLM）が受け取るメッセージの内容である。
 *       DB・リンキング・Socket はモックしている。
 */

import mongoose from "mongoose";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../models/ChatThread.js", () => ({
  default: { findById: vi.fn(), updateOne: vi.fn() },
}));
vi.mock("../models/ImportedItem.js", () => ({
  default: { findById: vi.fn(), updateOne: vi.fn() },
}));
// 重要論点の生成方法を選んでいないテーマ（既定の LLM 方式で生成する。issue #296）
vi.mock("../models/Theme.js", () => ({
  default: {
    findById: vi.fn(() => ({
      select: () => ({ lean: () => Promise.resolve({}) }),
    })),
  },
}));
vi.mock("../models/Problem.js", () => ({
  default: { find: vi.fn(), findById: vi.fn(), findOneAndUpdate: vi.fn() },
}));
vi.mock("../models/Solution.js", () => ({
  default: { find: vi.fn(), findById: vi.fn(), findOneAndUpdate: vi.fn() },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: { findOneAndUpdate: vi.fn() },
}));
vi.mock("../services/llmService.js", () => ({ callLLM: vi.fn() }));
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn(),
}));
vi.mock("../services/socketService.js", () => ({
  emitNewExtraction: vi.fn(),
}));
vi.mock("../workers/linkingWorker.js", () => ({
  linkItemToQuestions: vi.fn(),
  linkQuestionToAllItems: vi.fn(),
}));

import { getPipelineStageById } from "../constants/pipelineStages.js";
import ChatThread from "../models/ChatThread.js";
import Problem from "../models/Problem.js";
import Solution from "../models/Solution.js";
import { callLLM } from "../services/llmService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import { processExtraction } from "../workers/extractionWorker.js";
import { generateSharpQuestions } from "../workers/questionGenerator.js";

/** LLM が最初の呼び出しで受け取ったメッセージの内容を1つの文字列にして返す */
const firstLlmPrompt = (): string => {
  const messages = vi.mocked(callLLM).mock.calls[0][0] as {
    content: string;
  }[];
  return messages.map((m) => m.content).join("\n");
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(resolveStageConfig).mockResolvedValue({
    model: "テスト用モデル",
    prompt: "テスト用のシステムプロンプト",
  } as never);
});

describe("チャットからの課題・解決策の抽出", () => {
  beforeEach(() => {
    vi.mocked(ChatThread.findById).mockResolvedValue({
      _id: new mongoose.Types.ObjectId(),
      themeId: new mongoose.Types.ObjectId(),
      messages: [
        { role: "user", content: "倉庫の棚が高くて、上の段の箱が取りにくい" },
      ],
      extractedProblemIds: [],
      extractedSolutionIds: [],
    } as never);
    vi.mocked(Problem.find).mockResolvedValue([] as never);
    vi.mocked(Solution.find).mockResolvedValue([] as never);
    vi.mocked(callLLM).mockResolvedValue({ additions: [], updates: [] });
    // 抽出の指針は設定から LLM に渡るため、既定の指針（既定値）を設定として返す
    vi.mocked(resolveStageConfig).mockResolvedValue({
      model: "テスト用モデル",
      prompt: getPipelineStageById("extraction_chat")?.defaultPrompt ?? "",
    });
  });

  const runChatExtraction = () =>
    processExtraction({
      data: {
        sourceType: "chat",
        sourceOriginId: new mongoose.Types.ObjectId().toString(),
      },
    } as never);

  test("1件の文を 120 字以内にするよう指示すること", async () => {
    await runChatExtraction();

    expect(firstLlmPrompt()).toContain("120字以内");
  });

  test("指示と例のどこにも、発言者を「ユーザーは」「ユーザーが」と書いた文がないこと", async () => {
    // 理由: LLM は例の書き方に倣うため、例に「ユーザーが」があると課題文にも残る
    await runChatExtraction();

    const prompt = firstLlmPrompt();
    expect(prompt).not.toContain("ユーザーは");
    expect(prompt).not.toContain("ユーザーが");
  });
});

describe("重要論点の生成", () => {
  beforeEach(() => {
    vi.mocked(Problem.find).mockReturnValue({
      lean: vi
        .fn()
        .mockResolvedValue([
          { statement: "倉庫で上の段の箱を取るときに無理な姿勢になる。" },
        ]),
    } as never);
    // 生成結果は空にして、保存の処理まで進めない（論点を1件も作れないため、生成は失敗として例外になる。issue #293）
    vi.mocked(callLLM).mockResolvedValue({ questions: [] });
  });

  test("生成の依頼文で「詳しく書く」よう求めず、50〜100 文字に収めるよう求めること", async () => {
    await expect(
      generateSharpQuestions(new mongoose.Types.ObjectId().toString())
    ).rejects.toThrow();

    const prompt = firstLlmPrompt();
    expect(prompt).not.toContain("high detail");
    expect(prompt).toContain("50-100");
  });

  test("既定のプロンプトで、現状と理想像を「詳細に」書かせず、極端な理想像を立てないよう指示すること", () => {
    const defaultPrompt =
      getPipelineStageById("question_generation")?.defaultPrompt ?? "";

    expect(defaultPrompt).not.toContain("詳細に記述");
    expect(defaultPrompt).toContain("極端");
  });

  test("既定のプロンプトで、賛否を問う「〜は望ましいだろうか？」型を作らせず、「どうすれば〜できるだろうか？」の形で問わせること", () => {
    const defaultPrompt =
      getPipelineStageById("question_generation")?.defaultPrompt ?? "";

    expect(defaultPrompt).not.toContain("望ましいだろうか？」という形式");
    expect(defaultPrompt).toContain("どうすれば〜できるだろうか？");
    expect(defaultPrompt).toContain("賛否の二択にしない");
  });

  test("既定のプロンプトで、話題が少ないときに6個にそろえさせないこと", () => {
    // 理由: 個数を固定すると、似た論点や、意見に無い問題の論点で数を埋めることがあるため
    const defaultPrompt =
      getPipelineStageById("question_generation")?.defaultPrompt ?? "";

    expect(defaultPrompt).not.toContain("6個の質問を生成すること");
    expect(defaultPrompt).toContain("1〜6個");
    expect(defaultPrompt).toContain("課題に書かれていない問題");
  });
});

describe("インポートからの課題・解決策の抽出（issue #224）", () => {
  test("既定の指針で、書ける内容がなければ二文目を省いてよいとし、例に投稿に無い場や「〜から抽出された」の型を示さないこと", () => {
    // 前提: 例の語句や型は小さなモデルに写されやすく、短い投稿で投稿の場や経緯を作る原因になる
    const defaultPrompt =
      getPipelineStageById("extraction_import")?.defaultPrompt ?? "";

    expect(defaultPrompt).toContain("一文でよい");
    expect(defaultPrompt).not.toContain("フォーラム");
    expect(defaultPrompt).not.toContain("から抽出された");
  });
});
