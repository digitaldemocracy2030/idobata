/**
 * apiClient.getUsage のテスト
 *
 * 目的: バックエンドが返したエラーの code（画面が分岐に使う）を、ApiError に入れることを検証する（Issue #552）。
 *       LLM の接続先が OpenRouter でないとき、利用額の API は 404 と LLM_PROVIDER_NOT_OPENROUTER を返す。
 * 前提: fetch はモックする。
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "./apiClient";
import { ApiErrorType } from "./apiError";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("apiClient.getUsage", () => {
  test("バックエンドが code を返したら、ApiError の code に入れること", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            message:
              "LLM の接続先が OpenRouter ではないため、OpenRouter の利用額はありません。",
            code: "LLM_PROVIDER_NOT_OPENROUTER",
          }),
          { status: 404 }
        )
      )
    );

    const error = (await apiClient.getUsage())._unsafeUnwrapErr();

    expect(error.type).toBe(ApiErrorType.NOT_FOUND);
    expect(error.code).toBe("LLM_PROVIDER_NOT_OPENROUTER");
  });

  test("バックエンドが code を返さなければ、code は undefined にすること", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ message: "失敗しました" }), {
          status: 502,
        })
      )
    );

    const error = (await apiClient.getUsage())._unsafeUnwrapErr();

    expect(error.code).toBeUndefined();
  });
});
