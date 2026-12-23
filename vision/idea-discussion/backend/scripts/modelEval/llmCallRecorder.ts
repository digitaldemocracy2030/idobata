/**
 * 検証中の OpenRouter 呼び出しの記録
 *
 * 目的: 候補モデルの比較（issue #268）で、LLM 呼び出しごとのトークン数・費用・所要時間を記録する。
 *       あわせて、検証対象外のステージの呼び出しを外部へ送らずに止める。
 * 仕組み: fetch を包んだ関数を返す。評価スクリプトは openai パッケージに fetch を使わせ
 *       （`openai/shims/web`）、globalThis.fetch をこの関数に差し替える。
 *       本体の llmService.ts は変更しない。
 * 注意: - 費用は OpenRouter の usage accounting（リクエストの usage.include）で応答に含めてもらう。
 *         応答に費用がなければ null を記録し、価格表からの推定値で埋めない。
 *       - BLOCKED_MODEL は実在しないモデル ID である。評価用テーマの「検証対象外のステージ」に
 *         このモデルを設定しておくと、ワーカーが副作用として起こす LLM 呼び出し
 *         （例: 重要論点生成のあとのリンキング）を、費用をかけずに止められる。
 */

/** 検証対象外のステージに設定する、送信を止めるためのモデル ID */
export const BLOCKED_MODEL = "model-eval/blocked";

/** OpenRouter の chat completions のパス */
const CHAT_COMPLETIONS_PATH = "/chat/completions";

/** 1回の LLM 呼び出しの記録 */
export interface LlmCallRecord {
  /** 呼び出し時点のラベル（例: "report/google-gemini-4-hydrogen"） */
  label: string;
  model: string;
  status: "ok" | "error" | "blocked";
  /** 失敗した応答の HTTP ステータス（ok / blocked と、通信そのものの失敗では null） */
  httpStatus: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  /** 応答の usage.cost（米ドル）。応答に含まれなければ null */
  costUsd: number | null;
  durationMs: number;
}

/** OpenRouter の chat completions の応答のうち、記録に使う部分 */
interface OpenRouterCompletionPayload {
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cost?: number;
  };
  error?: unknown;
  choices?: { error?: unknown }[];
}

/**
 * 呼び出しを記録する fetch を作る
 *
 * @param baseFetch - 実際に通信する fetch（テストでは偽物を渡す）
 * @returns fetch（globalThis.fetch に差し替える）、記録の配列、ラベルを切り替える関数
 */
export function createLlmCallRecorder(baseFetch: typeof fetch) {
  const records: LlmCallRecord[] = [];
  let label = "";

  const recordingFetch: typeof fetch = async (input, init) => {
    // 記録の対象（chat completions への POST）かを先に確かめ、対象外はそのまま通す
    const url = input instanceof Request ? input.url : String(input);
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    if (!url.endsWith(CHAT_COMPLETIONS_PATH) || method !== "POST") {
      return baseFetch(input, init);
    }
    // URL 文字列と init で呼ばれても、Request オブジェクトで呼ばれても、同じ形で扱う
    const request = new Request(input, init);

    const body: { model: string } & Record<string, unknown> = JSON.parse(
      await request.clone().text()
    );
    const startedAt = Date.now();
    const baseRecord = {
      label,
      model: body.model,
      promptTokens: null,
      completionTokens: null,
      costUsd: null,
    };
    /** 失敗を記録する（所要時間は記録した時点までを測る） */
    const recordError = (httpStatus: number | null) => {
      records.push({
        ...baseRecord,
        status: "error",
        httpStatus,
        durationMs: Date.now() - startedAt,
      });
    };

    if (body.model === BLOCKED_MODEL) {
      records.push({
        ...baseRecord,
        status: "blocked",
        httpStatus: null,
        durationMs: 0,
      });
      return new Response(
        JSON.stringify({
          error: { message: "検証対象外のステージの呼び出しを止めました" },
        }),
        { status: 400, headers: { "content-type": "application/json" } }
      );
    }

    // 本文を書き換えると長さが変わるため、元の content-length は外して fetch に計算させる
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    let response: Response;
    try {
      response = await baseFetch(request.url, {
        method: request.method,
        headers,
        signal: request.signal,
        body: JSON.stringify({ ...body, usage: { include: true } }),
      });
    } catch (error) {
      // 通信そのものの失敗も記録に残し、呼び出し元（openai パッケージ）には同じ例外を返す
      recordError(null);
      throw error;
    }

    if (!response.ok) {
      recordError(response.status);
      return response;
    }

    // 応答本文は openai パッケージも読むため、複製を読む。
    // 本文は生成が終わってから届くため、所要時間は読み終えた時点で測る
    let payload: OpenRouterCompletionPayload;
    try {
      payload = await response.clone().json();
    } catch (error) {
      recordError(response.status);
      throw error;
    }
    // OpenRouter は HTTP 200 のまま、本文や選択肢に error を入れて失敗を返すことがある
    if (
      payload.error !== undefined ||
      payload.choices?.some((choice) => choice.error !== undefined)
    ) {
      recordError(response.status);
      return response;
    }

    records.push({
      ...baseRecord,
      status: "ok",
      httpStatus: null,
      promptTokens: payload.usage?.prompt_tokens ?? null,
      completionTokens: payload.usage?.completion_tokens ?? null,
      costUsd: payload.usage?.cost ?? null,
      durationMs: Date.now() - startedAt,
    });
    return response;
  };

  return {
    fetch: recordingFetch,
    records,
    /** 以降の呼び出しに付けるラベルを切り替える */
    setLabel(nextLabel: string) {
      label = nextLabel;
    },
  };
}
