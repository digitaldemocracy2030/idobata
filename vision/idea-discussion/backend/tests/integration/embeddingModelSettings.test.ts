/**
 * 埋め込みのモデルの決め方と、変えたときの案内の結合テスト（Issue #568）
 *
 * 目的: 埋め込みのモデルを「テーマ → システム設定 → 既定」（OpenRouter）、または「システム設定だけ」（それ以外）で
 *       決めることと、変えた後に作り直しが必要なテーマが分かることを、本物の Express（app.ts）と MongoDB で確かめる。
 * 内容:
 *   - OpenRouter で使えない名前がシステム設定に残っていても、それを使わない
 *   - プロバイダーを切り替えると、前のプロバイダーのモデル名を消す
 *   - GET /api/system-config/theme-models は、個別にモデルを選んでいるテーマと、作り直しが必要なテーマを返す（管理者だけ）
 *   - 画面で確かめたモデルと違うモデルになるときは、埋め込みを作らずに 409 で断る
 * 注意: python-service の呼び出し（generateEmbeddings）だけを差し替える。
 */
import type { Express } from "express";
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

import AdminUser from "../../models/AdminUser.js";
import Problem from "../../models/Problem.js";
import Solution from "../../models/Solution.js";
import SystemConfig from "../../models/SystemConfig.js";
import Theme from "../../models/Theme.js";
import { generateEmbeddings } from "../../services/embedding/embeddingService.js";
import {
  invalidateLlmSettingsCache,
  readLlmSettingsForDisplay,
  resolveEmbeddingModel,
  resolveEmbeddingTarget,
  updateLlmSettings,
} from "../../services/llmConnectionService.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  api,
  clearDb,
  createTheme,
  login,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
process.env.SYSTEM_CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
  "base64"
);
const { default: app } = (await import("../../app.js")) as { default: Express };

const API_KEY = "sk-integration-test-key";
const DEFAULT_MODEL = "openai/text-embedding-3-small";
const LARGE_MODEL = "openai/text-embedding-3-large";
const QWEN_MODEL = "qwen/qwen3-embedding-8b";
const GATEWAY_MODEL = "社内-埋め込みモデル";

let auth: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  invalidateLlmSettingsCache();
  vi.mocked(generateEmbeddings).mockReset();
  auth = await loginAsFirstAdmin(app);
});

/** OpenRouter を接続先にする */
const useOpenRouter = (embeddingModel?: string | null) =>
  updateLlmSettings({
    llm: { kind: "openrouter", apiKey: API_KEY },
    embedding: { useLlmConnection: true, model: embeddingModel },
  });

/** 社内の OpenAI 互換の窓口を接続先にする */
const useGateway = (
  embeddingModel?: string | null,
  baseUrl = "https://llm-gateway.example.com/v1"
) =>
  updateLlmSettings({
    llm: { kind: "openai-compatible", baseUrl, apiKey: API_KEY },
    embedding: { useLlmConnection: true, model: embeddingModel },
  });

/** テーマに課題と解決策を 1 件ずつ足す */
const addOpinions = async (themeId: string) => {
  const source = { themeId, sourceOriginId: themeId, sourceType: "manual" };
  await Problem.create({ ...source, statement: "公園に日陰が無い" });
  await Solution.create({ ...source, statement: "公園に木を植える" });
};

/** 今の設定で埋め込みを作ってある状態にする */
const markGenerated = async (themeId: string, itemCount = 2) => {
  if (!(await Problem.exists({ themeId }))) await addOpinions(themeId);
  const theme = await Theme.findById(themeId).lean();
  const target = await resolveEmbeddingTarget(themeId, theme?.embeddingModel);
  const generated = {
    $addToSet: { embeddingGeneratedCollections: target.collectionName },
  };
  await Problem.updateMany({ themeId }, generated);
  await Solution.updateMany({ themeId }, generated);
  await Theme.updateOne(
    { _id: themeId },
    {
      $push: {
        availableEmbeddingCollections: {
          ...target,
          generatedAt: new Date(),
          itemCount,
        },
      },
    }
  );
};

const readEmbedding = async (themeId: string) => {
  const res = await (await api(app))
    .get(`/api/themes/${themeId}/model-settings`)
    .set("Authorization", auth)
    .expect(200);
  return res.body.embedding;
};

const readThemeModels = async () => {
  const res = await (await api(app))
    .get("/api/system-config/theme-models")
    .set("Authorization", auth)
    .expect(200);
  return res.body;
};

describe("埋め込みのモデルの決め方", () => {
  it("OpenRouter では、テーマ → システム設定 → 既定の順で決める", async () => {
    await useOpenRouter(QWEN_MODEL);
    const themeId = await createTheme(app, auth);

    expect(await readEmbedding(themeId)).toMatchObject({
      model: QWEN_MODEL,
      source: "system",
    });
    await expect(resolveEmbeddingModel(null)).resolves.toBe(QWEN_MODEL);
    await expect(resolveEmbeddingModel(LARGE_MODEL)).resolves.toBe(LARGE_MODEL);

    await useOpenRouter(null);
    await expect(resolveEmbeddingModel(null)).resolves.toBe(DEFAULT_MODEL);
  });

  it("OpenRouter で使えない名前がシステム設定に残っていても、使わずに既定にする", async () => {
    // 前提: .env から取り込んだ、OpenAI の API のモデル名
    await useOpenRouter("text-embedding-3-small");
    const themeId = await createTheme(app, auth);

    expect(await readEmbedding(themeId)).toMatchObject({
      model: DEFAULT_MODEL,
      source: "default",
    });
    await expect(resolveEmbeddingModel(null)).resolves.toBe(DEFAULT_MODEL);
  });
});

describe("プロバイダーの切り替え", () => {
  const TIER_MODELS = {
    standard: "社内-標準モデル",
    pro: "社内-上位モデル",
    visual: "社内-図表モデル",
  };

  it("接続先だけを保存しても、前のプロバイダーのモデル名を残さない", async () => {
    await useGateway(GATEWAY_MODEL);
    await updateLlmSettings({ models: TIER_MODELS });

    await updateLlmSettings({ llm: { kind: "openrouter", apiKey: API_KEY } });

    const settings = await readLlmSettingsForDisplay();
    expect(settings.models).toEqual({
      standard: null,
      pro: null,
      visual: null,
    });
    expect(settings.embedding.model).toBeNull();
  });

  it("切り替えと一緒に送ったモデルは保存する", async () => {
    await useGateway(GATEWAY_MODEL);

    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: API_KEY },
      models: { standard: "google/gemini-3.8-flash" },
      embedding: { useLlmConnection: true, model: QWEN_MODEL },
    });

    const settings = await readLlmSettingsForDisplay();
    expect(settings.models.standard).toBe("google/gemini-3.8-flash");
    expect(settings.embedding.model).toBe(QWEN_MODEL);
  });

  it("対照: 種類が同じなら、キーを入れ直してもモデル名を残す", async () => {
    await useGateway(GATEWAY_MODEL);
    await updateLlmSettings({ models: TIER_MODELS });

    await useGateway(undefined);

    const settings = await readLlmSettingsForDisplay();
    expect(settings.models).toEqual(TIER_MODELS);
    expect(settings.embedding.model).toBe(GATEWAY_MODEL);
  });

  it("埋め込みが別の接続先なら、LLM のプロバイダーを替えても埋め込みのモデル名を残す", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: API_KEY },
      embedding: {
        useLlmConnection: false,
        kind: "openai-compatible",
        baseUrl: "https://embedding.example.com/v1",
        apiKey: API_KEY,
        model: GATEWAY_MODEL,
      },
    });

    await updateLlmSettings({
      llm: {
        kind: "azure-openai",
        baseUrl: "https://my-resource.openai.azure.com",
        apiKey: API_KEY,
      },
    });
    expect((await readLlmSettingsForDisplay()).embedding.model).toBe(
      GATEWAY_MODEL
    );

    // 埋め込みの接続先を LLM と同じ（Azure OpenAI）に替えると、消える
    await updateLlmSettings({ embedding: { useLlmConnection: true } });
    expect((await readLlmSettingsForDisplay()).embedding.model).toBeNull();
  });
});

describe("GET /api/system-config/theme-models", () => {
  it("システム設定の埋め込みのモデルを変えると、作り直しが必要なテーマを、作り直すまで返す", async () => {
    await useOpenRouter(null);
    const themeId = await createTheme(app, auth, { title: "公園の使い方" });
    const fixedThemeId = await createTheme(app, auth, {
      title: "駅前の駐輪場",
      embeddingModel: LARGE_MODEL,
    });
    await createTheme(app, auth, { title: "埋め込みを作っていないテーマ" });
    await markGenerated(themeId);
    await markGenerated(fixedThemeId);
    expect(await readThemeModels()).toMatchObject({
      embeddedThemeCount: 2,
      rebuildThemes: [],
    });

    await useOpenRouter(QWEN_MODEL);

    // 検証: テーマで選んでいるテーマは、システム設定を変えても影響を受けない
    expect((await readThemeModels()).rebuildThemes).toEqual([
      { id: themeId, title: "公園の使い方", model: QWEN_MODEL },
    ]);
    expect(await readEmbedding(themeId)).toMatchObject({
      needsRebuild: true,
      searchableModels: [DEFAULT_MODEL],
    });

    await markGenerated(themeId);
    expect((await readThemeModels()).rebuildThemes).toEqual([]);
    expect(await readEmbedding(themeId)).toMatchObject({
      needsRebuild: false,
      searchableModels: [DEFAULT_MODEL, QWEN_MODEL],
    });
  });

  it("課題だけを作り直しても、解決策が残っている間は、作り直しが必要なままにする", async () => {
    await useOpenRouter(null);
    const themeId = await createTheme(app, auth);
    await markGenerated(themeId);
    await useOpenRouter(QWEN_MODEL);
    vi.mocked(generateEmbeddings).mockResolvedValue({
      status: "success",
      generatedCount: 1,
      collectionCount: 1,
      errors: [],
    });
    const generate = async (itemType: string) =>
      (await api(app))
        .post(`/api/themes/${themeId}/embeddings/generate`)
        .set("Authorization", auth)
        .send({ itemType })
        .expect(200);

    await generate("problem");
    expect((await readThemeModels()).rebuildThemes).toHaveLength(1);
    expect((await readEmbedding(themeId)).needsRebuild).toBe(true);

    await generate("solution");
    expect((await readThemeModels()).rebuildThemes).toEqual([]);
    expect((await readEmbedding(themeId)).needsRebuild).toBe(false);
  });

  it("対照: まだ一度も埋め込みを作っていない新しい意見は、作り直しの対象にしない", async () => {
    await useOpenRouter(null);
    const themeId = await createTheme(app, auth);
    await markGenerated(themeId);

    await addOpinions(themeId);

    expect((await readThemeModels()).rebuildThemes).toEqual([]);
  });

  it("モデル名が同じでも、接続先の URL が変われば作り直しが必要とする", async () => {
    await useGateway(GATEWAY_MODEL);
    const themeId = await createTheme(app, auth, { title: "公園の使い方" });
    await markGenerated(themeId);
    expect((await readThemeModels()).rebuildThemes).toEqual([]);

    await useGateway(GATEWAY_MODEL, "https://another-gateway.example.com/v1");

    expect((await readThemeModels()).rebuildThemes).toHaveLength(1);
    expect(await readEmbedding(themeId)).toMatchObject({
      needsRebuild: true,
      searchableModels: [],
    });
  });

  it("OpenRouter 以外に替えると、前の埋め込みは検索に使えず、作り直しが必要になる", async () => {
    await useOpenRouter(null);
    const themeId = await createTheme(app, auth);
    await markGenerated(themeId);

    await useGateway(null);

    // 検証: モデルが未登録でも、作り直しが必要なことは分かる
    expect((await readThemeModels()).rebuildThemes).toMatchObject([
      { id: themeId, model: null },
    ]);
    expect((await readEmbedding(themeId)).searchableModels).toEqual([]);
  });

  it("個別にモデルを選んでいるテーマを、処理とモデルの名前と一緒に返す", async () => {
    const themeId = await createTheme(app, auth, {
      title: "公園の使い方",
      embeddingModel: LARGE_MODEL,
      pipelineConfig: {
        chat: { model: "社内-標準モデル" },
        // プロンプトだけを変えた処理は、モデルを選んでいない
        extraction_chat: { prompt: "意見を抜き出してください" },
      },
    });
    await createTheme(app, auth, { title: "何も選んでいないテーマ" });

    expect((await readThemeModels()).customizedThemes).toEqual([
      {
        id: themeId,
        title: "公園の使い方",
        stages: [
          { id: "chat", name: expect.any(String), model: "社内-標準モデル" },
        ],
        embeddingModel: LARGE_MODEL,
      },
    ]);
  });

  it("API キーを復号できなくても返す", async () => {
    await useGateway(GATEWAY_MODEL);
    await SystemConfig.updateOne({}, { openrouterApiKeyTag: "00" });
    invalidateLlmSettingsCache();
    await createTheme(app, auth);

    expect((await readThemeModels()).rebuildThemes).toEqual([]);
  });

  it("ログインしていない人と、admin でない人には返さない", async () => {
    await (await api(app)).get("/api/system-config/theme-models").expect(401);

    await AdminUser.create({
      name: "編集担当",
      email: "editor@example.com",
      password: "editor-password-123",
      role: "editor",
    });
    const editorAuth = await login(
      app,
      "editor@example.com",
      "editor-password-123"
    );
    await (await api(app))
      .get("/api/system-config/theme-models")
      .set("Authorization", editorAuth)
      .expect(403);
  });
});

describe("画面で確かめたモデルでの生成", () => {
  const generate = async (themeId: string, body: object) =>
    (await api(app))
      .post(`/api/themes/${themeId}/embeddings/generate`)
      .set("Authorization", auth)
      .send(body);

  it("画面を開いた後にモデルが変わっていたら、作らずに 409 で断る", async () => {
    await useOpenRouter(QWEN_MODEL);
    const themeId = await createTheme(app, auth);
    await Problem.create({
      themeId,
      statement: "公園に日陰が無い",
      sourceOriginId: themeId,
      sourceType: "manual",
    });

    const res = await generate(themeId, { expectedModel: DEFAULT_MODEL });

    expect(res.status).toBe(409);
    expect(res.body.message).toContain(QWEN_MODEL);
    expect(generateEmbeddings).not.toHaveBeenCalled();
  });

  it("対照: 同じモデルなら作る", async () => {
    await useOpenRouter(QWEN_MODEL);
    const themeId = await createTheme(app, auth);
    await Problem.create({
      themeId,
      statement: "公園に日陰が無い",
      sourceOriginId: themeId,
      sourceType: "manual",
    });
    vi.mocked(generateEmbeddings).mockResolvedValue({
      status: "success",
      generatedCount: 1,
      collectionCount: 1,
      errors: [],
    });

    const res = await generate(themeId, { expectedModel: QWEN_MODEL });

    expect(res.status).toBe(200);
    expect(vi.mocked(generateEmbeddings).mock.calls[0][1]).toBe(QWEN_MODEL);
  });

  it("expectedModel が文字列でなければ 400 で断る", async () => {
    const themeId = await createTheme(app, auth);
    const res = await generate(themeId, { expectedModel: 1 });
    expect(res.status).toBe(400);
  });
});
