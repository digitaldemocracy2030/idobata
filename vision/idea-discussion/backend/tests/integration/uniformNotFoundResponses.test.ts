/**
 * 参加者に見せないものの「ある・ない」を、応答から見分けられないことの結合テスト
 *
 * 目的: 準備中・アーカイブ済みのテーマ、非公開にした意見、下書きの論点、ほかのテーマの論点、他人のスレッドは、
 *       参加者には「存在しないもの」として扱う。本物の Express（app.ts）と MongoDB を通して、
 *       「その ID のものが無い」ときと「あるが見せない」ときで、状態コードも本文も同じ応答を返すことを確かめる。
 * 背景: 応答が違うと、ID を順に試すだけで、見せないものがあること（と作られた時刻）が分かる。
 *       MongoDB の ObjectId は時刻と連番からできていて、公開されている ID の近くを当てやすい。
 * 注意: LLM・Socket.IO の通知・チャットの後の抽出は差し替える。管理者への応答は変えない。
 */
import type { Express } from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../services/llmService.js")>();
  return {
    ...original,
    callLLM: vi.fn(async () => "AI の返事です。"),
    callLLMWithTools: vi.fn(async () => "AI の返事です。"),
  };
});
vi.mock("../../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn(async () => undefined),
}));
vi.mock("../../services/socketService.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../services/socketService.js")>();
  return {
    ...original,
    emitNewExtraction: vi.fn(),
    emitExtractionUpdate: vi.fn(),
    emitOpinionsChanged: vi.fn(),
  };
});

import mongoose from "mongoose";
import Problem from "../../models/Problem.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Theme from "../../models/Theme.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  api,
  clearDb,
  createTheme,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(clearDb);

type ThemeIdLike = string | mongoose.Types.ObjectId;

/** どのコレクションにも無い、形だけ正しい ID */
const missingId = () => String(new mongoose.Types.ObjectId());

/** 認証なしで GET し、状態コードと本文を返す */
const anonymousGet = async (path: string) => {
  const res = await (await api(app)).get(path);
  return { status: res.status, body: res.body as unknown };
};

const NOT_FOUND_THEME = { status: 404, body: { message: "Theme not found" } };
const NOT_FOUND_TARGET = { status: 404, body: { message: "Target not found" } };
const NOT_FOUND_QUESTION = {
  status: 404,
  body: { message: "Question not found" },
};
const NOT_FOUND_THREAD = {
  status: 404,
  body: { error: "Chat thread not found." },
};

let adminAuth: string;
let publicThemeId: string;

beforeEach(async () => {
  adminAuth = await loginAsFirstAdmin(app);
  publicThemeId = await createTheme(app, adminAuth);
});

/** テーマの下の、参加者向けの読み取りの API（パスとクエリ） */
const THEME_READ_PATHS = [
  "/problems",
  "/solutions",
  "/questions",
  "/chat/thread?userId=anyone",
  "/reference-documents",
  "/transparency",
] as const;

describe.each(["draft", "archived"] as const)(
  "%s のテーマは、無いテーマと同じ応答になる",
  (status) => {
    let hiddenThemeId: string;

    beforeEach(async () => {
      hiddenThemeId = await createTheme(app, adminAuth, { status: "draft" });
      await Theme.updateOne({ _id: hiddenThemeId }, { status });
    });

    it.each(THEME_READ_PATHS)("GET /api/themes/:themeId%s", async (path) => {
      const hidden = await anonymousGet(`/api/themes/${hiddenThemeId}${path}`);
      const missing = await anonymousGet(`/api/themes/${missingId()}${path}`);

      expect(hidden).toEqual(NOT_FOUND_THEME);
      expect(missing).toEqual(NOT_FOUND_THEME);
    });
  }
);

describe("テーマの読み取りで、変えていないこと", () => {
  it.each(THEME_READ_PATHS)(
    "公開中のテーマの GET /api/themes/:themeId%s は 200",
    async (path) => {
      expect(
        (await anonymousGet(`/api/themes/${publicThemeId}${path}`)).status
      ).toBe(200);
    }
  );

  it("管理者は、準備中のテーマを読める。無いテーマへの応答も、これまでと同じ（空の一覧）", async () => {
    const draftThemeId = await createTheme(app, adminAuth, { status: "draft" });
    const asAdmin = async (themeId: string) => {
      const res = await (await api(app))
        .get(`/api/themes/${themeId}/problems`)
        .set("Authorization", adminAuth);
      return { status: res.status, body: res.body as unknown };
    };

    expect(await asAdmin(draftThemeId)).toEqual({ status: 200, body: [] });
    expect(await asAdmin(missingId())).toEqual({ status: 200, body: [] });
  });
});

describe("「気になる」の状態の取得は、見せない対象と無い対象で同じ応答になる", () => {
  const likeStatusOf = (type: string, id: unknown) =>
    anonymousGet(`/api/likes/${type}/${String(id)}?userId=uuid-参加者`);

  const createProblem = (
    themeId: ThemeIdLike,
    extra: Record<string, unknown> = {}
  ) =>
    Problem.create({
      statement: "（意見の文）",
      sourceOriginId: new mongoose.Types.ObjectId(),
      sourceType: "chat",
      themeId,
      ...extra,
    });

  it("無い ID は、どの種類でも 404", async () => {
    for (const type of ["problem", "solution", "question"]) {
      expect(await likeStatusOf(type, missingId())).toEqual(NOT_FOUND_TARGET);
    }
  });

  it("非公開にした意見", async () => {
    const hidden = await createProblem(publicThemeId, {
      visibility: "hidden",
      hiding: { reason: "personal_info", hiddenAt: new Date() },
    });

    expect(await likeStatusOf("problem", hidden._id)).toEqual(NOT_FOUND_TARGET);
  });

  it("下書きの論点", async () => {
    const draft = await SharpQuestion.create({
      questionText: "（下書きの論点の文）",
      themeId: publicThemeId,
      status: "draft",
    });

    expect(await likeStatusOf("question", draft._id)).toEqual(NOT_FOUND_TARGET);
  });

  it.each(["draft", "archived"] as const)(
    "%s のテーマの意見と論点",
    async (status) => {
      const hiddenTheme = await Theme.create({
        title: "見せないテーマ",
        status,
      });
      const problem = await createProblem(hiddenTheme._id);
      const question = await SharpQuestion.create({
        questionText: "（見せないテーマの論点の文）",
        themeId: hiddenTheme._id,
        status: "published",
      });

      expect(await likeStatusOf("problem", problem._id)).toEqual(
        NOT_FOUND_TARGET
      );
      expect(await likeStatusOf("question", question._id)).toEqual(
        NOT_FOUND_TARGET
      );
    }
  );

  it("変えていないこと: 公開中・受付終了のテーマの、見せている意見と取り下げた論点は 200", async () => {
    const shown = await createProblem(publicThemeId);
    const withdrawn = await SharpQuestion.create({
      questionText: "（取り下げた論点の文）",
      themeId: publicThemeId,
      status: "withdrawn",
      withdrawal: { reason: "理由", withdrawnAt: new Date() },
    });
    const expected = { status: 200, body: { liked: false, count: 0 } };

    expect(await likeStatusOf("problem", shown._id)).toEqual(expected);
    expect(await likeStatusOf("question", withdrawn._id)).toEqual(expected);

    await Theme.updateOne({ _id: publicThemeId }, { status: "closed" });
    expect(await likeStatusOf("problem", shown._id)).toEqual(expected);
  });
});

describe("イラストまとめの取得は、見せない論点と無い論点で同じ応答になる", () => {
  const visualReportOf = (questionId: unknown) =>
    anonymousGet(
      `/api/themes/${publicThemeId}/questions/${String(questionId)}/visual-report`
    );

  it("無い論点・下書きの論点・準備中のテーマの論点", async () => {
    const draftQuestion = await SharpQuestion.create({
      questionText: "（下書きの論点の文）",
      themeId: publicThemeId,
      status: "draft",
    });
    const draftTheme = await Theme.create({
      title: "準備中のテーマ",
      status: "draft",
    });
    const questionInDraftTheme = await SharpQuestion.create({
      questionText: "（準備中のテーマの論点の文）",
      themeId: draftTheme._id,
      status: "published",
    });

    expect(await visualReportOf(missingId())).toEqual(NOT_FOUND_QUESTION);
    expect(await visualReportOf(draftQuestion._id)).toEqual(NOT_FOUND_QUESTION);
    expect(await visualReportOf(questionInDraftTheme._id)).toEqual(
      NOT_FOUND_QUESTION
    );
  });

  it("変えていないこと: 公開中の論点で、まだ作っていなければ「Visual report not found」", async () => {
    const published = await SharpQuestion.create({
      questionText: "（公開中の論点の文）",
      themeId: publicThemeId,
      status: "published",
    });

    expect(await visualReportOf(published._id)).toEqual({
      status: 404,
      body: { message: "Visual report not found" },
    });
  });
});

describe("論点の ID を付けたチャットの送信は、ほかのテーマの論点と無い論点で同じ応答になる", () => {
  const send = async (questionId: unknown) =>
    (
      await (
        await api(app)
      )
        .post(`/api/themes/${publicThemeId}/chat/messages`)
        .send({
          userId: `uuid-${missingId()}`,
          message: "こんにちは",
          context: "question",
          questionId: String(questionId),
        })
    ).status;

  const createWithdrawn = (themeId: ThemeIdLike) =>
    SharpQuestion.create({
      questionText: "（取り下げた論点の文）",
      themeId,
      status: "withdrawn",
      withdrawal: { reason: "理由", withdrawnAt: new Date() },
    });

  it("アーカイブ済みのテーマの取り下げた論点は、無い論点と同じく 200（テーマ全体の会話になる）", async () => {
    const archivedTheme = await Theme.create({
      title: "アーカイブ済みのテーマ",
      status: "archived",
    });
    const withdrawnElsewhere = await createWithdrawn(archivedTheme._id);

    expect(await send(missingId())).toBe(200);
    expect(await send(withdrawnElsewhere._id)).toBe(200);
  });

  it("変えていないこと: このテーマの取り下げた論点は 409", async () => {
    const withdrawnHere = await createWithdrawn(publicThemeId);

    expect(await send(withdrawnHere._id)).toBe(409);
  });
});

describe("スレッドの読み書きは、無い ID・ほかのテーマのスレッド・他人のスレッドで同じ応答になる", () => {
  const OWNER = "uuid-本人";
  const OTHER = "uuid-他人";
  let threadHere: string;
  let threadElsewhere: string;

  const start = async (themeId: string) =>
    String(
      (
        await (
          await api(app)
        )
          .post(`/api/themes/${themeId}/chat/messages`)
          .send({ userId: OWNER, message: "評価の基準が違うと感じます" })
          .expect(200)
      ).body.threadId
    );

  beforeEach(async () => {
    const otherThemeId = await createTheme(app, adminAuth);
    threadHere = await start(publicThemeId);
    threadElsewhere = await start(otherThemeId);
    // ほかのテーマは、会話の後でアーカイブされた
    await Theme.updateOne({ _id: otherThemeId }, { status: "archived" });
  });

  it.each(["messages", "extractions"] as const)(
    "GET /api/themes/:themeId/chat/threads/:threadId/%s",
    async (resource) => {
      const read = (threadId: string, userId: string) =>
        anonymousGet(
          `/api/themes/${publicThemeId}/chat/threads/${threadId}/${resource}?userId=${userId}`
        );

      expect(await read(missingId(), OTHER)).toEqual(NOT_FOUND_THREAD);
      expect(await read(threadHere, OTHER)).toEqual(NOT_FOUND_THREAD);
      expect(await read(threadElsewhere, OTHER)).toEqual(NOT_FOUND_THREAD);
      // 持ち主でも、URL のテーマが違えば同じ応答
      expect(await read(threadElsewhere, OWNER)).toEqual(NOT_FOUND_THREAD);
      // 変えていないこと: 持ち主は読める
      expect((await read(threadHere, OWNER)).status).toBe(200);
    }
  );

  it("POST /api/themes/:themeId/chat/messages（スレッドを指定した送信）", async () => {
    const send = async (threadId: string, userId: string) => {
      const res = await (await api(app))
        .post(`/api/themes/${publicThemeId}/chat/messages`)
        .send({ userId, message: "続きです", threadId });
      return { status: res.status, body: res.body as unknown };
    };

    expect(await send(missingId(), OTHER)).toEqual(NOT_FOUND_THREAD);
    expect(await send(threadHere, OTHER)).toEqual(NOT_FOUND_THREAD);
    expect(await send(threadElsewhere, OTHER)).toEqual(NOT_FOUND_THREAD);
    expect(await send(threadElsewhere, OWNER)).toEqual(NOT_FOUND_THREAD);
    // 変えていないこと: 持ち主は続けられる
    expect((await send(threadHere, OWNER)).status).toBe(200);
  });
});
