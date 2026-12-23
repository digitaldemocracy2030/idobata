/**
 * LLM・埋め込みの接続先の設定（llmConnectionService）のテスト（Issue #552）
 *
 * 目的: 管理画面で選んだ接続先（OpenRouter・OpenAI 互換・Azure OpenAI）とモデルを、本物の MongoDB に
 *       暗号化して保存し、LLM と埋め込みの呼び出しに使う値として読み出せることを確かめる。
 * 前提: globalSetup.ts が起動した mongod に、このファイル専用のデータベースで接続する。
 *       暗号化には本物の encryptionService を使う（鍵はテスト用の値）。
 * 検証:
 *   - 接続先ごとのベース URL（OpenRouter は固定、Azure はリソースの URL から /openai/v1/ を作る）
 *   - API キーは平文で DB に残らない
 *   - 接続先の種類か URL を変えたときは、API キーを入れ直さないと保存できない（キーを別の送り先へ持ち出させない）
 *   - 段（標準・上位・図表）のモデル: 登録すればそれを使い、OpenRouter で未登録ならステージの既定、
 *     それ以外で未登録ならエラーで止める（OpenRouter の ID を黙って送らない）
 *   - 埋め込み: 既定では LLM と同じ接続先。OpenRouter 以外ではモデルの登録が必要
 */
import mongoose from "mongoose";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import SystemConfig from "../../models/SystemConfig.js";
import {
  EmbeddingModelNotAllowedError,
  EmbeddingModelNotConfiguredError,
  LlmApiKeyNotConfiguredError,
  LlmModelNotConfiguredError,
  LlmSettingsConflictError,
  LlmSettingsValidationError,
  getEmbeddingConnection,
  getLlmConnection,
  invalidateLlmSettingsCache,
  readLlmSettingsForDisplay,
  resolveEmbeddingModel,
  resolveEmbeddingTarget,
  resolveTierModel,
  updateLlmSettings,
} from "../../services/llmConnectionService.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "./realMongo.js";

/** テスト用の暗号化の鍵（32 バイトを Base64 にしたもの） */
const TEST_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

/** OpenRouter のステージの既定モデル（pipelineStages.ts の値の例） */
const OPENROUTER_STAGE_DEFAULT = "google/gemini-3.8-flash";

beforeAll(async () => {
  process.env.SYSTEM_CONFIG_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
  await connectTestDb();
}, DB_STARTUP_TIMEOUT_MS);

afterAll(async () => {
  await disconnectTestDb();
});

beforeEach(async () => {
  await SystemConfig.deleteMany({});
  invalidateLlmSettingsCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LLM の接続先", () => {
  it("何も登録していなければ、API キーが無いことを表すエラーにする", async () => {
    await expect(getLlmConnection()).rejects.toBeInstanceOf(
      LlmApiKeyNotConfiguredError
    );
  });

  it("OpenRouter のキーを登録すると、OpenRouter の URL とそのキーで呼ぶ", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-テスト用のキー" },
    });

    await expect(getLlmConnection()).resolves.toEqual({
      kind: "openrouter",
      baseURL: "https://openrouter.ai/api/v1",
      apiKey: "sk-or-テスト用のキー",
    });
  });

  it("API キーは平文で DB に保存しない", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-テスト用のキー" },
    });

    const stored = await mongoose.connection
      .collection("systemconfigs")
      .findOne({});
    expect(JSON.stringify(stored)).not.toContain("sk-or-テスト用のキー");
  });

  it("以前の版で保存した OpenRouter のキー（種類の欄が無い）は、OpenRouter のキーとして読む", async () => {
    // 前提: この版より前は、種類を持たず openrouterApiKey だけを保存していた
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-以前のキー" },
    });
    await SystemConfig.updateOne({}, { $unset: { llmProvider: "" } });
    invalidateLlmSettingsCache();

    await expect(getLlmConnection()).resolves.toMatchObject({
      kind: "openrouter",
      apiKey: "sk-or-以前のキー",
    });
  });

  it("OpenAI 互換の接続先は、入力した URL（末尾の / を除く）で呼ぶ", async () => {
    await updateLlmSettings({
      llm: {
        kind: "openai-compatible",
        baseUrl: "https://llm-gateway.example.com/v1/",
        apiKey: "組織のゲートウェイのキー",
      },
    });

    await expect(getLlmConnection()).resolves.toEqual({
      kind: "openai-compatible",
      baseURL: "https://llm-gateway.example.com/v1",
      apiKey: "組織のゲートウェイのキー",
    });
  });

  it("Azure OpenAI は、リソースの URL から v1 API の URL を作る", async () => {
    await updateLlmSettings({
      llm: {
        kind: "azure-openai",
        baseUrl: "https://my-resource.openai.azure.com",
        apiKey: "Azure のキー",
      },
    });

    await expect(getLlmConnection()).resolves.toMatchObject({
      kind: "azure-openai",
      baseURL: "https://my-resource.openai.azure.com/openai/v1",
    });
  });

  it("Azure OpenAI に v1 API の URL をそのまま入れても、同じ URL になる", async () => {
    await updateLlmSettings({
      llm: {
        kind: "azure-openai",
        baseUrl: "https://my-resource.openai.azure.com/openai/v1/",
        apiKey: "Azure のキー",
      },
    });

    await expect(getLlmConnection()).resolves.toMatchObject({
      baseURL: "https://my-resource.openai.azure.com/openai/v1",
    });
  });

  it.each([
    ["http と https 以外", "ftp://llm.example.com/v1"],
    ["URL として読めない", "社内のゲートウェイ"],
  ])("OpenAI 互換の URL が %s なら保存しない", async (_label, baseUrl) => {
    await expect(
      updateLlmSettings({
        llm: { kind: "openai-compatible", baseUrl, apiKey: "キー" },
      })
    ).rejects.toBeInstanceOf(LlmSettingsValidationError);
  });

  it("OpenAI 互換で URL が無ければ保存しない", async () => {
    await expect(
      updateLlmSettings({
        llm: { kind: "openai-compatible", apiKey: "キー" },
      })
    ).rejects.toBeInstanceOf(LlmSettingsValidationError);
  });

  it("接続先を変えたのに API キーを入れ直さなければ、保存しない（キーを別の送り先へ送らせない）", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-テスト用のキー" },
    });

    await expect(
      updateLlmSettings({
        llm: {
          kind: "openai-compatible",
          baseUrl: "https://attacker.example.com/v1",
        },
      })
    ).rejects.toBeInstanceOf(LlmSettingsValidationError);
    // 元の設定のまま残っている
    await expect(getLlmConnection()).resolves.toMatchObject({
      kind: "openrouter",
      apiKey: "sk-or-テスト用のキー",
    });
  });

  it("同じ接続先なら、API キーを入れずにほかの設定だけを保存でき、キーは残る", async () => {
    await updateLlmSettings({
      llm: {
        kind: "openai-compatible",
        baseUrl: "https://llm-gateway.example.com/v1",
        apiKey: "組織のゲートウェイのキー",
      },
    });

    await updateLlmSettings({
      llm: {
        kind: "openai-compatible",
        baseUrl: "https://llm-gateway.example.com/v1/",
      },
      models: { standard: "gpt-4.1-mini" },
    });

    await expect(getLlmConnection()).resolves.toMatchObject({
      apiKey: "組織のゲートウェイのキー",
    });
    await expect(
      resolveTierModel("standard", OPENROUTER_STAGE_DEFAULT)
    ).resolves.toBe("gpt-4.1-mini");
  });
});

describe("段のモデル", () => {
  it("OpenRouter で段のモデルを登録していなければ、ステージの既定モデルを使う", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-テスト用のキー" },
    });

    await expect(
      resolveTierModel("pro", OPENROUTER_STAGE_DEFAULT)
    ).resolves.toBe(OPENROUTER_STAGE_DEFAULT);
  });

  it("OpenRouter でも段のモデルを登録すれば、それを使う", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-テスト用のキー" },
      models: { pro: "anthropic/claude-sonnet-4.6" },
    });

    await expect(
      resolveTierModel("pro", OPENROUTER_STAGE_DEFAULT)
    ).resolves.toBe("anthropic/claude-sonnet-4.6");
  });

  it("OpenRouter 以外で段のモデルを登録していなければ、OpenRouter の ID を送らずにエラーで止める", async () => {
    await updateLlmSettings({
      llm: {
        kind: "azure-openai",
        baseUrl: "https://my-resource.openai.azure.com",
        apiKey: "Azure のキー",
      },
      models: { standard: "標準のデプロイ" },
    });

    await expect(
      resolveTierModel("standard", OPENROUTER_STAGE_DEFAULT)
    ).resolves.toBe("標準のデプロイ");
    const error = await resolveTierModel(
      "visual",
      OPENROUTER_STAGE_DEFAULT
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmModelNotConfiguredError);
    expect((error as LlmModelNotConfiguredError).tier).toBe("visual");
    // 検証: 管理画面の見出し（用途ごとのモデル）の名前で、登録する場所を案内する
    expect((error as LlmModelNotConfiguredError).message).toContain(
      "用途ごとのモデル"
    );
    expect((error as LlmModelNotConfiguredError).message).not.toContain("段");
    // 検証: 内部の名前（visual）ではなく、画面の欄の名前で知らせる
    expect((error as LlmModelNotConfiguredError).message).toContain(
      "「図表のモデル」"
    );
    expect((error as LlmModelNotConfiguredError).message).not.toContain(
      "visual"
    );
  });

  it("段のモデルを空にすると、登録を消す", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-テスト用のキー" },
      models: { standard: "openai/gpt-5.4-mini" },
    });
    await updateLlmSettings({ models: { standard: null } });

    await expect(
      resolveTierModel("standard", OPENROUTER_STAGE_DEFAULT)
    ).resolves.toBe(OPENROUTER_STAGE_DEFAULT);
  });
});

describe("埋め込みの接続先とモデル", () => {
  it("既定では、LLM と同じ接続先とキーを使う", async () => {
    await updateLlmSettings({
      llm: {
        kind: "openai-compatible",
        baseUrl: "https://llm-gateway.example.com/v1",
        apiKey: "組織のゲートウェイのキー",
      },
    });

    await expect(getEmbeddingConnection()).resolves.toEqual({
      kind: "openai-compatible",
      baseURL: "https://llm-gateway.example.com/v1",
      apiKey: "組織のゲートウェイのキー",
    });
  });

  it("「埋め込みは別の接続先を使う」を選ぶと、そちらの URL とキーを使う", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-テスト用のキー" },
      embedding: {
        useLlmConnection: false,
        kind: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-OpenAI のキー",
        model: "text-embedding-3-small",
      },
    });

    await expect(getEmbeddingConnection()).resolves.toEqual({
      kind: "openai-compatible",
      baseURL: "https://api.openai.com/v1",
      apiKey: "sk-OpenAI のキー",
    });
    // LLM の接続先は変わらない
    await expect(getLlmConnection()).resolves.toMatchObject({
      kind: "openrouter",
    });
  });

  it("埋め込みの接続先を変えたのにキーを入れ直さなければ、保存しない", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-テスト用のキー" },
      embedding: {
        useLlmConnection: false,
        kind: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-OpenAI のキー",
        model: "text-embedding-3-small",
      },
    });

    await expect(
      updateLlmSettings({
        embedding: {
          useLlmConnection: false,
          kind: "openai-compatible",
          baseUrl: "https://attacker.example.com/v1",
        },
      })
    ).rejects.toBeInstanceOf(LlmSettingsValidationError);
  });

  it("OpenRouter では、テーマで選んだ埋め込みモデル（無ければ既定）を使う", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-テスト用のキー" },
    });

    await expect(
      resolveEmbeddingModel("qwen/qwen3-embedding-8b")
    ).resolves.toBe("qwen/qwen3-embedding-8b");
    await expect(resolveEmbeddingModel(undefined)).resolves.toBe(
      "openai/text-embedding-3-small"
    );
  });

  it("OpenRouter 以外では、登録した埋め込みモデルを使い、テーマの選択（OpenRouter の ID）は使わない", async () => {
    await updateLlmSettings({
      llm: {
        kind: "azure-openai",
        baseUrl: "https://my-resource.openai.azure.com",
        apiKey: "Azure のキー",
      },
      embedding: { useLlmConnection: true, model: "埋め込みのデプロイ" },
    });

    await expect(
      resolveEmbeddingModel("openai/text-embedding-3-large")
    ).resolves.toBe("埋め込みのデプロイ");
  });

  it("OpenRouter 以外で埋め込みモデルを登録していなければ、エラーで止める", async () => {
    await updateLlmSettings({
      llm: {
        kind: "openai-compatible",
        baseUrl: "https://llm-gateway.example.com/v1",
        apiKey: "組織のゲートウェイのキー",
      },
    });

    await expect(resolveEmbeddingModel(undefined)).rejects.toBeInstanceOf(
      EmbeddingModelNotConfiguredError
    );
  });
});

describe("画面に出す設定", () => {
  it("API キーは末尾だけを見せ、キーの全体は返さない", async () => {
    await updateLlmSettings({
      llm: {
        kind: "openai-compatible",
        baseUrl: "https://llm-gateway.example.com/v1",
        apiKey: "gateway-key-0123456789abcdef",
      },
      models: { standard: "gpt-4.1-mini" },
    });

    const display = await readLlmSettingsForDisplay();

    expect(display.llm).toEqual({
      kind: "openai-compatible",
      baseUrl: "https://llm-gateway.example.com/v1",
      hasApiKey: true,
      apiKeyUnreadable: false,
      apiKeyMasked: "...cdef",
    });
    expect(display.models).toEqual({
      standard: "gpt-4.1-mini",
      pro: null,
      visual: null,
    });
    expect(display.embedding).toEqual({
      useLlmConnection: true,
      kind: null,
      baseUrl: null,
      hasApiKey: false,
      apiKeyUnreadable: false,
      apiKeyMasked: null,
      model: null,
    });
    expect(JSON.stringify(display)).not.toContain(
      "gateway-key-0123456789abcdef"
    );
  });

  it("何も登録していなければ、OpenRouter でキーが無い状態を返す", async () => {
    const display = await readLlmSettingsForDisplay();

    expect(display.llm).toEqual({
      kind: "openrouter",
      baseUrl: null,
      hasApiKey: false,
      apiKeyUnreadable: false,
      apiKeyMasked: null,
    });
  });
});

describe("設定の読み込み", () => {
  it("API キーの暗号化の欄が一部しか無ければ、キーが無いとは扱わずにエラーで止める", async () => {
    // 前提: DB を直接書き換え、暗号文だけが残り、IV と認証タグが無い
    await SystemConfig.collection.insertOne({
      openrouterApiKey: "暗号文だけが残っている",
    });

    const result = getLlmConnection();

    await expect(result).rejects.toThrow("暗号化の欄が不完全");
    await expect(getLlmConnection()).rejects.not.toBeInstanceOf(
      LlmApiKeyNotConfiguredError
    );
  });

  it("設定は読み込んだものを使い回し、invalidateLlmSettingsCache の後で DB から読み直す", async () => {
    // 前提: OpenRouter のキーを登録して一度読む
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-最初のキー" },
    });
    await getLlmConnection();

    // DB だけを直接書き換える（updateLlmSettings はキャッシュを捨てるので使わない）
    await SystemConfig.updateOne({}, { $unset: { openrouterApiKey: "" } });
    // 検証: キャッシュを使い回すので、書き換えはまだ見えない
    await expect(getLlmConnection()).resolves.toMatchObject({
      apiKey: "sk-or-最初のキー",
    });

    invalidateLlmSettingsCache();
    // 検証: 読み直すと、欄が欠けたことに気づいてエラーで止める
    await expect(getLlmConnection()).rejects.toThrow("暗号化の欄が不完全");
  });

  it("DB を読んでいる間にキャッシュが捨てられたら、読んだ古い設定をキャッシュしない", async () => {
    // 前提: 最初のキーを登録している
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-最初のキー" },
    });
    invalidateLlmSettingsCache();

    // DB から古い設定を読み終えた直後に、別の保存（新しいキー）とキャッシュの破棄が終わる状況を作る
    const originalFindOne = SystemConfig.findOne.bind(SystemConfig);
    vi.spyOn(SystemConfig, "findOne").mockImplementationOnce(() => {
      const query = originalFindOne();
      return {
        lean: async () => {
          const staleDoc = await query.lean();
          vi.mocked(SystemConfig.findOne).mockRestore();
          await updateLlmSettings({
            llm: { kind: "openrouter", apiKey: "sk-or-新しいキー" },
          });
          return staleDoc;
        },
      } as unknown as ReturnType<typeof SystemConfig.findOne>;
    });

    // 1回目は、読み始めた時点の古いキーが返ってもよい
    await getLlmConnection();
    // 検証: 2回目は、古い設定をキャッシュから返さず、新しいキーを読む
    await expect(getLlmConnection()).resolves.toMatchObject({
      apiKey: "sk-or-新しいキー",
    });
  });
});

describe("同時に保存したとき", () => {
  it("読んでから書くまでに別の保存でキーが変わったら、キーを入れずに保存しようとした変更を断る", async () => {
    // 前提: 社内の窓口 A とそのキーを登録している
    await updateLlmSettings({
      llm: {
        kind: "openai-compatible",
        baseUrl: "https://gateway-a.example.com/v1",
        apiKey: "sk-窓口Aのキー",
      },
    });

    // 管理者 X が「キーはそのまま、A のまま」で保存する。X が設定を読んだ後、書く前に、
    // 管理者 Y が窓口 B と B のキーを保存する状況を作る
    const originalFindOneAndUpdate =
      SystemConfig.findOneAndUpdate.bind(SystemConfig);
    vi.spyOn(SystemConfig, "findOneAndUpdate").mockImplementationOnce(((
      ...args: Parameters<typeof SystemConfig.findOneAndUpdate>
    ) => {
      vi.mocked(SystemConfig.findOneAndUpdate).mockRestore();
      return (async () => {
        await updateLlmSettings({
          llm: {
            kind: "openai-compatible",
            baseUrl: "https://gateway-b.example.com/v1",
            apiKey: "sk-窓口Bのキー",
          },
        });
        return originalFindOneAndUpdate(...args);
      })();
    }) as unknown as typeof SystemConfig.findOneAndUpdate);

    // 検証: X の保存は競合として断られる
    await expect(
      updateLlmSettings({
        llm: {
          kind: "openai-compatible",
          baseUrl: "https://gateway-a.example.com/v1",
        },
      })
    ).rejects.toBeInstanceOf(LlmSettingsConflictError);

    // 検証: B のキーを A へ送る組み合わせにはならず、Y の保存がそのまま残る
    await expect(getLlmConnection()).resolves.toMatchObject({
      baseURL: "https://gateway-b.example.com/v1",
      apiKey: "sk-窓口Bのキー",
    });
  });
});

describe("埋め込みの保存先（モデルとコレクション名）", () => {
  /** テーマの ID（24 桁の 16 進数） */
  const themeId = "65a1b2c3d4e5f60718293a4b";

  /** ChromaDB のコレクション名の決まり（3〜63 文字、英数字で始まり英数字で終わる、使えるのは英数字・「.」「_」「-」） */
  const isValidChromaName = (name: string) =>
    name.length >= 3 &&
    name.length <= 63 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*[A-Za-z0-9]$/.test(name) &&
    !name.includes("..");

  /** OpenAI 互換の接続先に、埋め込みのモデルを登録する */
  const registerGateway = async (baseUrl: string, model: string) => {
    await updateLlmSettings({
      llm: { kind: "openai-compatible", baseUrl, apiKey: "sk-窓口のキー" },
      embedding: { useLlmConnection: true, model },
    });
  };

  it("OpenRouter では、以前の版と同じコレクション名にする", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-テスト用のキー" },
    });

    await expect(
      resolveEmbeddingTarget(themeId, "openai/text-embedding-3-small")
    ).resolves.toEqual({
      model: "openai/text-embedding-3-small",
      collectionName: `${themeId}_openai_text-embedding-3-small`,
    });
  });

  it("OpenRouter では、選べるモデルの一覧に無いモデルの指定を断る", async () => {
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-テスト用のキー" },
    });

    await expect(
      resolveEmbeddingTarget(themeId, null, "社内-埋め込みモデル")
    ).rejects.toBeInstanceOf(EmbeddingModelNotAllowedError);
    // 対照: 一覧にあるモデルの指定は受け付ける
    await expect(
      resolveEmbeddingTarget(themeId, null, "openai/text-embedding-3-large")
    ).resolves.toMatchObject({ model: "openai/text-embedding-3-large" });
  });

  it("OpenRouter 以外では、登録したモデルの指定を受け付け（検索・クラスタリングの画面が送る）、別のモデルは断る", async () => {
    await registerGateway(
      "https://llm-gateway.example.com/v1",
      "embedding-deploy-01"
    );

    await expect(
      resolveEmbeddingTarget(themeId, null, "embedding-deploy-01")
    ).resolves.toMatchObject({ model: "embedding-deploy-01" });
    await expect(
      resolveEmbeddingTarget(themeId, null, "openai/text-embedding-3-small")
    ).rejects.toBeInstanceOf(EmbeddingModelNotAllowedError);
  });

  it("OpenRouter 以外では、同じモデル名でも接続先が違えば別のコレクションにする（作り直しを生成済みとして飛ばさないため）", async () => {
    await registerGateway(
      "https://gateway-a.example.com/v1",
      "embedding-deploy-01"
    );
    const onA = await resolveEmbeddingTarget(themeId, null);
    await registerGateway(
      "https://gateway-b.example.com/v1",
      "embedding-deploy-01"
    );
    const onB = await resolveEmbeddingTarget(themeId, null);

    expect(onA.collectionName).not.toBe(onB.collectionName);
    expect(isValidChromaName(onA.collectionName)).toBe(true);
    expect(onA.collectionName.startsWith(`${themeId}_`)).toBe(true);
  });

  it("OpenRouter 以外では、ChromaDB に使えない文字だけが違うモデル名を、別のコレクションにする", async () => {
    await registerGateway(
      "http://ollama.internal:11434/v1",
      "nomic-embed-text:latest"
    );
    const withColon = await resolveEmbeddingTarget(themeId, null);
    await registerGateway(
      "http://ollama.internal:11434/v1",
      "nomic-embed-text_latest"
    );
    const withUnderscore = await resolveEmbeddingTarget(themeId, null);

    expect(withColon.collectionName).not.toBe(withUnderscore.collectionName);
    expect(isValidChromaName(withColon.collectionName)).toBe(true);
  });

  it("OpenRouter 以外で長いモデル名でも、ChromaDB の名前の長さに収める", async () => {
    await registerGateway(
      "https://my-resource.openai.azure.com",
      "とても長い名前の埋め込みのデプロイ-text-embedding-3-large-2026-12-23-production"
    );

    const { collectionName } = await resolveEmbeddingTarget(themeId, null);
    expect(isValidChromaName(collectionName)).toBe(true);
  });
});

describe("暗号化の鍵が変わって、保存済みのキーを復号できないとき", () => {
  /** 前の暗号化の鍵（変わる前） */
  const OLD_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString("base64");

  /** 前の鍵でキーを保存し、そのあと鍵を今のものに戻す */
  const saveWithOldEncryptionKey = async (
    update: Parameters<typeof updateLlmSettings>[0]
  ) => {
    process.env.SYSTEM_CONFIG_ENCRYPTION_KEY = OLD_ENCRYPTION_KEY;
    try {
      await updateLlmSettings(update);
    } finally {
      process.env.SYSTEM_CONFIG_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
      invalidateLlmSettingsCache();
    }
  };

  it("画面に出す設定は、キーがあるが読めないことを返す（エラーにしない）", async () => {
    await saveWithOldEncryptionKey({
      llm: { kind: "openrouter", apiKey: "sk-or-前の鍵で保存したキー" },
    });

    const display = await readLlmSettingsForDisplay();
    expect(display.llm).toMatchObject({
      hasApiKey: true,
      apiKeyUnreadable: true,
      apiKeyMasked: null,
    });
  });

  it("新しいキーを入れれば、LLM のキーを登録し直せる", async () => {
    await saveWithOldEncryptionKey({
      llm: { kind: "openrouter", apiKey: "sk-or-前の鍵で保存したキー" },
    });

    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-登録し直したキー" },
    });

    await expect(getLlmConnection()).resolves.toMatchObject({
      apiKey: "sk-or-登録し直したキー",
    });
    await expect(readLlmSettingsForDisplay()).resolves.toMatchObject({
      llm: { apiKeyUnreadable: false },
    });
  });

  it("埋め込みの別の接続先のキーも、新しいキーを入れれば登録し直せる", async () => {
    await saveWithOldEncryptionKey({
      llm: { kind: "openrouter", apiKey: "sk-or-前の鍵で保存したキー" },
      embedding: {
        useLlmConnection: false,
        kind: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-埋め込みの前のキー",
        model: "text-embedding-3-small",
      },
    });

    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-or-登録し直したキー" },
      embedding: {
        useLlmConnection: false,
        kind: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-埋め込みの新しいキー",
        model: "text-embedding-3-small",
      },
    });

    await expect(getEmbeddingConnection()).resolves.toMatchObject({
      apiKey: "sk-埋め込みの新しいキー",
    });
  });

  it("対照: 呼び出しに使うときは、読めないキーを無いものとせずエラーで止める", async () => {
    await saveWithOldEncryptionKey({
      llm: { kind: "openrouter", apiKey: "sk-or-前の鍵で保存したキー" },
    });

    await expect(getLlmConnection()).rejects.toThrow();
  });
});
