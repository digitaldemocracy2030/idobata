/**
 * 最初の管理者の作成（POST /api/auth/initialize）に、セットアップ用トークンを求めること のテスト
 *
 * 目的: 最初の管理者は、サーバーの環境変数 ADMIN_BOOTSTRAP_TOKEN と同じ値を
 *       x-admin-bootstrap-token ヘッダーで送ったときだけ作れることを検証する。
 *       - ADMIN_BOOTSTRAP_TOKEN が空なら 403（作れない）
 *       - ヘッダーが無い・値が違うなら 401
 *       - 値が合っていても、管理者が既にいれば 403
 * 背景: 管理者が 0 人の間は誰でも最初の管理者を作れたため、運営者が管理者を作る前にサーバーが外から届くと、
 *       他の人が先に管理者になれた（本家 GHSA-m9mj-r35h-64cm）。
 * 前提: 実際の authRoutes を server.ts と同じパスにマウントする。DB（AdminUser）だけをモックし、
 *       管理者が作られたかは save が呼ばれたかで確かめる。
 */
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

const adminUserMock = vi.hoisted(() => {
  const save = vi.fn();
  const countDocuments = vi.fn();
  /** new AdminUser(fields) で作られた管理者の入力値 */
  const createdFields: unknown[] = [];
  class MockAdminUser {
    _id = "650000000000000000000099";
    constructor(fields: Record<string, unknown>) {
      Object.assign(this, fields);
      createdFields.push(fields);
    }
    save = save;
    static countDocuments = countDocuments;
  }
  return { MockAdminUser, save, countDocuments, createdFields };
});

vi.mock("../models/AdminUser.js", () => ({
  default: adminUserMock.MockAdminUser,
}));

const { default: authRoutes } = await import("../routes/authRoutes.js");

/** 運営者が .env に設定したセットアップ用トークン（ヘッダーに載せるため ASCII にする） */
const BOOTSTRAP_TOKEN = "bootstrap-token-of-training-office";

/** 研修事務局の最初の管理者 */
const firstAdmin = {
  name: "研修事務局 佐藤",
  email: "sato@example.co.jp",
  password: "十分に長い管理者のパスワード",
};

describe("POST /api/auth/initialize", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adminUserMock.createdFields.length = 0;
    adminUserMock.countDocuments.mockResolvedValue(0);
    adminUserMock.save.mockResolvedValue(undefined);
    vi.stubEnv("ADMIN_BOOTSTRAP_TOKEN", BOOTSTRAP_TOKEN);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const createApp = () => {
    const app = express();
    app.use("/api/auth", authRoutes);
    return app;
  };

  /** x-admin-bootstrap-token ヘッダーを付けて（token が undefined なら付けずに）最初の管理者の作成を呼ぶ */
  const initialize = async (token?: string) => {
    const req = request(await listenOnLoopback(createApp())).post(
      "/api/auth/initialize"
    );
    if (token !== undefined) {
      req.set("x-admin-bootstrap-token", token);
    }
    return req.send(firstAdmin);
  };

  it("トークンが合っていれば、最初の管理者を作る", async () => {
    const res = await initialize(BOOTSTRAP_TOKEN);

    expect(res.status).toBe(201);
    expect(adminUserMock.createdFields).toEqual([
      { ...firstAdmin, role: "admin" },
    ]);
    expect(adminUserMock.save).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["空文字", ""],
    ["未設定", undefined],
  ])(
    "ADMIN_BOOTSTRAP_TOKEN が%sなら、403 を返して作らない",
    async (_label, value) => {
      // undefined を渡すと、環境変数そのものを消す
      vi.stubEnv("ADMIN_BOOTSTRAP_TOKEN", value);

      // 空のトークンをそのまま送っても通らないこと
      const res = await initialize("");

      expect(res.status).toBe(403);
      expect(res.body.message).toContain("ADMIN_BOOTSTRAP_TOKEN");
      expect(adminUserMock.save).not.toHaveBeenCalled();
    }
  );

  it("ヘッダーが無ければ、401 を返して作らない", async () => {
    const res = await initialize();

    expect(res.status).toBe(401);
    expect(adminUserMock.save).not.toHaveBeenCalled();
  });

  it.each([
    ["同じ長さで中身の違うトークン", "bootstrap-token-of-training-officX"],
    ["長さの違うトークン", `${BOOTSTRAP_TOKEN}x`],
  ])("%sなら、401 を返して作らない", async (_label, token) => {
    const res = await initialize(token);

    expect(res.status).toBe(401);
    expect(adminUserMock.save).not.toHaveBeenCalled();
  });

  it("トークンが合っていても、管理者が既にいれば 403 を返して作らない", async () => {
    adminUserMock.countDocuments.mockResolvedValue(1);

    const res = await initialize(BOOTSTRAP_TOKEN);

    expect(res.status).toBe(403);
    expect(adminUserMock.save).not.toHaveBeenCalled();
  });
});
