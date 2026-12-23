/**
 * 重要論点の散布図を返す管理者用 API のテスト（issue #301）
 *
 * 目的: 管理者だけが散布図を取得でき、記録の有無・テーマの有無に応じた応答を返すことを確かめる。
 * 対象: GET /api/themes/:themeId/questions/cluster-map
 * 前提: 実際の Express ルーター（themeQuestionRoutes）を server.ts と同じパスにマウントする。
 *       散布図の組み立て（getLatestClusterMap）は questionClusterMapService.test.ts で検証済みのため、
 *       ここではモックする。JWT の検証と管理者ユーザーの取得もモックする。
 */
import express from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

const fixtures = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  adminToken: "admin-token-of-town-office",
  adminUserId: "650000000000000000000100",
}));

const getLatestClusterMap = vi.hoisted(() => vi.fn());
vi.mock("../services/questionClusterMapService.js", () => ({
  getLatestClusterMap,
}));

vi.mock("../services/auth/authService.js", () => ({
  default: {
    verifyToken: vi.fn((token: string) => {
      if (token === fixtures.adminToken) return { id: fixtures.adminUserId };
      throw new Error("トークンが無効です");
    }),
  },
}));
vi.mock("../models/AdminUser.js", () => ({
  default: {
    findById: vi.fn(async () => ({
      _id: fixtures.adminUserId,
      email: "admin@example.com",
      role: "admin",
    })),
  },
}));

import themeQuestionRoutes from "../routes/themeQuestionRoutes.js";

const app = express();
app.use("/api/themes/:themeId/questions", themeQuestionRoutes);

const clusterMapPath = `/api/themes/${fixtures.themeId}/questions/cluster-map`;

/** サービスが返す散布図（本数の話題が論点になった） */
const CLUSTER_MAP = {
  createdAt: "2026-12-01T10:00:00.000Z",
  embeddingModel: "openai/text-embedding-3-small",
  threshold: { kind: "opinions", min: 3 },
  clusters: [
    {
      label: 0,
      problemCount: 3,
      writerCount: 3,
      question: {
        kind: "exists",
        id: "650000000000000000000011",
        questionText: "どうすれば、通院に使えるバスの便を保てるか？",
        tagLine: "通院に使えるバスの便",
        status: "draft",
      },
    },
  ],
  points: [{ x: 1, y: 2, label: 0, text: "バスの本数が少なく通院に困る。" }],
};

describe("GET /api/themes/:themeId/questions/cluster-map", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getLatestClusterMap.mockResolvedValue({ kind: "found", map: CLUSTER_MAP });
  });

  test("ログインしていない利用者には 401 を返し、散布図を組み立てない", async () => {
    const response = await request(await listenOnLoopback(app)).get(
      clusterMapPath
    );

    expect(response.status).toBe(401);
    expect(getLatestClusterMap).not.toHaveBeenCalled();
  });

  test("管理者には、テーマの最新の散布図を返す", async () => {
    const response = await request(await listenOnLoopback(app))
      .get(clusterMapPath)
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ clusterMap: CLUSTER_MAP });
    expect(getLatestClusterMap).toHaveBeenCalledWith(fixtures.themeId);
  });

  test("散布図の記録が無ければ、clusterMap を null で返す", async () => {
    getLatestClusterMap.mockResolvedValue({ kind: "found", map: null });

    const response = await request(await listenOnLoopback(app))
      .get(clusterMapPath)
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ clusterMap: null });
  });

  test("テーマが無ければ 404 を返す", async () => {
    getLatestClusterMap.mockResolvedValue({ kind: "themeNotFound" });

    const response = await request(await listenOnLoopback(app))
      .get(clusterMapPath)
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(404);
  });

  test("テーマ ID の形式が不正なら 400 を返す", async () => {
    const response = await request(await listenOnLoopback(app))
      .get("/api/themes/not-an-object-id/questions/cluster-map")
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(400);
    expect(getLatestClusterMap).not.toHaveBeenCalled();
  });
});
