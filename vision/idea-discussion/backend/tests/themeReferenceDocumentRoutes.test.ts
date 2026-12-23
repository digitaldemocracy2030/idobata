/**
 * 参加者向けの参考資料の読み取りAPI のテスト（issue #200）
 *
 * 目的: 参加者がテーマの参考資料（資料名・ソースガイド・抽出テキスト）を読めることと、
 *       見せてはいけないものを返さないことを検証する。
 *       - 参加者に見せているテーマ（active・closed）は読める。draft・archived は 404（管理者は読める）
 *       - 一覧には本文を含めない（一覧を軽くするため）。1件の取得では本文を返す
 *       - ソースガイドは生成済み（ready）のときだけ返す（生成中・失敗のものは返さない）
 *       - 作成者や生成の状態などの内部情報は返さない
 *       - URL のテーマに属さない資料は 404
 * 対象: GET /api/themes/:themeId/reference-documents
 *       GET /api/themes/:themeId/reference-documents/:documentId
 * 前提: 実際の Express ルーターを server.ts と同じパスにマウントする。
 *       Mongoose モデルと JWT の検証はモックする。
 */
import express from "express";
import { describe, expect, test, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

const fixtures = vi.hoisted(() => ({
  themeIds: {
    active: "650000000000000000000001",
    closed: "650000000000000000000002",
    draft: "650000000000000000000003",
    archived: "650000000000000000000004",
  },
  missingThemeId: "650000000000000000000099",
  adminToken: "admin-token-of-general-affairs",
  adminUserId: "650000000000000000000100",
  readyGuide: {
    summary: "在宅勤務の日数と申請の方法を定めた規程です。",
    topics: ["在宅勤務の日数", "申請の方法"],
  },
}));

/** テーマごとの参考資料（各テーマに、生成済みと生成中の資料が1件ずつある。資料IDはテーマごとに異なる） */
const documentsOf = (themeId: string) => [
  {
    _id: `${themeId.slice(0, 20)}${themeId.slice(-1)}101`,
    themeId,
    fileName: "就業規則.md",
    fileType: "md",
    // 2つの段落の間に空行がある本文（空行は段落として数えない）
    text: "在宅勤務は週2日まで認められています。\n\n申請は前日までに行います。",
    // 本文を3回編集した資料
    textRevision: 3,
    sourceGuide: fixtures.readyGuide,
    sourceGuideStatus: "ready",
    createdBy: "650000000000000000000100",
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    updatedAt: new Date("2026-12-02T09:00:00.000Z"),
  },
  {
    _id: `${themeId.slice(0, 20)}${themeId.slice(-1)}102`,
    themeId,
    fileName: "昨年度の経緯.pdf",
    fileType: "pdf",
    text: "昨年度は予算の都合で、在宅勤務手当の導入が見送られました。",
    // テキストの編集後に生成し直している最中。古いソースガイドは返してはならない
    sourceGuide: { summary: "古い要約", topics: ["古いトピック"] },
    sourceGuideStatus: "generating",
    createdBy: "650000000000000000000100",
    createdAt: new Date("2026-12-01T10:00:00.000Z"),
    updatedAt: new Date("2026-12-01T10:00:00.000Z"),
  },
];

/** Mongoose のクエリを模したオブジェクト（select・sort・lean を連鎖させても同じ値が得られる） */
const queryResolvingTo = (value: unknown) => {
  const query = {
    select: () => query,
    lean: () => query,
    sort: () => query,
    // biome-ignore lint/suspicious/noThenProperty: Mongoose のクエリは thenable なので再現する
    then: (resolve: (value: unknown) => unknown) => resolve(value),
  };
  return query;
};

vi.mock("../models/Theme.js", () => ({
  default: {
    findById: vi.fn((themeId: string) => {
      const entry = Object.entries(fixtures.themeIds).find(
        ([, id]) => id === themeId
      );
      return queryResolvingTo(
        entry ? { _id: themeId, status: entry[0] } : null
      );
    }),
  },
}));
vi.mock("../models/ThemeDocument.js", () => ({
  default: {
    find: vi.fn(({ themeId }: { themeId: string }) =>
      queryResolvingTo(documentsOf(themeId))
    ),
    findOne: vi.fn(({ _id, themeId }: { _id: string; themeId: string }) =>
      queryResolvingTo(
        documentsOf(themeId).find((doc) => doc._id === _id) ?? null
      )
    ),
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
      email: "soumu@example.co.jp",
      role: "admin",
    })),
  },
}));

import themeReferenceDocumentRoutes from "../routes/themeReferenceDocumentRoutes.js";

const createApp = () => {
  const app = express();
  app.use(
    "/api/themes/:themeId/reference-documents",
    themeReferenceDocumentRoutes
  );
  return app;
};

const listPath = (themeId: string) =>
  `/api/themes/${themeId}/reference-documents`;
const detailPath = (themeId: string, documentId: string) =>
  `${listPath(themeId)}/${documentId}`;
const readyDocumentId = (themeId: string) => documentsOf(themeId)[0]._id;

describe("テーマの公開状態", () => {
  test.each(["active", "closed"] as const)(
    "参加者に見せている %s のテーマの資料は、一覧と1件の取得ができる",
    async (status) => {
      const themeId = fixtures.themeIds[status];

      const listRes = await request(await listenOnLoopback(createApp())).get(
        listPath(themeId)
      );
      const detailRes = await request(await listenOnLoopback(createApp())).get(
        detailPath(themeId, readyDocumentId(themeId))
      );

      expect(listRes.status).toBe(200);
      expect(listRes.body.documents).toHaveLength(2);
      expect(detailRes.status).toBe(200);
    }
  );

  test.each(["draft", "archived"] as const)(
    "参加者に見せていない %s のテーマの資料は、一覧も1件の取得も 404",
    async (status) => {
      const themeId = fixtures.themeIds[status];

      const listRes = await request(await listenOnLoopback(createApp())).get(
        listPath(themeId)
      );
      const detailRes = await request(await listenOnLoopback(createApp())).get(
        detailPath(themeId, readyDocumentId(themeId))
      );

      expect(listRes.status).toBe(404);
      expect(detailRes.status).toBe(404);
    }
  );

  test("管理者は draft のテーマの資料も読める（公開前の確認のため）", async () => {
    const themeId = fixtures.themeIds.draft;

    const res = await request(await listenOnLoopback(createApp()))
      .get(listPath(themeId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(res.status).toBe(200);
  });

  test("存在しないテーマは 404、テーマIDの形式が不正なら 400", async () => {
    const missingRes = await request(await listenOnLoopback(createApp())).get(
      listPath(fixtures.missingThemeId)
    );
    const invalidRes = await request(await listenOnLoopback(createApp())).get(
      listPath("不正なテーマID")
    );

    expect(missingRes.status).toBe(404);
    expect(invalidRes.status).toBe(400);
  });
});

describe("GET 一覧", () => {
  test("資料名・形式・文字数・更新日時と、生成済みのソースガイドだけを返し、本文と内部情報は返さない", async () => {
    const themeId = fixtures.themeIds.active;

    const res = await request(await listenOnLoopback(createApp())).get(
      listPath(themeId)
    );

    expect(res.body.documents).toEqual([
      {
        _id: readyDocumentId(themeId),
        fileName: "就業規則.md",
        fileType: "md",
        charCount: 34,
        updatedAt: "2026-12-02T09:00:00.000Z",
        sourceGuide: fixtures.readyGuide,
      },
      {
        _id: documentsOf(themeId)[1]._id,
        fileName: "昨年度の経緯.pdf",
        fileType: "pdf",
        charCount: 29,
        updatedAt: "2026-12-01T10:00:00.000Z",
        // 生成中なので、古いソースガイドは返さない
        sourceGuide: null,
      },
    ]);
  });
});

describe("GET 1件の取得", () => {
  test("本文を含めて返し、内部情報は返さない", async () => {
    const themeId = fixtures.themeIds.active;

    const res = await request(await listenOnLoopback(createApp())).get(
      detailPath(themeId, readyDocumentId(themeId))
    );

    expect(res.body).toEqual({
      _id: readyDocumentId(themeId),
      fileName: "就業規則.md",
      fileType: "md",
      charCount: 34,
      updatedAt: "2026-12-02T09:00:00.000Z",
      sourceGuide: fixtures.readyGuide,
      text: "在宅勤務は週2日まで認められています。\n\n申請は前日までに行います。",
      // AI の引用（[資料N-段落M]）が指す段落を参加者が開けるよう、本文の版と、AI と同じ分け方の段落を返す
      textRevision: 3,
      paragraphs: [
        "在宅勤務は週2日まで認められています。",
        "申請は前日までに行います。",
      ],
    });
  });

  test("URL のテーマに属さない資料は 404", async () => {
    const otherThemeDocumentId = readyDocumentId(fixtures.themeIds.closed);

    const res = await request(await listenOnLoopback(createApp())).get(
      detailPath(fixtures.themeIds.active, otherThemeDocumentId)
    );

    expect(res.status).toBe(404);
  });

  test("資料IDの形式が不正なら 404", async () => {
    const res = await request(await listenOnLoopback(createApp())).get(
      detailPath(fixtures.themeIds.active, "不正な資料ID")
    );

    expect(res.status).toBe(404);
  });
});
