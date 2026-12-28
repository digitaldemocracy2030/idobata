/**
 * 参加者の書き込み API が、テーマの状態（status）を確かめることのテスト（issue #245）
 *
 * 目的: draft・closed・archived のテーマや、存在しないテーマに、参加者が書き込めないことを検証する。
 *       あわせて、管理者の取り込みは draft・closed を許可し archived だけ拒否すること、
 *       課題・解決策の一覧とチャットの読み取りが、参加者に見せないテーマで 404 になることを検証する。
 * 対象: POST /api/themes/:themeId/chat/messages（active のみ受け付ける。存在しない・draft・archived は 404、closed は 409）
 *       POST /api/likes/:targetType/:targetId（対象からテーマをたどり、同じ判定をする）
 *       POST /api/themes/:themeId/import/generic（存在しない場合は 404、archived は 409。draft・closed は許可）
 *       GET /api/themes/:themeId/problems・solutions・chat/...（draft・archived は参加者に 404）
 * 前提: 実際の Express ルーターを server.ts と同じパスにマウントし、チャット・いいね・一覧のコントローラー、
 *       Mongoose モデル、JWT 検証はモックする。取り込みのコントローラーは実物を使う。
 *       コントローラーまで到達したかどうかは、モックが 200 を返すかどうかで判定する。
 */
import express from "express";
import { describe, expect, test, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

const fixtures = vi.hoisted(() => {
  const activeThemeId = "650000000000000000000001";
  const draftThemeId = "650000000000000000000002";
  const closedThemeId = "650000000000000000000003";
  const archivedThemeId = "650000000000000000000004";
  const missingThemeId = "650000000000000000000099";
  return {
    activeThemeId,
    draftThemeId,
    closedThemeId,
    archivedThemeId,
    missingThemeId,
    adminToken: "admin-token-of-hr-manager",
    adminUserId: "650000000000000000000100",
    themes: {
      [activeThemeId]: { status: "active" },
      [draftThemeId]: { status: "draft" },
      [closedThemeId]: { status: "closed" },
      [archivedThemeId]: { status: "archived" },
    } as Record<string, { status: string }>,
    // 対象 ID ごとの、属するテーマ ID
    targets: {
      "650000000000000000000011": { themeId: activeThemeId },
      "650000000000000000000012": { themeId: draftThemeId },
      "650000000000000000000013": { themeId: closedThemeId },
      "650000000000000000000014": { themeId: archivedThemeId },
      // テーマが存在しない（孤立した）対象
      "650000000000000000000015": { themeId: missingThemeId },
      // 公開中のテーマの、まだ公開していない下書きの論点（issue #272）
      "650000000000000000000016": { themeId: activeThemeId, status: "draft" },
      // 公開中のテーマの、管理者が取り下げた論点（issue #272）
      "650000000000000000000017": {
        themeId: activeThemeId,
        status: "withdrawn",
      },
    } as Record<string, { themeId: string; status?: string }>,
  };
});

const queryResolvingTo = (value: unknown) => {
  const query = {
    select: () => query,
    lean: () => query,
    // biome-ignore lint/suspicious/noThenProperty: Mongoose のクエリは thenable なので再現する
    then: (resolve: (value: unknown) => unknown) => resolve(value),
  };
  return query;
};

const respondOk = vi.hoisted(
  () => () =>
    vi.fn((_req, res) => {
      res.status(200).json({ message: "コントローラーまで到達しました" });
    })
);

vi.mock("../controllers/chatController.js", () => ({
  getAdminThreadsByTheme: respondOk(),
  getThreadByUserAndQuestion: respondOk(),
  getThreadByUserAndTheme: respondOk(),
  getThreadExtractionsByTheme: respondOk(),
  getAdminThreadMessagesByTheme: respondOk(),
  getThreadMessagesByTheme: respondOk(),
  handleNewMessageByTheme: respondOk(),
}));
vi.mock("../controllers/likeController.js", () => ({
  getLikeStatus: respondOk(),
  toggleLike: respondOk(),
}));
vi.mock("../controllers/adminController.js", () => ({
  getProblemsByTheme: respondOk(),
  getSolutionsByTheme: respondOk(),
}));
vi.mock("../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../models/ImportedItem.js", () => ({
  default: {
    create: vi.fn(async (data: Record<string, unknown>) => ({
      _id: "650000000000000000000200",
      ...data,
    })),
  },
}));
vi.mock("../models/Theme.js", () => ({
  default: {
    findById: vi.fn((themeId: string) => {
      const theme = fixtures.themes[String(themeId).toLowerCase()];
      return queryResolvingTo(theme ? { _id: themeId, ...theme } : null);
    }),
  },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    findById: vi.fn((targetId: string) => {
      const target = fixtures.targets[String(targetId)];
      return queryResolvingTo(target ? { _id: targetId, ...target } : null);
    }),
  },
}));
vi.mock("../models/Problem.js", () => ({
  default: {
    findOne: vi.fn(({ _id: targetId }: { _id: string }) => {
      const target = fixtures.targets[String(targetId)];
      return queryResolvingTo(target ? { _id: targetId, ...target } : null);
    }),
  },
}));
vi.mock("../models/Solution.js", () => ({
  default: {
    findOne: vi.fn(({ _id: targetId }: { _id: string }) => {
      const target = fixtures.targets[String(targetId)];
      return queryResolvingTo(target ? { _id: targetId, ...target } : null);
    }),
  },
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

import likeRoutes from "../routes/likeRoutes.js";
import themeChatRoutes from "../routes/themeChatRoutes.js";
import themeImportRoutes from "../routes/themeImportRoutes.js";
import themeProblemRoutes from "../routes/themeProblemRoutes.js";
import themeSolutionRoutes from "../routes/themeSolutionRoutes.js";

const app = express();
app.use("/api/themes/:themeId/chat", themeChatRoutes);
app.use("/api/themes/:themeId/problems", themeProblemRoutes);
app.use("/api/themes/:themeId/solutions", themeSolutionRoutes);
app.use("/api/themes/:themeId/import", themeImportRoutes);
app.use("/api/likes", likeRoutes);

const adminHeader = { Authorization: `Bearer ${fixtures.adminToken}` };

describe("POST /api/themes/:themeId/chat/messages（チャット投稿）", () => {
  const post = async (themeId: string) =>
    request(await listenOnLoopback(app))
      .post(`/api/themes/${themeId}/chat/messages`)
      .send({
        userId: "participant-1",
        message: "評価面談の進め方に困っています",
      });

  test("公開中（active）のテーマには投稿できる", async () => {
    expect((await post(fixtures.activeThemeId)).status).toBe(200);
  });

  test.each([
    ["準備中（draft）", fixtures.draftThemeId],
    ["アーカイブ済み（archived）", fixtures.archivedThemeId],
    ["存在しない", fixtures.missingThemeId],
  ])("%s のテーマには 404 を返して拒否する", async (_label, themeId) => {
    const res = await post(themeId);
    expect(res.status).toBe(404);
    expect(res.body.message).toBeDefined();
  });

  test("受付終了（closed）のテーマには 409 を返して拒否する", async () => {
    const res = await post(fixtures.closedThemeId);
    expect(res.status).toBe(409);
    expect(res.body.message).toBeDefined();
  });

  test("テーマ ID の形式が不正なら 400 を返して拒否する", async () => {
    expect((await post("not-an-object-id")).status).toBe(400);
  });
});

describe("POST /api/likes/:targetType/:targetId（いいね）", () => {
  const post = async (targetType: string, targetId: string) =>
    request(await listenOnLoopback(app))
      .post(`/api/likes/${targetType}/${targetId}`)
      .send({ userId: "participant-1" });

  test.each(["question", "problem", "solution"])(
    "公開中のテーマの %s にはいいねできる",
    async (targetType) => {
      expect((await post(targetType, "650000000000000000000011")).status).toBe(
        200
      );
    }
  );

  test.each([
    ["準備中（draft）のテーマの対象", "650000000000000000000012", 404],
    ["受付終了（closed）のテーマの対象", "650000000000000000000013", 409],
    [
      "アーカイブ済み（archived）のテーマの対象",
      "650000000000000000000014",
      404,
    ],
    ["テーマが存在しない対象", "650000000000000000000015", 404],
    ["存在しない対象", "650000000000000000000099", 404],
  ])("%s へのいいねは拒否される", async (_label, targetId, status) => {
    expect((await post("problem", targetId)).status).toBe(status);
  });

  test("下書きの論点（issue #272）へのいいねは、存在しない対象と同じく 404 で拒否される", async () => {
    expect((await post("question", "650000000000000000000016")).status).toBe(
      404
    );
  });

  test("取り下げた論点（issue #272）へのいいねは拒否される（論点のページは読むだけ）", async () => {
    expect((await post("question", "650000000000000000000017")).status).toBe(
      404
    );
  });

  test("未対応の targetType は 400 を返して拒否する", async () => {
    expect((await post("comment", "650000000000000000000011")).status).toBe(
      400
    );
  });

  test("対象 ID の形式が不正なら 400 を返して拒否する", async () => {
    expect((await post("problem", "not-an-object-id")).status).toBe(400);
  });
});

describe("POST /api/themes/:themeId/import/generic（管理者の取り込み）", () => {
  const post = async (themeId: string) =>
    request(await listenOnLoopback(app))
      .post(`/api/themes/${themeId}/import/generic`)
      .set(adminHeader)
      .send({ sourceType: "manual", content: "社員アンケートの自由記述です" });

  test.each([
    ["公開中（active）", fixtures.activeThemeId],
    ["準備中（draft）", fixtures.draftThemeId],
    ["受付終了（closed）", fixtures.closedThemeId],
  ])("%s のテーマには取り込める", async (_label, themeId) => {
    expect((await post(themeId)).status).toBe(201);
  });

  test("アーカイブ済み（archived）のテーマは 409 で拒否する", async () => {
    expect((await post(fixtures.archivedThemeId)).status).toBe(409);
  });

  test("存在しないテーマは 404 で拒否する", async () => {
    expect((await post(fixtures.missingThemeId)).status).toBe(404);
  });
});

describe("読み取り API の公開状態の制限", () => {
  const paths = (themeId: string) => [
    `/api/themes/${themeId}/problems`,
    `/api/themes/${themeId}/solutions`,
    `/api/themes/${themeId}/chat/thread?userId=participant-1`,
    `/api/themes/${themeId}/chat/thread-by-question?userId=participant-1`,
    `/api/themes/${themeId}/chat/threads/650000000000000000000300/messages`,
    `/api/themes/${themeId}/chat/threads/650000000000000000000300/extractions`,
  ];

  test.each([
    ["公開中（active）", fixtures.activeThemeId],
    ["受付終了（closed）", fixtures.closedThemeId],
  ])("参加者は %s のテーマを読み取れる", async (_label, themeId) => {
    for (const path of paths(themeId)) {
      expect(
        (await request(await listenOnLoopback(app)).get(path)).status,
        path
      ).toBe(200);
    }
  });

  test.each([
    ["準備中（draft）", fixtures.draftThemeId],
    ["アーカイブ済み（archived）", fixtures.archivedThemeId],
  ])(
    "参加者が %s のテーマを読み取ろうとすると 404 を返す",
    async (_label, themeId) => {
      for (const path of paths(themeId)) {
        expect(
          (await request(await listenOnLoopback(app)).get(path)).status,
          path
        ).toBe(404);
      }
    }
  );

  test("管理者は準備中のテーマも読み取れる", async () => {
    for (const path of paths(fixtures.draftThemeId)) {
      expect(
        (
          await request(await listenOnLoopback(app))
            .get(path)
            .set(adminHeader)
        ).status,
        path
      ).toBe(200);
    }
  });
});
