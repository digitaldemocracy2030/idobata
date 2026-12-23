/**
 * 埋め込み生成の結合テスト（Issue #556）
 *
 * 目的: テーマの埋め込み生成の API が、作った埋め込みの記録を MongoDB に保存できることを、
 *       本物の Express（app.ts）と MongoDB で確かめる。
 *       モデルを mock にした単体テスト（tests/embeddingController.test.ts）では、mongoose が
 *       更新の書き方を拒否する不具合（更新パイプラインに updatePipeline の指定が無い）を捕まえられない。
 * 内容:
 *   - 生成すると 200 を返し、テーマ・課題・解決策に、作った埋め込みを記録する
 *   - 同じモデルで作り直すと記録を置き換え、別のモデルで作ると記録を足す
 * 注意: python-service の呼び出し（generateEmbeddings）だけを差し替える。
 */
import type { Express } from "express";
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

vi.mock(
  "../../services/embedding/embeddingService.js",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("../../services/embedding/embeddingService.js")
      >();
    return { ...original, generateEmbeddings: vi.fn() };
  }
);

import Problem from "../../models/Problem.js";
import Solution from "../../models/Solution.js";
import Theme from "../../models/Theme.js";
import { generateEmbeddings } from "../../services/embedding/embeddingService.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  api,
  clearDb,
  createTheme,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(clearDb);

/** 接続先を設定していないとき（OpenRouter）の既定のモデルと、テーマで選べる別のモデル */
const DEFAULT_MODEL = "openai/text-embedding-3-small";
const ANOTHER_MODEL = "openai/text-embedding-3-large";

/** python-service が、コレクションの件数を collectionCount として成功を返すようにする */
const mockPythonServiceSuccess = (collectionCount: number): void => {
  vi.mocked(generateEmbeddings).mockResolvedValue({
    status: "success",
    generatedCount: collectionCount,
    collectionCount,
    errors: [],
  });
};

describe("テーマの埋め込み生成", () => {
  let auth: string;
  let themeId: string;

  /** 管理画面の「埋め込み生成」と同じリクエストを送る */
  const requestGeneration = async () =>
    (await api(app))
      .post(`/api/themes/${themeId}/embeddings/generate`)
      .set("Authorization", auth)
      .send({});

  /** テーマに記録された、作った埋め込みの一覧を DB から読む */
  const readCollections = async () =>
    (await Theme.findById(themeId).lean())?.availableEmbeddingCollections;

  beforeEach(async () => {
    // 前提: テーマに、チャットから抽出した課題と解決策が 1 件ずつある
    vi.mocked(generateEmbeddings).mockReset();
    auth = await loginAsFirstAdmin(app);
    themeId = await createTheme(app, auth);
    const source = {
      themeId,
      sourceOriginId: new mongoose.Types.ObjectId(),
      sourceType: "chat",
    };
    await Problem.create({ ...source, statement: "広場に日陰が無い" });
    await Solution.create({ ...source, statement: "広場に木を植える" });
  });

  it("生成すると 200 を返し、テーマ・課題・解決策に記録する", async () => {
    mockPythonServiceSuccess(2);

    const res = await requestGeneration();

    expect(res.body).toEqual({ status: "success", processedCount: 2 });
    expect(res.status).toBe(200);
    const collectionName = `${themeId}_openai_text-embedding-3-small`;
    expect(await readCollections()).toEqual([
      {
        model: DEFAULT_MODEL,
        collectionName,
        generatedAt: expect.any(Date),
        itemCount: 2,
      },
    ]);
    const problem = await Problem.findOne({ themeId }).lean();
    const solution = await Solution.findOne({ themeId }).lean();
    expect(problem?.embeddingGeneratedCollections).toEqual([collectionName]);
    expect(solution?.embeddingGeneratedCollections).toEqual([collectionName]);
  });

  it("同じモデルで作り直すと、記録を増やさずに置き換える", async () => {
    mockPythonServiceSuccess(2);
    expect((await requestGeneration()).status).toBe(200);

    // 2 回目は、コレクションの件数が 3 件に増えている
    mockPythonServiceSuccess(3);
    expect((await requestGeneration()).status).toBe(200);

    expect(await readCollections()).toEqual([
      expect.objectContaining({ model: DEFAULT_MODEL, itemCount: 3 }),
    ]);
  });

  it("別のモデルで作ると、前のモデルの記録を残して足す", async () => {
    mockPythonServiceSuccess(2);
    expect((await requestGeneration()).status).toBe(200);

    await Theme.updateOne({ _id: themeId }, { embeddingModel: ANOTHER_MODEL });
    expect((await requestGeneration()).status).toBe(200);

    expect(await readCollections()).toEqual([
      expect.objectContaining({ model: DEFAULT_MODEL }),
      expect.objectContaining({
        model: ANOTHER_MODEL,
        collectionName: `${themeId}_openai_text-embedding-3-large`,
      }),
    ]);
  });
});
