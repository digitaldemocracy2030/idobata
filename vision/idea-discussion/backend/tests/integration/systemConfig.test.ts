/**
 * システム設定（LLM と埋め込みの接続先）の API の結合テスト（Issue #552）
 *
 * 目的: 管理画面で選ぶ接続先（OpenRouter・OpenAI 互換・Azure OpenAI）の保存・表示・削除と、
 *       モデルの一覧の取得を、本物の Express（app.ts）と MongoDB で確かめる。
 * 内容:
 *   - 管理者でない人（ログインしていない・editor）は、読むことも変えることもできない
 *   - API キーの全体は応答に出さず、末尾だけを見せる
 *   - 入力の誤り（URL・種類・形）は 400 で断り、何も保存しない
 *   - 接続先を変えるときは API キーを入れ直させる（保存済みのキーを別の送り先へ送らない）
 *   - モデルの一覧は、入れたキーか、同じ接続先に保存したキーでだけ取りに行く
 *   - OpenRouter でない接続先では、OpenRouter の利用額・上限を問い合わせない
 * 前提: モデルの一覧を返す OpenAI 互換のサーバーは、127.0.0.1 で動かす偽物を使う。
 */
import express, { type Express } from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { invalidateLlmSettingsCache } from "../../services/llmConnectionService.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import { listenOnLoopback } from "../helpers/loopbackServer.js";
import {
  api,
  clearDb,
  login,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
// API キーを暗号化して保存するための鍵（テスト用の固定値）
process.env.SYSTEM_CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
  "base64"
);
const { default: app } = (await import("../../app.js")) as { default: Express };

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  invalidateLlmSettingsCache();
});

/** 社内の OpenAI 互換の窓口に登録する API キー（HTTP のヘッダーに載せるので ASCII だけ） */
const GATEWAY_KEY = "sk-company-gateway-key-0123456789";

/**
 * モデルの一覧を返す OpenAI 互換の偽のサーバーを 127.0.0.1 で動かす
 * @returns 接続先の URL（…/v1）と、受け取った Authorization ヘッダーの記録
 */
const startFakeGateway = async (
  options: { status?: number; models?: string[] } = {}
) => {
  const receivedAuthorizations: string[] = [];
  const fake = express();
  fake.get("/v1/models", (req, res) => {
    receivedAuthorizations.push(req.headers.authorization ?? "");
    if (options.status && options.status !== 200) {
      res.status(options.status).json({ error: { message: "invalid key" } });
      return;
    }
    res.json({
      object: "list",
      data: (options.models ?? ["社内-標準モデル", "社内-上位モデル"]).map(
        (id) => ({ id, object: "model", created: 0, owned_by: "gateway" })
      ),
    });
  });
  const server = await listenOnLoopback(fake);
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("偽のサーバーの待ち受けのアドレスが取れない");
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    receivedAuthorizations,
  };
};

/** 社内の OpenAI 互換の窓口を、標準・上位・図表のモデルと一緒に登録する本文 */
const gatewaySettings = (baseUrl: string) => ({
  llm: { kind: "openai-compatible", baseUrl, apiKey: GATEWAY_KEY },
  models: {
    standard: "社内-標準モデル",
    pro: "社内-上位モデル",
    visual: "社内-図表モデル",
  },
  embedding: { useLlmConnection: true, model: "社内-埋め込みモデル" },
});

describe("管理者でない人は、システム設定を読むことも変えることもできない", () => {
  let editorAuth: string;
  let adminAuth: string;

  beforeEach(async () => {
    // 前提: 管理者が editor を作り、その editor でログインする
    adminAuth = await loginAsFirstAdmin(app);
    await (await api(app))
      .post("/api/auth/users")
      .set("Authorization", adminAuth)
      .send({
        name: "編集 次郎",
        email: "jiro@example.com",
        password: "editor password 123",
        role: "editor",
      })
      .expect(201);
    editorAuth = await login(app, "jiro@example.com", "editor password 123");
  });

  const requests = [
    [
      "GET /api/system-config",
      (r: Awaited<ReturnType<typeof api>>) => r.get("/api/system-config"),
    ],
    [
      "PUT /api/system-config",
      (r: Awaited<ReturnType<typeof api>>) =>
        r
          .put("/api/system-config")
          .send(gatewaySettings("https://llm-gateway.example.com/v1")),
    ],
    [
      "DELETE /api/system-config",
      (r: Awaited<ReturnType<typeof api>>) => r.delete("/api/system-config"),
    ],
    [
      "POST /api/system-config/models",
      (r: Awaited<ReturnType<typeof api>>) =>
        r.post("/api/system-config/models").send({
          target: "llm",
          kind: "openai-compatible",
          baseUrl: "https://llm-gateway.example.com/v1",
          apiKey: GATEWAY_KEY,
        }),
    ],
  ] as const;

  it.each(requests)(
    "%s は、ログインしていなければ 401",
    async (_name, send) => {
      expect((await send(await api(app))).status).toBe(401);
    }
  );

  it.each(requests)("%s は、editor なら 403", async (_name, send) => {
    const res = await send(await api(app)).set("Authorization", editorAuth);
    expect(res.status).toBe(403);
  });

  it("対照: 管理者は GET /api/system-config を読める", async () => {
    const res = await (await api(app))
      .get("/api/system-config")
      .set("Authorization", adminAuth);
    expect(res.status).toBe(200);
  });
});

describe("接続先の保存と表示", () => {
  let adminAuth: string;
  beforeEach(async () => {
    adminAuth = await loginAsFirstAdmin(app);
  });

  it("何も登録していなければ、OpenRouter でキーなしの状態を返す", async () => {
    const res = await (await api(app))
      .get("/api/system-config")
      .set("Authorization", adminAuth)
      .expect(200);

    expect(res.body.llm).toEqual({
      kind: "openrouter",
      baseUrl: null,
      hasApiKey: false,
      apiKeyUnreadable: false,
      apiKeyMasked: null,
    });
    expect(res.body.models).toEqual({
      standard: null,
      pro: null,
      visual: null,
    });
    expect(res.body.envImportedAt).toBeNull();
  });

  it("OpenAI 互換の窓口を登録すると、種類・URL・モデルを返し、キーは末尾だけを見せる", async () => {
    const put = await (await api(app))
      .put("/api/system-config")
      .set("Authorization", adminAuth)
      .send(gatewaySettings("https://llm-gateway.example.com/v1/"))
      .expect(200);
    const get = await (await api(app))
      .get("/api/system-config")
      .set("Authorization", adminAuth)
      .expect(200);

    for (const body of [put.body, get.body]) {
      expect(body.llm).toEqual({
        kind: "openai-compatible",
        // 末尾の / は除いて保存する
        baseUrl: "https://llm-gateway.example.com/v1",
        hasApiKey: true,
        apiKeyUnreadable: false,
        apiKeyMasked: "...6789",
      });
      expect(body.models).toEqual({
        standard: "社内-標準モデル",
        pro: "社内-上位モデル",
        visual: "社内-図表モデル",
      });
      expect(body.embedding).toMatchObject({
        useLlmConnection: true,
        model: "社内-埋め込みモデル",
      });
      // 検証: キーの全体は応答のどこにも出さない
      expect(JSON.stringify(body)).not.toContain(GATEWAY_KEY);
    }
  });

  it.each([
    [
      "http・https でない URL",
      {
        kind: "openai-compatible",
        baseUrl: "ftp://llm-gateway.example.com/v1",
        apiKey: GATEWAY_KEY,
      },
    ],
    [
      "URL が無い OpenAI 互換",
      { kind: "openai-compatible", apiKey: GATEWAY_KEY },
    ],
    [
      "知らない種類",
      {
        kind: "anthropic",
        baseUrl: "https://llm-gateway.example.com/v1",
        apiKey: GATEWAY_KEY,
      },
    ],
    ["文字列でないキー", { kind: "openrouter", apiKey: 12345 }],
  ])("%s は 400 で断り、何も保存しない", async (_name, llm) => {
    const res = await (await api(app))
      .put("/api/system-config")
      .set("Authorization", adminAuth)
      .send({ llm });
    expect(res.status).toBe(400);

    const get = await (await api(app))
      .get("/api/system-config")
      .set("Authorization", adminAuth)
      .expect(200);
    expect(get.body.llm.hasApiKey).toBe(false);
    expect(get.body.llm.kind).toBe("openrouter");
  });

  it("接続先を変えるのにキーを入れ直さなければ 400 で断り、元の設定のままにする", async () => {
    // 前提: OpenRouter のキーを登録している
    await (await api(app))
      .put("/api/system-config")
      .set("Authorization", adminAuth)
      .send({
        llm: { kind: "openrouter", apiKey: "sk-or-v1-いどばたの鍵-abcd" },
      })
      .expect(200);

    const res = await (await api(app))
      .put("/api/system-config")
      .set("Authorization", adminAuth)
      .send({
        llm: {
          kind: "openai-compatible",
          baseUrl: "https://llm-gateway.example.com/v1",
        },
      });

    expect(res.status).toBe(400);
    const get = await (await api(app))
      .get("/api/system-config")
      .set("Authorization", adminAuth)
      .expect(200);
    expect(get.body.llm).toMatchObject({
      kind: "openrouter",
      apiKeyMasked: "...abcd",
    });
  });

  it.each([
    ["初めてキーなしで保存する", "openrouter", undefined],
    [
      "URL を変えてキーを入れ直さない",
      "openai-compatible",
      "https://embedding.example.com/v1",
    ],
  ])(
    "埋め込みの接続先を、%s と断る文に「の」が重ならない（Issue #579）",
    async (_name, kind, baseUrl) => {
      const res = await (await api(app))
        .put("/api/system-config")
        .set("Authorization", adminAuth)
        .send({ embedding: { useLlmConnection: false, kind, baseUrl } });

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain("埋め込みの接続先");
    }
  );

  it("DELETE で LLM の API キーを消す", async () => {
    await (await api(app))
      .put("/api/system-config")
      .set("Authorization", adminAuth)
      .send({
        llm: { kind: "openrouter", apiKey: "sk-or-v1-いどばたの鍵-abcd" },
      })
      .expect(200);

    await (await api(app))
      .delete("/api/system-config")
      .set("Authorization", adminAuth)
      .expect(200);

    const get = await (await api(app))
      .get("/api/system-config")
      .set("Authorization", adminAuth)
      .expect(200);
    expect(get.body.llm.hasApiKey).toBe(false);
  });
});

describe("使われていない .env の LLM の設定の案内", () => {
  let adminAuth: string;
  const original = process.env.LLM_BASE_URL;
  beforeEach(async () => {
    adminAuth = await loginAsFirstAdmin(app);
  });
  afterEach(() => {
    if (original === undefined) {
      // biome-ignore lint/performance/noDelete: 環境変数を未設定に戻すには delete が要る
      delete process.env.LLM_BASE_URL;
    } else {
      process.env.LLM_BASE_URL = original;
    }
  });

  it(".env に LLM の設定が残っていれば、その名前を返す（値は返さない）", async () => {
    // 前提: v1.0 から更新し、.env に LLM_BASE_URL が残っている。設定はもう DB にある
    process.env.LLM_BASE_URL = "https://llm-gateway.example.com/v1";
    await (await api(app))
      .put("/api/system-config")
      .set("Authorization", adminAuth)
      .send({
        llm: { kind: "openrouter", apiKey: "sk-or-v1-いどばたの鍵-abcd" },
      })
      .expect(200);

    const res = await (await api(app))
      .get("/api/system-config")
      .set("Authorization", adminAuth)
      .expect(200);

    expect(res.body.unusedEnvNames).toContain("LLM_BASE_URL");
    expect(JSON.stringify(res.body)).not.toContain("llm-gateway.example.com");
  });

  it("DB に設定が無い（起動時の取り込みに失敗した）ときは、.env の名前を返さない（移行元を消させないため）", async () => {
    process.env.LLM_BASE_URL = "https://llm-gateway.example.com/v1";

    const res = await (await api(app))
      .get("/api/system-config")
      .set("Authorization", adminAuth)
      .expect(200);

    expect(res.body.unusedEnvNames).toEqual([]);
  });

  it("対照: .env に LLM の設定が無ければ、空の一覧を返す", async () => {
    // biome-ignore lint/performance/noDelete: 環境変数を未設定にするには delete が要る
    delete process.env.LLM_BASE_URL;

    const res = await (await api(app))
      .get("/api/system-config")
      .set("Authorization", adminAuth)
      .expect(200);

    expect(res.body.unusedEnvNames).not.toContain("LLM_BASE_URL");
  });
});

describe("POST /api/system-config/models（モデルの一覧の取得）", () => {
  let adminAuth: string;
  beforeEach(async () => {
    adminAuth = await loginAsFirstAdmin(app);
  });

  it("入れたキーで接続先に問い合わせ、モデルの ID の一覧を返す", async () => {
    const gateway = await startFakeGateway();

    const res = await (await api(app))
      .post("/api/system-config/models")
      .set("Authorization", adminAuth)
      .send({
        target: "llm",
        kind: "openai-compatible",
        baseUrl: gateway.baseUrl,
        apiKey: GATEWAY_KEY,
      })
      .expect(200);

    expect(res.body).toEqual({
      models: ["社内-上位モデル", "社内-標準モデル"],
    });
    expect(gateway.receivedAuthorizations).toEqual([`Bearer ${GATEWAY_KEY}`]);
  });

  it("キーを入れなくても、同じ接続先に保存したキーで問い合わせる", async () => {
    const gateway = await startFakeGateway();
    await (await api(app))
      .put("/api/system-config")
      .set("Authorization", adminAuth)
      .send(gatewaySettings(gateway.baseUrl))
      .expect(200);

    await (await api(app))
      .post("/api/system-config/models")
      .set("Authorization", adminAuth)
      .send({
        target: "llm",
        kind: "openai-compatible",
        baseUrl: gateway.baseUrl,
      })
      .expect(200);

    expect(gateway.receivedAuthorizations).toEqual([`Bearer ${GATEWAY_KEY}`]);
  });

  it("キーを入れず、保存したのと別の接続先なら、保存したキーを送らずに 400 で断る", async () => {
    // 前提: 社内の窓口のキーを保存している。別の（偽の）サーバーの一覧を、キーなしで取ろうとする
    const saved = await startFakeGateway();
    const other = await startFakeGateway();
    await (await api(app))
      .put("/api/system-config")
      .set("Authorization", adminAuth)
      .send(gatewaySettings(saved.baseUrl))
      .expect(200);

    const res = await (await api(app))
      .post("/api/system-config/models")
      .set("Authorization", adminAuth)
      .send({
        target: "llm",
        kind: "openai-compatible",
        baseUrl: other.baseUrl,
      });

    expect(res.status).toBe(400);
    expect(other.receivedAuthorizations).toEqual([]);
  });

  it("接続先がキーを断れば 502 を返し、応答にキーを出さない", async () => {
    const gateway = await startFakeGateway({ status: 401 });

    const res = await (await api(app))
      .post("/api/system-config/models")
      .set("Authorization", adminAuth)
      .send({
        target: "llm",
        kind: "openai-compatible",
        baseUrl: gateway.baseUrl,
        apiKey: GATEWAY_KEY,
      });

    expect(res.status).toBe(502);
    expect(res.body.message).toEqual(expect.any(String));
    expect(JSON.stringify(res.body)).not.toContain(GATEWAY_KEY);
  });

  it("入力の形が違えば（target が無い）、問い合わせずに 400 で断る", async () => {
    const gateway = await startFakeGateway();

    const res = await (await api(app))
      .post("/api/system-config/models")
      .set("Authorization", adminAuth)
      .send({
        kind: "openai-compatible",
        baseUrl: gateway.baseUrl,
        apiKey: GATEWAY_KEY,
      });

    expect(res.status).toBe(400);
    expect(gateway.receivedAuthorizations).toEqual([]);
  });
});

describe("OpenRouter でない接続先での、OpenRouter の利用額・上限", () => {
  let adminAuth: string;
  beforeEach(async () => {
    adminAuth = await loginAsFirstAdmin(app);
    await (await api(app))
      .put("/api/system-config")
      .set("Authorization", adminAuth)
      .send(gatewaySettings("https://llm-gateway.example.com/v1"))
      .expect(200);
  });

  it("上限の状態は、上限に達していない（バナーを出さない）として返す", async () => {
    const res = await (await api(app))
      .get("/api/system-config/credit-status")
      .set("Authorization", adminAuth)
      .expect(200);
    expect(res.body).toEqual({ creditLimitReached: false });
  });

  it("利用額は、当てはまらないことを 404 と LLM_PROVIDER_NOT_OPENROUTER で返す", async () => {
    const res = await (await api(app))
      .get("/api/system-config/usage")
      .set("Authorization", adminAuth);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("LLM_PROVIDER_NOT_OPENROUTER");
  });
});
