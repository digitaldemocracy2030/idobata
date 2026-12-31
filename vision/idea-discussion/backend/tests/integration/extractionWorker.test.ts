/**
 * 意見の抽出の結合テスト
 *
 * 目的: 取り込んだ意見と、対話から、課題・解決策を抽出して保存する流れを、
 *       本物の MongoDB に保存された値で確かめる。
 * 内容:
 *   - 取り込んだ意見: 抽出・保存・通知・結び付けの起動・処理の状態（completed / failed）
 *   - 対話: 新しい意見の追加、すでに抽出した意見の更新（版を 1 つ進める）
 *   - LLM の応答がおかしいとき・失敗したときに、途中のデータを残さない
 * 前提: LLM・Socket.IO の通知・重要論点への結び付けだけを差し替える。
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
vi.mock("../../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn(async (_themeId: string, stageId: string) => ({
    model: `${stageId} のモデル`,
    prompt: `${stageId} の指針`,
  })),
}));
vi.mock("../../services/socketService.js", () => ({
  emitNewExtraction: vi.fn(async () => undefined),
}));
vi.mock("../../workers/linkingWorker.js", () => ({
  linkItemToQuestions: vi.fn(async () => undefined),
}));

import ChatThread from "../../models/ChatThread.js";
import ImportedItem from "../../models/ImportedItem.js";
import Problem from "../../models/Problem.js";
import Solution from "../../models/Solution.js";
import Theme from "../../models/Theme.js";
import { callLLM } from "../../services/llmService.js";
import { resolveStageConfig } from "../../services/pipelineConfigService.js";
import { emitNewExtraction } from "../../services/socketService.js";
import { processExtraction } from "../../workers/extractionWorker.js";
import { linkItemToQuestions } from "../../workers/linkingWorker.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import { clearDb } from "./helpers.js";

const themeId = new mongoose.Types.ObjectId();

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  // 抽出は、保存した時点でテーマが削除されていたら、保存した意見を消す。テーマは残っているものとする
  await Theme.create({ _id: themeId, title: "駅前の広場をどう使うか" });
  vi.clearAllMocks();
  vi.mocked(callLLM).mockReset();
});

const run = (sourceType: string, sourceOriginId: unknown) =>
  processExtraction({
    data: { sourceType, sourceOriginId: String(sourceOriginId) },
  } as never);

/** LLM に渡った指示の全文 */
const promptText = () =>
  vi
    .mocked(callLLM)
    .mock.calls[0][0].map((message) => message.content)
    .join("\n");

const ADDITIONS = [
  { type: "problem", statement: "広場に日陰が少ない。" },
  { type: "solution", statement: "木を植える。" },
];

describe("取り込んだ意見", () => {
  const importItem = (fields: object = {}) =>
    ImportedItem.create({
      sourceType: "tweet",
      content: "広場が暑い。木を植えてほしい。",
      metadata: { url: "https://example.com/1" },
      themeId,
      ...fields,
    });

  it.each(["tweet", "other_import", "アンケート"])(
    "%s から抽出した課題・解決策を保存し、処理済みにする",
    async (sourceType) => {
      const item = await importItem({ sourceType });
      vi.mocked(callLLM).mockResolvedValue({ additions: ADDITIONS });

      await run(sourceType, item._id);

      const problem = await Problem.findOne().orFail();
      const solution = await Solution.findOne().orFail();
      for (const [saved, statement] of [
        [problem, "広場に日陰が少ない。"],
        [solution, "木を植える。"],
      ] as const) {
        expect(saved.toObject()).toMatchObject({
          statement,
          sourceType,
          sourceOriginId: item._id,
          sourceMetadata: { url: "https://example.com/1" },
          themeId,
          version: 1,
        });
      }

      const processed = await ImportedItem.findById(item._id).orFail();
      expect(processed.status).toBe("completed");
      expect(processed.processedAt).toBeInstanceOf(Date);
      expect(processed.extractedProblemIds.map(String)).toEqual([
        String(problem._id),
      ]);
      expect(processed.extractedSolutionIds.map(String)).toEqual([
        String(solution._id),
      ]);

      // 取り込み用の指針とモデルで、取り込んだ文を読ませる
      expect(resolveStageConfig).toHaveBeenCalledWith(
        String(themeId),
        "extraction_import"
      );
      expect(promptText()).toContain("広場が暑い。木を植えてほしい。");
      expect(promptText()).toContain("extraction_import の指針");
      expect(vi.mocked(callLLM).mock.calls[0][2]).toBe(
        "extraction_import のモデル"
      );

      expect(vi.mocked(emitNewExtraction).mock.calls).toEqual([
        [String(themeId), String(item._id), "problem", expect.anything()],
        [String(themeId), String(item._id), "solution", expect.anything()],
      ]);
      await vi.waitFor(() =>
        expect(vi.mocked(linkItemToQuestions).mock.calls).toEqual([
          [String(problem._id), "problem"],
          [String(solution._id), "solution"],
        ])
      );
    }
  );

  it("課題・解決策が無ければ、何も保存せず処理済みにする", async () => {
    const item = await importItem();
    vi.mocked(callLLM).mockResolvedValue({ additions: [] });

    await run("tweet", item._id);

    expect(await Problem.countDocuments()).toBe(0);
    expect((await ImportedItem.findById(item._id))?.status).toBe("completed");
  });

  it.each(["processing", "completed", "failed"])(
    "%s の意見は、二重に処理しない",
    async (status) => {
      const item = await importItem({ status });

      await run("tweet", item._id);

      expect(callLLM).not.toHaveBeenCalled();
      expect((await ImportedItem.findById(item._id))?.status).toBe(status);
    }
  );

  it.each([null, "JSON でない文", {}])(
    "LLM の応答が %j なら、失敗として記録する",
    async (response) => {
      const item = await importItem();
      vi.mocked(callLLM).mockResolvedValue(response as never);

      await run("tweet", item._id);

      expect(await ImportedItem.findById(item._id)).toMatchObject({
        status: "failed",
        errorMessage: "LLM response invalid",
      });
      expect(await Problem.countDocuments()).toBe(0);
    }
  );

  it("LLM の呼び出しに失敗したら、その意見だけを、理由とともに失敗として記録する", async () => {
    // 同時に処理しているほかの意見がある
    const other = await importItem({ status: "processing" });
    const item = await importItem();
    vi.mocked(callLLM).mockRejectedValue(new Error("接続できません"));

    await run("tweet", item._id);

    expect(await ImportedItem.findById(item._id)).toMatchObject({
      status: "failed",
      errorMessage: "接続できません",
    });
    expect((await ImportedItem.findById(other._id))?.status).toBe("processing");
  });

  it("意見が見つからなければ、LLM を呼ばない", async () => {
    await run("tweet", new mongoose.Types.ObjectId());

    expect(callLLM).not.toHaveBeenCalled();
  });
});

describe("対話", () => {
  /** すでに課題と解決策を 1 件ずつ抽出した対話 */
  const createThread = async (userId = "uuid-佐藤さん") => {
    const source = { sourceType: "chat", themeId };
    const sourceOriginId = new mongoose.Types.ObjectId();
    const problem = await Problem.create({
      ...source,
      sourceOriginId,
      statement: "広場が暑い。",
      version: 3,
    });
    const solution = await Solution.create({
      ...source,
      sourceOriginId,
      statement: "屋根を付ける。",
      version: 5,
    });
    const thread = await ChatThread.create({
      _id: sourceOriginId,
      userId,
      themeId,
      messages: [
        { role: "user", content: "木陰がほしいです" },
        { role: "assistant", content: "どんな時に困りますか？" },
      ],
      extractedProblemIds: [problem._id],
      extractedSolutionIds: [solution._id],
    });
    return { thread, problem, solution };
  };

  it("新しい意見を保存し、対話に結び付け、本人とテーマに知らせる", async () => {
    const { thread, problem, solution } = await createThread();
    vi.mocked(callLLM).mockResolvedValue({ additions: ADDITIONS });

    await run("chat", thread._id);

    const added = await Problem.findOne({
      statement: "広場に日陰が少ない。",
    }).orFail();
    const addedSolution = await Solution.findOne({
      statement: "木を植える。",
    }).orFail();
    expect(added.toObject()).toMatchObject({
      sourceOriginId: thread._id,
      sourceType: "chat",
      themeId,
      version: 1,
    });
    const saved = await ChatThread.findById(thread._id).orFail();
    expect(saved.extractedProblemIds.map(String)).toEqual([
      String(problem._id),
      String(added._id),
    ]);
    expect(saved.extractedSolutionIds.map(String)).toEqual([
      String(solution._id),
      String(addedSolution._id),
    ]);
    expect(
      vi.mocked(emitNewExtraction).mock.calls.map((call) => call.slice(0, 3))
    ).toEqual([
      [String(themeId), String(thread._id), "problem"],
      [String(themeId), String(thread._id), "solution"],
    ]);

    // 対話の全文と、すでに抽出した意見を、対話用の指針とともに読ませる
    expect(resolveStageConfig).toHaveBeenCalledWith(
      String(themeId),
      "extraction_chat"
    );
    for (const text of [
      "木陰がほしいです",
      "どんな時に困りますか？",
      "広場が暑い。",
      "屋根を付ける。",
      String(problem._id),
      "extraction_chat の指針",
    ]) {
      expect(promptText()).toContain(text);
    }
  });

  it("ほかの対話の意見は AI に渡さず、ほかの対話の記録も変えない", async () => {
    const { thread } = await createThread();
    const { thread: otherThread, problem: otherProblem } =
      await createThread("uuid-鈴木さん");
    await Problem.updateOne(
      { _id: otherProblem._id },
      { $set: { statement: "ほかの参加者の課題" } }
    );
    const before = await ChatThread.findById(otherThread._id).lean();
    // 課題だけが抽出された場合も、対話に結び付ける
    vi.mocked(callLLM).mockResolvedValue({ additions: [ADDITIONS[0]] });

    await run("chat", thread._id);

    expect(promptText()).not.toContain("ほかの参加者の課題");
    expect(await ChatThread.findById(otherThread._id).lean()).toEqual(before);
    const saved = await ChatThread.findById(thread._id).orFail();
    expect(saved.extractedProblemIds).toHaveLength(2);
    expect(saved.extractedSolutionIds).toHaveLength(1);
  });

  it("すでに抽出した意見の文を更新し、版を 1 つ進め、論点に結び付け直す", async () => {
    const { thread, problem, solution } = await createThread();
    vi.mocked(callLLM).mockResolvedValue({
      updates: [
        { id: String(problem._id), type: "problem", statement: "昼に暑い。" },
        { id: String(solution._id), type: "solution", statement: "幕を張る。" },
      ],
    });

    await run("chat", thread._id);

    expect(await Problem.findById(problem._id)).toMatchObject({
      statement: "昼に暑い。",
      version: 4,
    });
    expect(await Solution.findById(solution._id)).toMatchObject({
      statement: "幕を張る。",
      version: 6,
    });
    expect(await Problem.countDocuments()).toBe(1);
    await vi.waitFor(() =>
      expect(vi.mocked(linkItemToQuestions).mock.calls).toEqual([
        [String(problem._id), "problem"],
        [String(solution._id), "solution"],
      ])
    );
  });

  it("LLM を待つ間に別の抽出が更新した意見は、上書きしない", async () => {
    const { thread, problem } = await createThread();
    vi.mocked(callLLM).mockImplementation(async () => {
      await Problem.updateOne(
        { _id: problem._id },
        { $set: { statement: "先に更新された文" }, $inc: { version: 1 } }
      );
      return {
        updates: [
          { id: String(problem._id), type: "problem", statement: "古い文" },
        ],
      };
    });

    await run("chat", thread._id);

    expect(await Problem.findById(problem._id)).toMatchObject({
      statement: "先に更新された文",
      version: 4,
    });
  });

  it.each([null, "JSON でない文", {}])(
    "LLM の応答が %j なら、対話も意見も変えない",
    async (response) => {
      const { thread } = await createThread();
      vi.mocked(callLLM).mockResolvedValue(response as never);

      await run("chat", thread._id);

      expect(await Problem.countDocuments()).toBe(1);
      expect(
        (await ChatThread.findById(thread._id))?.extractedProblemIds
      ).toHaveLength(1);
      expect(emitNewExtraction).not.toHaveBeenCalled();
    }
  );
});
