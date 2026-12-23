/**
 * GET /api/system-config/credit-status・usage のルートのテスト
 *
 * 目的: OpenRouter の APIキーが利用上限に達しているかを、管理画面にログインしている人が
 *       役割（admin・editor）にかかわらず取得できることを検証する（issue #255）。
 *       editor も AI の処理を実行するため、上限到達のバナーを見られる必要がある。
 *       利用額（usage）は admin だけが取得できることも検証する（issue #256）。
 * 前提: 実際の Express ルーターをマウントし、認証と OpenRouter への問い合わせはモックする。
 */
import express from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

const fixtures = vi.hoisted(() => ({
  adminToken: "admin-token",
  editorToken: "editor-token",
  adminUserId: "650000000000000000000a01",
  editorUserId: "650000000000000000000a02",
}));

vi.mock("../services/auth/authService.js", () => ({
  default: {
    verifyToken: vi.fn((token: string) => {
      if (token === fixtures.adminToken) return { id: fixtures.adminUserId };
      if (token === fixtures.editorToken) return { id: fixtures.editorUserId };
      throw new Error("トークンが無効です");
    }),
  },
}));
vi.mock("../models/AdminUser.js", () => ({
  default: {
    findById: vi.fn(async (id: string) => {
      if (id === fixtures.adminUserId) {
        return { _id: id, email: "soumu@example.co.jp", role: "admin" };
      }
      if (id === fixtures.editorUserId) {
        return { _id: id, email: "henshu@example.co.jp", role: "editor" };
      }
      return null;
    }),
  },
}));
// エラーの型（NotOpenRouterConnectionError）は本物を使う
vi.mock(
  "../services/openRouterKeyStatusService.js",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../services/openRouterKeyStatusService.js")
    >()),
    getOpenRouterCreditStatus: vi.fn(),
    getOpenRouterUsage: vi.fn(),
  })
);

import systemConfigRoutes from "../routes/systemConfigRoutes.js";
import { LlmApiKeyNotConfiguredError } from "../services/llmConnectionService.js";
import {
  getOpenRouterCreditStatus,
  getOpenRouterUsage,
} from "../services/openRouterKeyStatusService.js";

const createApp = () => {
  const app = express();
  app.use("/api/system-config", systemConfigRoutes);
  return app;
};

const getCreditStatus = async (authorization?: string) => {
  const req = request(await listenOnLoopback(createApp())).get(
    "/api/system-config/credit-status"
  );
  return authorization ? req.set("Authorization", authorization) : req;
};

beforeEach(() => {
  vi.clearAllMocks();
  // 前提: OpenRouter の APIキーの月間上限を使い切っている
  vi.mocked(getOpenRouterCreditStatus).mockResolvedValue({
    creditLimitReached: true,
  });
});

describe("GET /api/system-config/credit-status", () => {
  test("admin は上限の状態を取得できる", async () => {
    const res = await getCreditStatus(`Bearer ${fixtures.adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ creditLimitReached: true });
  });

  test("editor も上限の状態を取得できる", async () => {
    const res = await getCreditStatus(`Bearer ${fixtures.editorToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ creditLimitReached: true });
  });

  test("ログインしていない場合は 401 を返し、OpenRouter に問い合わせない", async () => {
    const res = await getCreditStatus();

    expect(res.status).toBe(401);
    expect(getOpenRouterCreditStatus).not.toHaveBeenCalled();
  });
});

describe("GET /api/system-config/usage", () => {
  /** 月 $20 の上限のうち、今月は $7.5 を使った状態 */
  const usage = {
    limitUsd: 20,
    limitRemainingUsd: 12.5,
    limitReset: "monthly" as const,
    usageMonthlyUsd: 7.5,
    nextResetAt: "2027-01-01T00:00:00.000Z",
  };

  const getUsage = async (authorization: string) =>
    request(await listenOnLoopback(createApp()))
      .get("/api/system-config/usage")
      .set("Authorization", authorization);

  test("admin は利用額・上限・次のリセット日時を取得できる", async () => {
    vi.mocked(getOpenRouterUsage).mockResolvedValue(usage);

    const res = await getUsage(`Bearer ${fixtures.adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(usage);
  });

  test("editor は利用額を取得できず 403 になり、OpenRouter に問い合わせない", async () => {
    const res = await getUsage(`Bearer ${fixtures.editorToken}`);

    expect(res.status).toBe(403);
    expect(getOpenRouterUsage).not.toHaveBeenCalled();
  });

  test("OpenRouter の APIキーが未設定なら、障害ではないため 404 と OPENROUTER_API_KEY_NOT_CONFIGURED を返す", async () => {
    // 前提: 導入直後で、システム設定に APIキーをまだ登録していない
    vi.mocked(getOpenRouterUsage).mockRejectedValue(
      new LlmApiKeyNotConfiguredError("LLM")
    );

    const res = await getUsage(`Bearer ${fixtures.adminToken}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("OPENROUTER_API_KEY_NOT_CONFIGURED");
    // 検証: 画面にそのまま出す案内（「API キー」の表記はほかの画面とそろえる）
    expect(res.body.message).toBe(
      "LLM の API キーが設定されていません。システム設定で登録してください。"
    );
  });

  test("OpenRouter から取得できない場合は 502 を返す", async () => {
    // 前提: OpenRouter が応答しない
    vi.mocked(getOpenRouterUsage).mockRejectedValue(
      new Error("OpenRouter が応答しません")
    );

    const res = await getUsage(`Bearer ${fixtures.adminToken}`);

    expect(res.status).toBe(502);
  });
});
