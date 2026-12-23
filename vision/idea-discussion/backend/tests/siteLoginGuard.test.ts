/**
 * ポータルのログイン必須ガード（middleware/siteLoginGuard.ts）のテスト
 *
 * 目的: サイト設定でログイン必須（requireLogin）を ON にしたとき、
 *       /api と Socket.IO の接続が、有効なトークンを持つアカウントだけに許されることを検証する。
 * 前提: SiteConfig・AdminUser モデルと JWT の検証（authService.verifyToken）はモックする。
 *       ガードは server.ts と同じく /api にマウントし、その後ろに参加者向けの API を置く。
 */
import express from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

const fixtures = vi.hoisted(() => ({
  // トークンは Authorization ヘッダに載せるため ASCII にする
  viewerToken: "token-of-portal-viewer",
  deletedUserToken: "token-of-deleted-account",
  viewerId: "650000000000000000000013",
  deletedUserId: "650000000000000000000099",
}));

const mocks = vi.hoisted(() => ({
  // テストごとに、保存済みのサイト設定（null は未作成）を差し替える
  siteConfigFindOne: vi.fn(),
}));

vi.mock("../models/SiteConfig.js", () => ({
  default: { findOne: mocks.siteConfigFindOne },
}));
vi.mock("../models/AdminUser.js", () => ({
  default: {
    findById: vi.fn(async (id: string) =>
      id === fixtures.viewerId
        ? {
            _id: id,
            email: "participants@training.invalid",
            role: "viewer",
          }
        : null
    ),
  },
}));
vi.mock("../services/auth/authService.js", () => ({
  default: {
    verifyToken: vi.fn((token: string) => {
      if (token === fixtures.viewerToken) return { id: fixtures.viewerId };
      if (token === fixtures.deletedUserToken) {
        return { id: fixtures.deletedUserId };
      }
      throw new Error("トークンが無効です");
    }),
  },
}));

import {
  requireSiteLogin,
  socketSiteLoginGuard,
} from "../middleware/siteLoginGuard.js";

/** 参加者向けの API に到達したときに返す本文 */
const reachedMessage = "参加者向けの API に到達しました";

const app = express();
app.use("/api", requireSiteLogin);
app.get("/api/themes", (_req, res) => {
  res.status(200).json({ message: reachedMessage });
});
app.post("/api/auth/login", (_req, res) => {
  res.status(200).json({ message: "ログイン処理に到達しました" });
});
app.get("/api/site-config", (_req, res) => {
  res.status(200).json({ message: "サイト設定の取得に到達しました" });
});
app.put("/api/site-config", (_req, res) => {
  res.status(200).json({ message: "サイト設定の更新に到達しました" });
});

/** サイト設定のログイン必須を指定した状態にする */
const setRequireLogin = (requireLogin: boolean) => {
  mocks.siteConfigFindOne.mockResolvedValue({
    title: "社内研修 意見交換の場",
    requireLogin,
  });
};

/** Socket.IO の接続を、指定したトークンで試み、ガードが next に渡した値を返す */
const connectSocket = async (token?: unknown): Promise<Error | undefined> => {
  const socket = { handshake: { auth: token === undefined ? {} : { token } } };
  return new Promise((resolve) => {
    socketSiteLoginGuard(socket, (error?: Error) => resolve(error));
  });
};

describe("ポータルのログイン必須ガード（/api）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("ログイン必須が OFF のとき", () => {
    test("トークンなしで参加者向けの API を呼べること", async () => {
      setRequireLogin(false);

      const response = await request(await listenOnLoopback(app)).get(
        "/api/themes"
      );

      expect(response.status).toBe(200);
      expect(response.body.message).toBe(reachedMessage);
    });

    test("サイト設定がまだ作られていなければ、OFF として扱うこと", async () => {
      // 前提: SiteConfig の既定値は requireLogin: false
      mocks.siteConfigFindOne.mockResolvedValue(null);

      const response = await request(await listenOnLoopback(app)).get(
        "/api/themes"
      );

      expect(response.status).toBe(200);
    });
  });

  describe("ログイン必須が ON のとき", () => {
    beforeEach(() => {
      setRequireLogin(true);
    });

    test("トークンなしで参加者向けの API を呼ぶと 401 になること", async () => {
      const response = await request(await listenOnLoopback(app)).get(
        "/api/themes"
      );

      expect(response.status).toBe(401);
      expect(response.body.message).not.toBe(reachedMessage);
    });

    test("不正なトークンでは 401 になること", async () => {
      const response = await request(await listenOnLoopback(app))
        .get("/api/themes")
        .set("Authorization", "Bearer forged-token");

      expect(response.status).toBe(401);
    });

    test("削除済みのアカウントのトークンでは 401 になること", async () => {
      const response = await request(await listenOnLoopback(app))
        .get("/api/themes")
        .set("Authorization", `Bearer ${fixtures.deletedUserToken}`);

      expect(response.status).toBe(401);
    });

    test("有効なトークンがあれば、参加者向けの API を呼べること", async () => {
      const response = await request(await listenOnLoopback(app))
        .get("/api/themes")
        .set("Authorization", `Bearer ${fixtures.viewerToken}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe(reachedMessage);
    });

    test("ログイン API はトークンなしで呼べること", async () => {
      const response = await request(await listenOnLoopback(app)).post(
        "/api/auth/login"
      );

      expect(response.status).toBe(200);
    });

    test("ログイン前の画面が判定に使うサイト設定の取得は、トークンなしで呼べること", async () => {
      const response = await request(await listenOnLoopback(app)).get(
        "/api/site-config"
      );

      expect(response.status).toBe(200);
    });

    test("サイト設定の更新は、取得と違ってトークンなしでは 401 になること", async () => {
      const response = await request(await listenOnLoopback(app)).put(
        "/api/site-config"
      );

      expect(response.status).toBe(401);
    });
  });

  test("サイト設定を読めなければ 500 になり、API には到達しないこと", async () => {
    // 前提: 設定が分からないまま通すと、ログイン必須の設定をすり抜けてしまう
    mocks.siteConfigFindOne.mockRejectedValue(new Error("DB に接続できません"));

    const response = await request(await listenOnLoopback(app)).get(
      "/api/themes"
    );

    expect(response.status).toBe(500);
    expect(response.body.message).not.toBe(reachedMessage);
  });
});

describe("ポータルのログイン必須ガード（Socket.IO の接続）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("ログイン必須が OFF なら、トークンなしで接続できること", async () => {
    setRequireLogin(false);

    expect(await connectSocket()).toBeUndefined();
  });

  test("ログイン必須が ON なら、トークンなしの接続を unauthorized で拒否すること", async () => {
    setRequireLogin(true);

    expect((await connectSocket())?.message).toBe("unauthorized");
  });

  test("ログイン必須が ON でも、有効なトークンがあれば接続できること", async () => {
    setRequireLogin(true);

    expect(await connectSocket(fixtures.viewerToken)).toBeUndefined();
  });

  test("ログイン必須が ON なら、不正なトークンの接続を unauthorized で拒否すること", async () => {
    setRequireLogin(true);

    expect((await connectSocket("forged-token"))?.message).toBe("unauthorized");
  });

  test("サイト設定を読めなければ、接続を拒否すること", async () => {
    mocks.siteConfigFindOne.mockRejectedValue(new Error("DB に接続できません"));

    expect(await connectSocket(fixtures.viewerToken)).toBeInstanceOf(Error);
  });
});
