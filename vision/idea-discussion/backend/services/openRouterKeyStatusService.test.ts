/**
 * openRouterKeyStatusService のテスト
 *
 * 目的: OpenRouter の GET /api/v1/key の応答から、APIキーの利用上限に達しているかを判定できること（issue #255）と、
 *       管理画面のダッシュボードに出す利用額・上限・次のリセット日時を返せること（issue #256）を検証する。
 *       問い合わせに失敗したときのエラーに、APIキーが含まれないことも確かめる。
 * 前提: axios と LLM の接続先（llmConnectionService）はモックし、OpenRouter には実際に通信しない。
 */
import { inspect } from "node:util";
import axios from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("axios", () => ({ default: { get: vi.fn() } }));
vi.mock("./llmConnectionService.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./llmConnectionService.js")>();
  return {
    LlmApiKeyNotConfiguredError: actual.LlmApiKeyNotConfiguredError,
    getLlmConnection: vi.fn(),
    getLlmProviderKind: vi.fn(),
  };
});

import {
  LlmApiKeyNotConfiguredError,
  getLlmConnection,
  getLlmProviderKind,
} from "./llmConnectionService.js";
import {
  NotOpenRouterConnectionError,
  getOpenRouterCreditStatus,
  getOpenRouterUsage,
} from "./openRouterKeyStatusService.js";

/**
 * OpenRouter が返す GET /api/v1/key の応答本文を作る
 * 指定しない項目は、月 $20 の上限を設定したキーの値にする。
 */
const keyResponse = (data: Record<string, unknown>) => ({
  data: {
    data: {
      label: "sk-or-v1-いど...用",
      limit: 20,
      limit_remaining: 12.5,
      limit_reset: "monthly",
      usage: 31.2,
      usage_monthly: 7.5,
      ...data,
    },
  },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getLlmProviderKind).mockResolvedValue("openrouter");
  vi.mocked(getLlmConnection).mockResolvedValue({
    kind: "openrouter",
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: "sk-or-v1-いどばた本番用",
  });
});

describe("種類を確かめた後で接続先が変わったとき", () => {
  it("取得した接続先が OpenRouter でなければ、そのキーを OpenRouter へ送らない", async () => {
    // 前提: 種類を確かめたときは OpenRouter だったが、キーを取るまでに管理者が社内の窓口に変えた
    vi.mocked(getLlmProviderKind).mockResolvedValue("openrouter");
    vi.mocked(getLlmConnection).mockResolvedValue({
      kind: "openai-compatible",
      baseURL: "https://llm-gateway.example.com/v1",
      apiKey: "sk-社内の窓口のキー",
    });

    await expect(getOpenRouterCreditStatus()).rejects.toBeInstanceOf(
      NotOpenRouterConnectionError
    );
    await expect(getOpenRouterUsage()).rejects.toBeInstanceOf(
      NotOpenRouterConnectionError
    );
    // 検証: 別の接続先のキーを OpenRouter へ送らない
    expect(axios.get).not.toHaveBeenCalled();
  });

  it("対照: 取得した接続先も OpenRouter なら、そのキーで問い合わせる", async () => {
    vi.mocked(axios.get).mockResolvedValue(keyResponse({}));

    await getOpenRouterCreditStatus();

    expect(axios.get).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: { Authorization: "Bearer sk-or-v1-いどばた本番用" },
      })
    );
  });
});

describe("OpenRouter 以外の接続先（Issue #552）", () => {
  // 前提: LLM の接続先に、社内の OpenAI 互換の窓口を選んでいる
  beforeEach(() => {
    vi.mocked(getLlmProviderKind).mockResolvedValue("openai-compatible");
    vi.mocked(getLlmConnection).mockResolvedValue({
      kind: "openai-compatible",
      baseURL: "https://llm-gateway.example.com/v1",
      apiKey: "sk-社内の窓口のキー",
    });
  });

  it("上限の状態は、OpenRouter に問い合わせず NotOpenRouterConnectionError にする", async () => {
    await expect(getOpenRouterCreditStatus()).rejects.toBeInstanceOf(
      NotOpenRouterConnectionError
    );
    // 検証: ほかの接続先のキーを OpenRouter へ送らない
    expect(axios.get).not.toHaveBeenCalled();
  });

  it("利用額も、OpenRouter に問い合わせず NotOpenRouterConnectionError にする", async () => {
    await expect(getOpenRouterUsage()).rejects.toBeInstanceOf(
      NotOpenRouterConnectionError
    );
    expect(axios.get).not.toHaveBeenCalled();
  });

  it("その接続先のキーを削除した後も、キーが無いエラーではなく NotOpenRouterConnectionError にする", async () => {
    // 前提: OpenAI 互換の接続先のまま、管理画面で API キーを削除した
    vi.mocked(getLlmConnection).mockRejectedValue(
      new LlmApiKeyNotConfiguredError()
    );

    await expect(getOpenRouterCreditStatus()).rejects.toBeInstanceOf(
      NotOpenRouterConnectionError
    );
    await expect(getOpenRouterUsage()).rejects.toBeInstanceOf(
      NotOpenRouterConnectionError
    );
  });
});

describe("getOpenRouterCreditStatus", () => {
  it("設定済みの APIキーで OpenRouter の GET /api/v1/key を呼ぶ", async () => {
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: 20, limit_remaining: 12.5 })
    );

    await getOpenRouterCreditStatus();

    // 検証: OpenRouter が受け取るリクエストの URL と認証ヘッダー
    expect(axios.get).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/key",
      expect.objectContaining({
        headers: { Authorization: "Bearer sk-or-v1-いどばた本番用" },
      })
    );
  });

  it("残りの上限が 0 なら、上限に達していると判定する", async () => {
    // 前提: 月 $20 の上限をちょうど使い切った
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: 20, limit_remaining: 0 })
    );

    await expect(getOpenRouterCreditStatus()).resolves.toEqual({
      creditLimitReached: true,
    });
  });

  it("残りの上限が負なら、上限に達していると判定する", async () => {
    // 前提: 最後のリクエストで上限を少し超えた
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: 20, limit_remaining: -0.03 })
    );

    await expect(getOpenRouterCreditStatus()).resolves.toEqual({
      creditLimitReached: true,
    });
  });

  it("残りの上限が正なら、上限に達していないと判定する", async () => {
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: 20, limit_remaining: 12.5 })
    );

    await expect(getOpenRouterCreditStatus()).resolves.toEqual({
      creditLimitReached: false,
    });
  });

  it("上限が設定されていない（limit が null）なら、上限に達していないと判定する", async () => {
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: null, limit_remaining: null, limit_reset: null })
    );

    await expect(getOpenRouterCreditStatus()).resolves.toEqual({
      creditLimitReached: false,
    });
  });

  it("応答に limit_reset や usage_monthly が無くても、limit_remaining だけで判定できる", async () => {
    // 前提: 上限到達のバナーは limit_remaining だけを使うため、ほかの項目が欠けても判定を止めない
    vi.mocked(axios.get).mockResolvedValue({
      data: { data: { limit: 20, limit_remaining: 0, usage: 20 } },
    });

    await expect(getOpenRouterCreditStatus()).resolves.toEqual({
      creditLimitReached: true,
    });
  });

  it("応答に limit_remaining が数値でも null でもない場合は、判定せずエラーにする", async () => {
    // 前提: OpenRouter の応答の形が想定と違う
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: 20, limit_remaining: "残り12ドル" })
    );

    await expect(getOpenRouterCreditStatus()).rejects.toThrow();
  });
});

describe("getOpenRouterUsage", () => {
  /** 判定の基準にする現在時刻（日本時間 2026年12月9日 15:00 = UTC 同日 06:00） */
  const now = new Date("2026-12-09T06:00:00Z");

  it("月ごとにリセットされる上限なら、当月の利用額・上限・残りと、翌月1日 00:00 UTC のリセット日時を返す", async () => {
    // 前提: 月 $20 の上限のうち、今月は $7.5 を使った
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({
        limit: 20,
        limit_remaining: 12.5,
        limit_reset: "monthly",
        usage_monthly: 7.5,
      })
    );

    await expect(getOpenRouterUsage(now)).resolves.toEqual({
      limitUsd: 20,
      limitRemainingUsd: 12.5,
      limitReset: "monthly",
      usageMonthlyUsd: 7.5,
      nextResetAt: "2027-01-01T00:00:00.000Z",
    });
  });

  it("週ごとにリセットされる上限なら、次の月曜日 00:00 UTC をリセット日時にする", async () => {
    // 前提: 2026年12月9日（水）の時点。次の月曜日は12月14日
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({
        limit: 5,
        limit_remaining: 3,
        limit_reset: "weekly",
        usage_monthly: 4,
      })
    );

    const usage = await getOpenRouterUsage(now);

    expect(usage.nextResetAt).toBe("2026-12-14T00:00:00.000Z");
  });

  it("日ごとにリセットされる上限なら、翌日 00:00 UTC をリセット日時にする", async () => {
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({
        limit: 1,
        limit_remaining: 0.4,
        limit_reset: "daily",
        usage_monthly: 6,
      })
    );

    const usage = await getOpenRouterUsage(now);

    expect(usage.nextResetAt).toBe("2026-12-10T00:00:00.000Z");
  });

  it("上限が設定されていなければ、上限・残り・リセット日時を null で返す", async () => {
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({
        limit: null,
        limit_remaining: null,
        limit_reset: null,
        usage_monthly: 2.25,
      })
    );

    await expect(getOpenRouterUsage(now)).resolves.toEqual({
      limitUsd: null,
      limitRemainingUsd: null,
      limitReset: null,
      usageMonthlyUsd: 2.25,
      nextResetAt: null,
    });
  });

  it("リセット周期が想定外の値なら、判定せずエラーにする", async () => {
    // 前提: OpenRouter が新しいリセット周期を追加した
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({
        limit: 20,
        limit_remaining: 12.5,
        limit_reset: "yearly",
        usage_monthly: 7.5,
      })
    );

    await expect(getOpenRouterUsage(now)).rejects.toThrow();
  });
});

/**
 * 前提: axios のエラーは、送った Authorization ヘッダーを config と request に持つ。
 *       呼び出し元がエラーをそのままログに出すと、APIキーがログに残る。
 */
describe("OpenRouter への問い合わせに失敗したとき", () => {
  /** axios が投げるエラーの形（送ったヘッダーを config と request に持つ） */
  const axiosLikeError = (message: string) =>
    Object.assign(new Error(message), {
      isAxiosError: true,
      config: { headers: { Authorization: "Bearer sk-or-v1-いどばた本番用" } },
      request: { _header: "Authorization: Bearer sk-or-v1-いどばた本番用" },
    });

  it.each([
    ["キーが無効", "Request failed with status code 401"],
    ["接続できない", "connect ECONNREFUSED 127.0.0.1:443"],
  ])(
    "%sなら、理由だけを持ち、APIキーを含まないエラーにする",
    async (_label, reason) => {
      vi.mocked(axios.get).mockRejectedValue(axiosLikeError(reason));

      for (const request of [getOpenRouterCreditStatus, getOpenRouterUsage]) {
        const error = await request().catch((e: unknown) => e);

        expect(error).toBeInstanceOf(Error);
        const logged = inspect(error, { depth: 10, showHidden: true });
        expect(logged).toContain(reason);
        expect(logged).not.toContain("いどばた本番用");
      }
    }
  );
});
