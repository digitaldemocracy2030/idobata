/**
 * systemConfigController のユニットテスト
 *
 * 目的: 利用上限の状態（getCreditStatus）の応答を検証する。
 * 注意: 接続先の設定の取得・更新・削除・モデルの一覧は、本物の DB で
 *       tests/integration/systemConfig.test.ts が確かめる（Issue #552）。
 */
import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

// エラーの型（NotOpenRouterConnectionError）は本物を使う
vi.mock(
  "../services/openRouterKeyStatusService.js",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../services/openRouterKeyStatusService.js")
    >()),
    getOpenRouterCreditStatus: vi.fn(),
  })
);

import { getCreditStatus } from "../controllers/systemConfigController.js";
import {
  NotOpenRouterConnectionError,
  getOpenRouterCreditStatus,
} from "../services/openRouterKeyStatusService.js";

/** モックReqを生成するヘルパー */
const createMockReq = (): Request => ({ body: {} }) as unknown as Request;

/** モックResを生成するヘルパー */
const createMockRes = (): Response =>
  ({
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  }) as unknown as Response;

describe("getCreditStatus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("OpenRouter の APIキーが上限に達しているかを 200 で返すこと", async () => {
    // 前提: OpenRouter の APIキーの月間上限を使い切っている
    vi.mocked(getOpenRouterCreditStatus).mockResolvedValue({
      creditLimitReached: true,
    });
    const res = createMockRes();

    await getCreditStatus(createMockReq(), res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ creditLimitReached: true });
  });

  it("LLM の接続先が OpenRouter でなければ、上限に達していない（false）を 200 で返すこと", async () => {
    // 前提: 社内の OpenAI 互換の窓口を使っている（Issue #552）
    vi.mocked(getOpenRouterCreditStatus).mockRejectedValue(
      new NotOpenRouterConnectionError()
    );
    const res = createMockRes();

    await getCreditStatus(createMockReq(), res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ creditLimitReached: false });
  });

  it("OpenRouter から状態を取得できない場合は 502 を返すこと", async () => {
    // 前提: OpenRouter が応答しない
    vi.mocked(getOpenRouterCreditStatus).mockRejectedValue(
      new Error("OpenRouter が応答しません")
    );
    const res = createMockRes();

    await getCreditStatus(createMockReq(), res);

    expect(res.status).toHaveBeenCalledWith(502);
  });
});
