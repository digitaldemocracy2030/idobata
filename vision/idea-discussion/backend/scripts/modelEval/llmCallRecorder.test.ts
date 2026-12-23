/**
 * llmCallRecorder のテスト
 *
 * 目的: 検証中の OpenRouter 呼び出しを1件ずつ記録できること、
 *       検証対象外のステージの呼び出しを外部へ送らずに止められることを確かめる。
 * 前提: 実際の OpenRouter には接続せず、fetch を差し替えた偽物で応答を返す。
 */
import { describe, expect, it } from "vitest";
import { BLOCKED_MODEL, createLlmCallRecorder } from "./llmCallRecorder.js";

const CHAT_COMPLETIONS_URL = "https://openrouter.ai/api/v1/chat/completions";

/** OpenRouter の chat completions の成功応答を模した Response を作る */
function buildCompletionResponse(usage: Record<string, number>): Response {
  return new Response(
    JSON.stringify({
      id: "gen-001",
      choices: [{ message: { role: "assistant", content: "回答です" } }],
      usage,
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

/** 受け取ったリクエストを記録し、決まった応答を返す偽の fetch を作る */
function createFakeFetch(response: () => Response) {
  const sentBodies: unknown[] = [];
  const fakeFetch: typeof fetch = async (_input, init) => {
    sentBodies.push(JSON.parse(String(init?.body)));
    return response();
  };
  return { fakeFetch, sentBodies };
}

/** chat completions へのリクエストの init を作る */
function buildRequestInit(model: string): RequestInit {
  return {
    method: "POST",
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: "バスの本数を増やしたい" }],
    }),
  };
}

describe("createLlmCallRecorder", () => {
  it("呼び出しごとに、ラベル・モデル・トークン数・費用を記録する", async () => {
    const { fakeFetch } = createFakeFetch(() =>
      buildCompletionResponse({
        prompt_tokens: 1200,
        completion_tokens: 300,
        cost: 0.0042,
      })
    );
    const recorder = createLlmCallRecorder(fakeFetch);

    recorder.setLabel("report/google-gemini-4-hydrogen");
    await recorder.fetch(
      CHAT_COMPLETIONS_URL,
      buildRequestInit("google/gemini-4-hydrogen")
    );

    expect(recorder.records).toEqual([
      expect.objectContaining({
        label: "report/google-gemini-4-hydrogen",
        model: "google/gemini-4-hydrogen",
        status: "ok",
        promptTokens: 1200,
        completionTokens: 300,
        costUsd: 0.0042,
      }),
    ]);
  });

  it("費用が応答に含まれるよう、リクエストに usage.include を付けて送る", async () => {
    const { fakeFetch, sentBodies } = createFakeFetch(() =>
      buildCompletionResponse({ prompt_tokens: 1, completion_tokens: 1 })
    );
    const recorder = createLlmCallRecorder(fakeFetch);

    await recorder.fetch(
      CHAT_COMPLETIONS_URL,
      buildRequestInit("anthropic/claude-haiku-5.5")
    );

    expect(sentBodies[0]).toEqual(
      expect.objectContaining({
        model: "anthropic/claude-haiku-5.5",
        usage: { include: true },
      })
    );
  });

  it("応答に費用が含まれない場合は、費用を null として記録する（推定値で埋めない）", async () => {
    const { fakeFetch } = createFakeFetch(() =>
      buildCompletionResponse({ prompt_tokens: 10, completion_tokens: 5 })
    );
    const recorder = createLlmCallRecorder(fakeFetch);

    await recorder.fetch(
      CHAT_COMPLETIONS_URL,
      buildRequestInit("openai/gpt-6-luna")
    );

    expect(recorder.records[0].costUsd).toBeNull();
  });

  it("検証対象外を示すモデルへの呼び出しは送らずにエラー応答を返し、blocked として記録する", async () => {
    const { fakeFetch, sentBodies } = createFakeFetch(() =>
      buildCompletionResponse({ prompt_tokens: 1, completion_tokens: 1 })
    );
    const recorder = createLlmCallRecorder(fakeFetch);

    const response = await recorder.fetch(
      CHAT_COMPLETIONS_URL,
      buildRequestInit(BLOCKED_MODEL)
    );

    // 外部へは1件も送られていない
    expect(sentBodies).toHaveLength(0);
    expect(response.ok).toBe(false);
    expect(recorder.records).toEqual([
      expect.objectContaining({ model: BLOCKED_MODEL, status: "blocked" }),
    ]);
  });

  it("送ったモデルが通常のものなら、偽の fetch に届く（止める処理が通常の呼び出しを妨げない）", async () => {
    const { fakeFetch, sentBodies } = createFakeFetch(() =>
      buildCompletionResponse({ prompt_tokens: 1, completion_tokens: 1 })
    );
    const recorder = createLlmCallRecorder(fakeFetch);

    await recorder.fetch(
      CHAT_COMPLETIONS_URL,
      buildRequestInit("google/gemini-3.1-flash-lite")
    );

    expect(sentBodies).toHaveLength(1);
  });

  it("エラー応答はステータスコードとともに error として記録し、応答はそのまま返す", async () => {
    const { fakeFetch } = createFakeFetch(
      () =>
        new Response(JSON.stringify({ error: { message: "rate limited" } }), {
          status: 429,
        })
    );
    const recorder = createLlmCallRecorder(fakeFetch);

    const response = await recorder.fetch(
      CHAT_COMPLETIONS_URL,
      buildRequestInit("openai/gpt-6.1-terra")
    );

    expect(response.status).toBe(429);
    expect(recorder.records).toEqual([
      expect.objectContaining({
        model: "openai/gpt-6.1-terra",
        status: "error",
        httpStatus: 429,
      }),
    ]);
  });

  it("本文を書き換えるため、元の content-length ヘッダーを外して送る", async () => {
    const sentHeaders: Headers[] = [];
    const fakeFetch: typeof fetch = async (_input, init) => {
      sentHeaders.push(new Headers(init?.headers));
      return buildCompletionResponse({
        prompt_tokens: 1,
        completion_tokens: 1,
      });
    };
    const recorder = createLlmCallRecorder(fakeFetch);
    const init = buildRequestInit("google/gemini-3.1-flash-lite");

    await recorder.fetch(CHAT_COMPLETIONS_URL, {
      ...init,
      headers: {
        "content-type": "application/json",
        "content-length": String(String(init.body).length),
      },
    });

    // 本文の長さが変わるため、古い長さを送ると通信が失敗する
    expect(sentHeaders[0].has("content-length")).toBe(false);
    expect(sentHeaders[0].get("content-type")).toBe("application/json");
  });

  it("通信そのものが失敗した場合は error として記録し、例外をそのまま投げる", async () => {
    const fakeFetch: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    const recorder = createLlmCallRecorder(fakeFetch);

    await expect(
      recorder.fetch(
        CHAT_COMPLETIONS_URL,
        buildRequestInit("google/gemini-3.1-flash-lite")
      )
    ).rejects.toThrow("fetch failed");
    expect(recorder.records).toEqual([
      expect.objectContaining({ status: "error", httpStatus: null }),
    ]);
  });

  it("HTTP 200 でも本文に error がある応答は、error として記録する", async () => {
    const { fakeFetch } = createFakeFetch(
      () =>
        new Response(
          JSON.stringify({ error: { code: 502, message: "provider error" } }),
          { status: 200 }
        )
    );
    const recorder = createLlmCallRecorder(fakeFetch);

    await recorder.fetch(
      CHAT_COMPLETIONS_URL,
      buildRequestInit("google/gemini-3.8-flash")
    );

    expect(recorder.records).toEqual([
      expect.objectContaining({ status: "error", httpStatus: 200 }),
    ]);
  });

  it("応答本文を読む途中で失敗した場合は error として記録し、例外をそのまま投げる", async () => {
    // 前提: ヘッダー（HTTP 200）は届いたが、本文が JSON として読めない
    const { fakeFetch } = createFakeFetch(
      () => new Response("途中で切れた本文", { status: 200 })
    );
    const recorder = createLlmCallRecorder(fakeFetch);

    await expect(
      recorder.fetch(
        CHAT_COMPLETIONS_URL,
        buildRequestInit("google/gemini-3.8-flash")
      )
    ).rejects.toThrow();
    expect(recorder.records).toEqual([
      expect.objectContaining({ status: "error", httpStatus: 200 }),
    ]);
  });

  it("Request オブジェクトで渡された呼び出しも、送信を止める判定と記録の対象にする", async () => {
    const { fakeFetch, sentBodies } = createFakeFetch(() =>
      buildCompletionResponse({ prompt_tokens: 1, completion_tokens: 1 })
    );
    const recorder = createLlmCallRecorder(fakeFetch);

    await recorder.fetch(
      new Request(CHAT_COMPLETIONS_URL, buildRequestInit(BLOCKED_MODEL))
    );

    expect(sentBodies).toHaveLength(0);
    expect(recorder.records).toEqual([
      expect.objectContaining({ model: BLOCKED_MODEL, status: "blocked" }),
    ]);
  });

  it("所要時間には、応答本文を受け取り終えるまでの時間を含める", async () => {
    // 前提: ヘッダーはすぐ届き、本文（生成結果）は 50 ミリ秒後に届く
    const bodyDelayMs = 50;
    const fakeFetch: typeof fetch = async () => {
      const body = new ReadableStream({
        async start(controller) {
          await new Promise((resolve) => setTimeout(resolve, bodyDelayMs));
          controller.enqueue(
            new TextEncoder().encode(
              JSON.stringify({
                usage: { prompt_tokens: 1, completion_tokens: 1 },
              })
            )
          );
          controller.close();
        },
      });
      return new Response(body, { status: 200 });
    };
    const recorder = createLlmCallRecorder(fakeFetch);

    await recorder.fetch(
      CHAT_COMPLETIONS_URL,
      buildRequestInit("google/gemini-3.8-flash")
    );

    // タイマーの誤差を見込んで、少し短い値と比べる
    expect(recorder.records[0].durationMs).toBeGreaterThanOrEqual(
      bodyDelayMs - 10
    );
  });

  it("chat completions 以外への通信は記録せずにそのまま通す", async () => {
    const { fakeFetch, sentBodies } = createFakeFetch(
      () => new Response("{}", { status: 200 })
    );
    const recorder = createLlmCallRecorder(fakeFetch);

    await recorder.fetch("https://openrouter.ai/api/v1/key", {
      method: "GET",
      body: JSON.stringify({}),
    });

    expect(sentBodies).toHaveLength(1);
    expect(recorder.records).toHaveLength(0);
  });
});
