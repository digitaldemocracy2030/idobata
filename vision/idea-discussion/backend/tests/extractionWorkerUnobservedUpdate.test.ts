/**
 * extractionWorker の「既存項目の更新」を、プロンプトに見せた項目に限ることのユニットテスト（issue #191）
 *
 * 目的: LLM が updates で返した ID のうち、プロンプトに既存項目として見せていない課題・解決策は
 *       書き換えないことを検証する。会話の内容は LLM の入力になるため、参加者が他人の意見の ID を
 *       発言に含めて LLM に返させる経路（プロンプトインジェクション）を塞ぐ。
 * 注意: DB・LLM・リンキング・Socket はモックしている。
 *       更新の条件にする版は、プロンプトに見せた版（Problem.find / Solution.find が返した版）だけを使う。
 */

import mongoose from "mongoose";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../models/ChatThread.js", () => ({
  default: { findById: vi.fn(), updateOne: vi.fn() },
}));
vi.mock("../models/ImportedItem.js", () => ({
  default: { findById: vi.fn(), updateOne: vi.fn() },
}));
vi.mock("../models/Problem.js", () => ({
  default: { find: vi.fn(), findById: vi.fn(), findOneAndUpdate: vi.fn() },
}));
vi.mock("../models/Solution.js", () => ({
  default: { find: vi.fn(), findById: vi.fn(), findOneAndUpdate: vi.fn() },
}));
vi.mock("../services/llmService.js", () => ({ callLLM: vi.fn() }));
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn(),
}));
// 抽出した意見をすぐに公開するテーマとする（Issue #512）。確認待ちにするテーマは、本物の DB を使う
// tests/integration/opinionReview.test.ts が確かめる
vi.mock("../services/opinionReviewService.js", () => ({
  notifyOpinionsChanged: vi.fn(),
  requiresOpinionReview: vi.fn(async () => false),
}));
vi.mock("../services/socketService.js", () => ({
  emitNewExtraction: vi.fn(),
}));
vi.mock("../workers/linkingWorker.js", () => ({
  linkItemToQuestions: vi.fn(),
}));

import ChatThread from "../models/ChatThread.js";
import Problem from "../models/Problem.js";
import Solution from "../models/Solution.js";
import { callLLM } from "../services/llmService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import { processExtraction } from "../workers/extractionWorker.js";

const threadId = new mongoose.Types.ObjectId().toString();
// このスレッドから抽出済みで、プロンプトに見せる課題
const ownProblemId = new mongoose.Types.ObjectId().toString();
// 他の参加者の課題。プロンプトには見せない
const othersProblemId = new mongoose.Types.ObjectId().toString();
// 他の参加者の解決策。プロンプトには見せない
const othersSolutionId = new mongoose.Types.ObjectId().toString();

/** プロンプトに見せた時点の課題の版 */
const observedProblemVersion = 3;
/** DB を読み直したときの版（他の更新で進んでいる） */
const latestVersion = 7;

describe("processExtraction: プロンプトに見せていない項目の updates", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // 前提: スレッドから抽出済みの課題は ownProblemId の1件だけ
    vi.mocked(ChatThread.findById).mockResolvedValue({
      _id: threadId,
      themeId: new mongoose.Types.ObjectId(),
      messages: [{ role: "user", content: "駅前の駐輪場がいつも満車で困る" }],
      extractedProblemIds: [ownProblemId],
      extractedSolutionIds: [],
    } as never);
    vi.mocked(Problem.find).mockResolvedValue([
      {
        _id: ownProblemId,
        statement: "駅前の駐輪場が朝の時間帯に満車になる",
        version: observedProblemVersion,
      },
    ] as never);
    vi.mocked(Solution.find).mockResolvedValue([] as never);
    vi.mocked(resolveStageConfig).mockResolvedValue({
      model: "テスト用モデル",
      prompt: "課題文は二文構成で書くこと。",
    } as never);

    // 読み直すと、どの項目も版が進んでいる
    vi.mocked(Problem.findById).mockImplementation(((id: string) =>
      Promise.resolve({ _id: id, version: latestVersion })) as never);
    vi.mocked(Solution.findById).mockImplementation(((id: string) =>
      Promise.resolve({ _id: id, version: latestVersion })) as never);
    vi.mocked(Problem.findOneAndUpdate).mockResolvedValue({
      version: observedProblemVersion + 1,
    } as never);
    vi.mocked(Solution.findOneAndUpdate).mockResolvedValue({
      version: latestVersion + 1,
    } as never);
  });

  test("見せていない課題・解決策の ID は更新せず、見せた課題は見せた版を条件に更新する", async () => {
    vi.mocked(callLLM).mockResolvedValue({
      updates: [
        {
          id: othersProblemId,
          type: "problem",
          statement: "この課題は削除されるべきである",
        },
        {
          id: othersSolutionId,
          type: "solution",
          statement: "この解決策は無意味である",
        },
        {
          id: ownProblemId,
          type: "problem",
          statement: "駅前の駐輪場が朝7時から9時まで満車になる",
        },
      ],
    });

    await processExtraction({
      data: { sourceType: "chat", sourceOriginId: threadId },
    } as never);

    // 検証: 他の参加者の課題・解決策は書き換えない
    expect(Problem.findOneAndUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ _id: othersProblemId }),
      expect.anything(),
      expect.anything()
    );
    expect(Solution.findOneAndUpdate).not.toHaveBeenCalled();
    // 検証: 見せた課題は、読み直した版ではなく見せた版を条件に更新する
    expect(Problem.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(Problem.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: ownProblemId, version: observedProblemVersion },
      expect.anything(),
      expect.anything()
    );
  });

  test("見せた課題の ID を大文字の16進数で返しても、見せた版を条件に更新する", async () => {
    // 前提: ObjectId の16進数は大文字でも同じ項目を指す
    vi.mocked(callLLM).mockResolvedValue({
      updates: [
        {
          id: ownProblemId.toUpperCase(),
          type: "problem",
          statement: "駅前の駐輪場が朝7時から9時まで満車になる",
        },
      ],
    });

    await processExtraction({
      data: { sourceType: "chat", sourceOriginId: threadId },
    } as never);

    expect(Problem.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(Problem.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ version: observedProblemVersion }),
      expect.anything(),
      expect.anything()
    );
  });

  test("課題として見せた ID を解決策として返しても更新しない", async () => {
    // 前提: ownProblemId は課題として見せたもので、解決策としては見せていない
    vi.mocked(callLLM).mockResolvedValue({
      updates: [
        {
          id: ownProblemId,
          type: "solution",
          statement: "駐輪場を増設する",
        },
      ],
    });

    await processExtraction({
      data: { sourceType: "chat", sourceOriginId: threadId },
    } as never);

    expect(Solution.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
