/**
 * テーマのインポート API が受け取れるボディの大きさのテスト（issue #273）
 *
 * 目的: 参考資料の合計の上限（MAX_THEME_DOCUMENT_TOTAL_CHARS、100万字）を引き上げても、
 *       上限いっぱいの参考資料と、意見などほかのデータを含むエクスポートファイルを取り込めることを検証する。
 *       日本語は UTF-8 で1文字3バイトのため、100万字の資料だけで約3MB になる。
 * 前提: 実際のルーター（ボディパーサーを含む）を使い、コントローラーは到達したことだけを返すモックにする。
 */
import express from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

const fixtures = vi.hoisted(() => ({
  // トークンは Authorization ヘッダに載せるため ASCII にする
  adminToken: "token-of-general-affairs-admin",
  adminUserId: "650000000000000000000010",
}));

const respondAccepted = vi.hoisted(
  () => () =>
    vi.fn((_req, res) => {
      res.status(202).json({ message: "コントローラーまで到達しました" });
    })
);

vi.mock("../controllers/themeExportController.js", () => ({
  exportTheme: respondAccepted(),
  importTheme: respondAccepted(),
}));
vi.mock("../controllers/themeController.js", () => ({
  createTheme: respondAccepted(),
  deleteTheme: respondAccepted(),
  emergencyUpdatePipelineConfig: respondAccepted(),
  getThemeModelSettings: respondAccepted(),
  getAllThemes: respondAccepted(),
  getDefaultPrompt: respondAccepted(),
  getPipelineDefaults: respondAccepted(),
  getThemeById: respondAccepted(),
  getThemeDetail: respondAccepted(),
  updateTheme: respondAccepted(),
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
      email: "soumu@example.co.jp",
      role: "admin",
    })),
  },
}));

import { MAX_THEME_DOCUMENT_TOTAL_CHARS } from "../constants/themeDocuments.js";
import { importTheme } from "../controllers/themeExportController.js";
import themeRoutes from "../routes/themeRoutes.js";

/** server.ts と同じパスにルーターをマウントしたアプリを作る */
const createApp = () => {
  const app = express();
  app.use("/api/themes", themeRoutes);
  return app;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/themes/import のボディの大きさ", () => {
  test("上限いっぱい（100万字）の参考資料と、約7.5MB の意見を含むファイルを取り込める", async () => {
    // 前提: 参考資料の上限を引き上げる前（10万字）でも、資料以外のデータに約10MB を使えていた
    const exportFile = {
      themeDocuments: [
        {
          fileName: "制度要領.pdf",
          text: "支".repeat(MAX_THEME_DOCUMENT_TOTAL_CHARS),
        },
      ],
      opinions: Array.from({ length: 7_500 }, (_, index) => ({
        content: `在宅勤務の日数を増やしてほしいという意見その${index + 1}。${"あ".repeat(320)}`,
      })),
    };

    const res = await request(await listenOnLoopback(createApp()))
      .post("/api/themes/import")
      .set("Authorization", `Bearer ${fixtures.adminToken}`)
      .send(exportFile);

    expect(res.status).toBe(202);
    expect(importTheme).toHaveBeenCalledTimes(1);
  });
});
