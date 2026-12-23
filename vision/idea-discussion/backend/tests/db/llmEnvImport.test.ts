/**
 * 起動時の .env の LLM・埋め込みの設定の取り込み（importLlmSettingsFromEnv）のテスト（Issue #552）
 *
 * 目的: v1.0 から更新したとき、.env で決めていた接続先・キー・モデルを、起動時に1回だけ DB に取り込むことを、
 *       本物の MongoDB で確かめる。取り込んだ後は、管理画面の設定だけを使う。
 * 前提: globalSetup.ts が起動した mongod に、このファイル専用のデータベースで接続する。
 *       環境変数は process.env ではなく、引数のオブジェクトで渡す。
 * 検証:
 *   - LLM_BASE_URL と LLM_API_KEY から、OpenAI 互換（Azure の URL なら Azure OpenAI）の接続先を作る
 *   - OPENROUTER_API_KEY だけなら OpenRouter の接続先にする
 *   - LLM_MODEL・LLM_PRO_MODEL・LLM_VISUAL_MODEL を、標準・上位・図表の段のモデルにする
 *   - OPENAI_API_KEY があれば、埋め込みを別の接続先（既定は OpenAI の API）にする
 *   - DB に設定があるとき・一度取り込んだ後は、何も変えない
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import SystemConfig from "../../models/SystemConfig.js";
import {
  LlmSettingsValidationError,
  getEmbeddingConnection,
  getLlmConnection,
  invalidateLlmSettingsCache,
  readLlmSettingsForDisplay,
  resolveEmbeddingModel,
  updateLlmSettings,
} from "../../services/llmConnectionService.js";
import {
  importLlmSettingsFromEnv,
  listUnusedLlmEnvNames,
} from "../../services/llmEnvImport.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "./realMongo.js";

beforeAll(async () => {
  process.env.SYSTEM_CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
    "base64"
  );
  await connectTestDb();
}, DB_STARTUP_TIMEOUT_MS);

afterAll(async () => {
  await disconnectTestDb();
});

beforeEach(async () => {
  await SystemConfig.deleteMany({});
  invalidateLlmSettingsCache();
});

/** 取り込みの後、DB から読み直した接続先を返す */
const readBack = async () => {
  invalidateLlmSettingsCache();
  return readLlmSettingsForDisplay();
};

describe("v1.0 の .env の LLM の設定を取り込む", () => {
  it("LLM_BASE_URL と LLM_API_KEY から OpenAI 互換の接続先を作り、段のモデルも取り込む", async () => {
    // 前提: v1.0 で、社内の OpenAI 互換の窓口を .env に書いていた
    const result = await importLlmSettingsFromEnv({
      LLM_BASE_URL: "https://llm-gateway.example.com/v1/",
      LLM_API_KEY: "sk-company-gateway-key",
      LLM_MODEL: "社内-標準モデル",
      LLM_PRO_MODEL: "社内-上位モデル",
      LLM_VISUAL_MODEL: "社内-図表モデル",
    });

    expect(result).toEqual({
      status: "imported",
      importedEnvNames: [
        "LLM_BASE_URL",
        "LLM_API_KEY",
        "LLM_MODEL",
        "LLM_PRO_MODEL",
        "LLM_VISUAL_MODEL",
      ],
      warnings: [],
    });
    invalidateLlmSettingsCache();
    await expect(getLlmConnection()).resolves.toEqual({
      kind: "openai-compatible",
      baseURL: "https://llm-gateway.example.com/v1",
      apiKey: "sk-company-gateway-key",
    });
    const settings = await readBack();
    expect(settings.models).toEqual({
      standard: "社内-標準モデル",
      pro: "社内-上位モデル",
      visual: "社内-図表モデル",
    });
    // 検証: 取り込んだ日時を残す（2回目は取り込まない目印）
    expect(settings.envImportedAt).toEqual(expect.any(String));
  });

  it("OpenRouter 以外の接続先で LLM_MODEL などが無ければ、v1.0 が送っていた既定のモデルを段に登録し、warnings で知らせる", async () => {
    // 前提: v1.0 は LLM_MODEL・LLM_PRO_MODEL・LLM_VISUAL_MODEL が無いとき、google/gemini-3.8-flash を送っていた
    const result = await importLlmSettingsFromEnv({
      LLM_BASE_URL: "https://llm-gateway.example.com/v1",
      LLM_API_KEY: "sk-company-gateway-key",
      LLM_PRO_MODEL: "社内-上位モデル",
    });

    const settings = await readBack();
    expect(settings.models).toEqual({
      standard: "google/gemini-3.8-flash",
      pro: "社内-上位モデル",
      visual: "google/gemini-3.8-flash",
    });
    if (result.status !== "imported") throw new Error("取り込まれていない");
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("google/gemini-3.8-flash");
    // 検証: 登録した条件（.env に指定が無い用途）をそのまま伝える。空欄だったとは限らない（既にあれば上書きする）
    expect(result.warnings[0]).toContain(
      ".env で指定されていない用途のモデルとして登録しました"
    );
    expect(result.warnings[0]).not.toContain("空いている欄");
    expect(result.warnings[0]).not.toContain("段");
  });

  it("対照: OpenRouter なら、LLM_MODEL などが無い段は登録しない（処理ごとの既定のモデルを使う）", async () => {
    const result = await importLlmSettingsFromEnv({
      OPENROUTER_API_KEY: "sk-or-v1-key",
    });

    const settings = await readBack();
    expect(settings.models).toEqual({
      standard: null,
      pro: null,
      visual: null,
    });
    expect(result).toMatchObject({ warnings: [] });
  });

  it("OPENROUTER_API_KEY だけなら、OpenRouter の接続先にする", async () => {
    await importLlmSettingsFromEnv({ OPENROUTER_API_KEY: "sk-or-v1-key" });

    invalidateLlmSettingsCache();
    await expect(getLlmConnection()).resolves.toEqual({
      kind: "openrouter",
      baseURL: "https://openrouter.ai/api/v1",
      apiKey: "sk-or-v1-key",
    });
  });

  it("LLM_BASE_URL が openrouter.ai なら、OpenRouter の接続先にする", async () => {
    await importLlmSettingsFromEnv({
      LLM_BASE_URL: "https://openrouter.ai/api/v1",
      LLM_API_KEY: "sk-or-v1-key",
    });

    invalidateLlmSettingsCache();
    await expect(getLlmConnection()).resolves.toMatchObject({
      kind: "openrouter",
    });
  });

  it("LLM_BASE_URL が Azure OpenAI のリソースなら、Azure OpenAI の接続先にする", async () => {
    await importLlmSettingsFromEnv({
      LLM_BASE_URL: "https://idobata-resource.openai.azure.com/openai/v1/",
      LLM_API_KEY: "azure-key",
    });

    invalidateLlmSettingsCache();
    await expect(getLlmConnection()).resolves.toEqual({
      kind: "azure-openai",
      baseURL: "https://idobata-resource.openai.azure.com/openai/v1",
      apiKey: "azure-key",
    });
  });

  it("OPENAI_API_KEY があれば、埋め込みを OpenAI の API の別の接続先にし、EMBEDDING_MODEL をモデルにする", async () => {
    // 前提: v1.0 の python-service は、OPENAI_API_KEY で OpenAI の API に埋め込みを頼んでいた
    await importLlmSettingsFromEnv({
      OPENROUTER_API_KEY: "sk-or-v1-key",
      OPENAI_API_KEY: "sk-openai-key",
      EMBEDDING_MODEL: "text-embedding-3-large",
    });

    invalidateLlmSettingsCache();
    await expect(getEmbeddingConnection()).resolves.toEqual({
      kind: "openai-compatible",
      baseURL: "https://api.openai.com/v1",
      apiKey: "sk-openai-key",
    });
    await expect(resolveEmbeddingModel(undefined)).resolves.toBe(
      "text-embedding-3-large"
    );
  });

  it("OPENAI_API_KEY だけで EMBEDDING_MODEL が無ければ、v1.0 の既定の text-embedding-3-small にする", async () => {
    await importLlmSettingsFromEnv({
      OPENROUTER_API_KEY: "sk-or-v1-key",
      OPENAI_API_KEY: "sk-openai-key",
      OPENAI_BASE_URL: "https://embedding-gateway.example.com/v1",
    });

    invalidateLlmSettingsCache();
    await expect(getEmbeddingConnection()).resolves.toMatchObject({
      baseURL: "https://embedding-gateway.example.com/v1",
    });
    await expect(resolveEmbeddingModel(undefined)).resolves.toBe(
      "text-embedding-3-small"
    );
  });

  it("LLM_BASE_URL があってもキーが無ければ、接続先は取り込まず、理由を warnings に返す（モデルは取り込む）", async () => {
    const result = await importLlmSettingsFromEnv({
      LLM_BASE_URL: "https://llm-gateway.example.com/v1",
      LLM_MODEL: "社内-標準モデル",
    });

    expect(result).toMatchObject({
      status: "imported",
      importedEnvNames: ["LLM_MODEL"],
    });
    if (result.status !== "imported") throw new Error("取り込まれていない");
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("LLM_BASE_URL");
    const settings = await readBack();
    expect(settings.llm).toMatchObject({
      kind: "openrouter",
      hasApiKey: false,
    });
    expect(settings.models.standard).toBe("社内-標準モデル");
  });

  it("LLM_BASE_URL が URL として正しくなければ、エラーにして何も保存しない", async () => {
    await expect(
      importLlmSettingsFromEnv({
        LLM_BASE_URL: "llm-gateway の URL",
        LLM_API_KEY: "sk-company-gateway-key",
      })
    ).rejects.toBeInstanceOf(LlmSettingsValidationError);

    expect(await SystemConfig.countDocuments()).toBe(0);
  });
});

describe("取り込まない場合", () => {
  it(".env に LLM の設定が無ければ、何もしない（文書も作らない）", async () => {
    const result = await importLlmSettingsFromEnv({
      MONGODB_URI: "mongodb://mongo/idobata",
    });

    expect(result).toEqual({ status: "no-env" });
    expect(await SystemConfig.countDocuments()).toBe(0);
  });

  it("DB に LLM のキーが登録済みなら、何も変えず、残った .env の名前を返す", async () => {
    // 前提: 管理画面で OpenRouter のキーを登録済み
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-管理画面で登録したキー" },
    });

    const result = await importLlmSettingsFromEnv({
      LLM_BASE_URL: "https://llm-gateway.example.com/v1",
      LLM_API_KEY: "sk-company-gateway-key",
    });

    expect(result).toEqual({
      status: "already-configured",
      unusedEnvNames: ["LLM_BASE_URL", "LLM_API_KEY"],
    });
    invalidateLlmSettingsCache();
    await expect(getLlmConnection()).resolves.toMatchObject({
      kind: "openrouter",
      apiKey: "sk-or-管理画面で登録したキー",
    });
  });

  it("一度取り込んだ後は、管理者がキーを消しても、もう一度は取り込まない", async () => {
    await importLlmSettingsFromEnv({ OPENROUTER_API_KEY: "sk-or-v1-key" });
    // 前提: 管理者が管理画面でキーを消した
    await SystemConfig.updateOne(
      {},
      {
        $unset: {
          openrouterApiKey: "",
          openrouterApiKeyIv: "",
          openrouterApiKeyTag: "",
        },
      }
    );

    const result = await importLlmSettingsFromEnv({
      OPENROUTER_API_KEY: "sk-or-v1-key",
    });

    expect(result.status).toBe("already-configured");
    const settings = await readBack();
    expect(settings.llm.hasApiKey).toBe(false);
  });
});

describe("使われていない .env の名前（管理画面の「.env から消してかまいません」の案内）", () => {
  /** v1.0 の .env の例（社内の窓口） */
  const v1Env = {
    LLM_BASE_URL: "https://llm-gateway.example.com/v1",
    LLM_API_KEY: "sk-company-gateway-key-0123456789",
  };

  it("DB に設定があれば、値の入った LLM の環境変数の名前を返す", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-管理画面で登録したキー" },
    });

    await expect(listUnusedLlmEnvNames(v1Env)).resolves.toEqual([
      "LLM_BASE_URL",
      "LLM_API_KEY",
    ]);
  });

  it("DB に設定が無い（取り込みに失敗した）ときは、消してよいと案内しない（移行元を消させないため）", async () => {
    // 前提: SYSTEM_CONFIG_ENCRYPTION_KEY が無いなどで、起動時の取り込みが保存の前に失敗した
    await expect(listUnusedLlmEnvNames(v1Env)).resolves.toEqual([]);
  });
});
