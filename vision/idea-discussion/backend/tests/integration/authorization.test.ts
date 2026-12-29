/**
 * 認可の結合テスト（本家 PR #533・#537 の authorization.test.js を、フォークの版の API に合わせて移したもの）
 *
 * 目的: 「拒否されるべき操作が拒否される」ことを、本物の Express（app.ts）と MongoDB で確かめる。
 *       正常系だけのテストでは、拒否すべき操作が通ってしまう不具合を捕まえられない。
 * 内容:
 *   - 参加者のチャットは、スレッドの持ち主（userId）しか読み書きできない（重要論点ごとのチャットも）
 *   - 管理者だけの操作は、トークンが無い・不正・admin でない・削除された管理者なら拒否される
 *   - 管理者のアカウントの API は、パスワードのハッシュを返さず、同じメールアドレスの 2 人目を作らない
 *   - 最初の管理者は、ADMIN_BOOTSTRAP_TOKEN が合うときに 1 人だけ作れる
 *   - MongoDB の演算子を含む入力は断る
 * 注意: LLM・Socket.IO の通知・チャットの後の抽出（非同期）は差し替える。抽出の通しの流れは確かめない。
 *       各 describe の対照のテストは、拒否のテストが「何でも拒否する」実装でも通ってしまわないためのもの。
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
    callLLM: vi.fn(async () => "AI の返事です。どんな場面で困りましたか？"),
    callLLMWithTools: vi.fn(
      async () => "AI の返事です。どんな場面で困りましたか？"
    ),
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
  };
});

import mongoose from "mongoose";
import AdminUser from "../../models/AdminUser.js";
import Problem from "../../models/Problem.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Theme from "../../models/Theme.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  FIRST_ADMIN,
  TEST_ENV,
  api,
  clearDb,
  createTheme,
  login,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(clearDb);

/** 参加者 A・B の端末が作る userId */
const PARTICIPANT_A = "uuid-営業部の佐藤さんの端末";
const PARTICIPANT_B = "uuid-総務部の鈴木さんの端末";

/** 参加者がチャットしてスレッドを作り、その ID を返す */
const startThread = async (themeId: string, userId: string) => {
  const res = await (await api(app))
    .post(`/api/themes/${themeId}/chat/messages`)
    .send({ userId, message: "評価の基準が部署ごとに違うと感じます" })
    .expect(200);
  return String(res.body.threadId);
};

describe("参加者のチャットは本人しか読み書きできない", () => {
  let themeId: string;
  let threadId: string;

  beforeEach(async () => {
    // 前提: 参加を受け付けるテーマで、参加者 A がスレッドを作っている
    const auth = await loginAsFirstAdmin(app);
    themeId = await createTheme(app, auth);
    threadId = await startThread(themeId, PARTICIPANT_A);
  });

  it("他の参加者はメッセージを読めない", async () => {
    const res = await (await api(app))
      .get(`/api/themes/${themeId}/chat/threads/${threadId}/messages`)
      .query({ userId: PARTICIPANT_B });

    // 他人のスレッドは、無いスレッドと同じ応答にする（tests/integration/uniformNotFoundResponses.test.ts）
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain("評価の基準");
  });

  it("管理者は、管理者用の API で参加者のメッセージを読める", async () => {
    const auth = await login(app, FIRST_ADMIN.email, FIRST_ADMIN.password);
    const path = `/api/themes/${themeId}/chat/admin/threads/${threadId}/messages`;

    // 管理画面は userId を付けずに呼ぶ
    const res = await (await api(app)).get(path).set("Authorization", auth);
    expect(res.status).toBe(200);
    expect(res.body.userId).toBe(PARTICIPANT_A);
    expect(JSON.stringify(res.body.messages)).toContain("評価の基準");

    // 参加者は、自分の userId を付けても管理者用の API では読めない
    const asParticipant = await (await api(app))
      .get(path)
      .query({ userId: PARTICIPANT_A });
    expect(asParticipant.status).toBe(401);
  });

  it("管理者用の API でも、別のテーマのパスからはスレッドを読めない", async () => {
    const auth = await login(app, FIRST_ADMIN.email, FIRST_ADMIN.password);
    const otherThemeId = await createTheme(app, auth);

    const res = await (await api(app))
      .get(
        `/api/themes/${otherThemeId}/chat/admin/threads/${threadId}/messages`
      )
      .set("Authorization", auth);
    expect(res.status).toBe(404);
  });

  it("userId を付けずにメッセージを読めない", async () => {
    const res = await (await api(app)).get(
      `/api/themes/${themeId}/chat/threads/${threadId}/messages`
    );

    expect(res.status).toBe(400);
  });

  it("他の参加者は抽出結果を読めない", async () => {
    const res = await (await api(app))
      .get(`/api/themes/${themeId}/chat/threads/${threadId}/extractions`)
      .query({ userId: PARTICIPANT_B });

    expect(res.status).toBe(404);
  });

  it("他の参加者はスレッドに書き込めない", async () => {
    const res = await (await api(app))
      .post(`/api/themes/${themeId}/chat/messages`)
      .send({ userId: PARTICIPANT_B, threadId, message: "割り込みます" });

    expect(res.status).toBe(404);
  });

  it("別のテーマのパスからは、スレッドを読めないし書けない", async () => {
    const auth = await login(app, FIRST_ADMIN.email, FIRST_ADMIN.password);
    const otherThemeId = await createTheme(app, auth);

    const read = await (await api(app))
      .get(`/api/themes/${otherThemeId}/chat/threads/${threadId}/messages`)
      .query({ userId: PARTICIPANT_A });
    const write = await (await api(app))
      .post(`/api/themes/${otherThemeId}/chat/messages`)
      .send({ userId: PARTICIPANT_A, threadId, message: "別のテーマから" });

    expect(read.status).toBe(404);
    expect(write.status).toBe(404);
  });

  it("本人は同じスレッドに続けて書ける（対照）", async () => {
    const res = await (await api(app))
      .post(`/api/themes/${themeId}/chat/messages`)
      .send({ userId: PARTICIPANT_A, threadId, message: "続きを書きます" });

    expect(res.status).toBe(200);
    expect(String(res.body.threadId)).toBe(threadId);
  });

  it("本人は読める（対照）", async () => {
    const res = await (await api(app))
      .get(`/api/themes/${themeId}/chat/threads/${threadId}/messages`)
      .query({ userId: PARTICIPANT_A });

    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain("評価の基準");
  });
});

describe("重要論点ごとのチャットは本人の分しか返らない", () => {
  let themeId: string;
  let questionId: string;
  let threadId: string;

  /** 公開中の重要論点を作り、その ID を返す */
  const createQuestion = async (questionText: string) => {
    const question = await SharpQuestion.create({
      questionText,
      themeId,
      status: "published",
    });
    return String(question._id);
  };

  const threadByQuestion = async (query: Record<string, unknown>) =>
    (await api(app))
      .get(`/api/themes/${themeId}/chat/thread-by-question`)
      .query(query);

  beforeEach(async () => {
    // 前提: 参加者 A が、重要論点のページでチャットしている
    themeId = await createTheme(app, await loginAsFirstAdmin(app));
    questionId = await createQuestion("評価の基準を部署の間でどうそろえるか？");
    const res = await (await api(app))
      .post(`/api/themes/${themeId}/chat/messages`)
      .send({
        userId: PARTICIPANT_A,
        questionId,
        context: "question",
        message: "評価の基準が部署ごとに違うと感じます",
      })
      .expect(200);
    threadId = String(res.body.threadId);
  });

  it("本人には自分の会話が返る（対照）", async () => {
    const res = await threadByQuestion({ userId: PARTICIPANT_A, questionId });

    expect(res.status).toBe(200);
    expect(res.body.threadId).toBe(threadId);
    expect(JSON.stringify(res.body.messages)).toContain("評価の基準");
  });

  it("他の参加者には、参加者 A の会話が返らない", async () => {
    const res = await threadByQuestion({ userId: PARTICIPANT_B, questionId });

    expect(res.status).toBe(200);
    expect(res.body.threadId).toBeNull();
    expect(res.body.messages).toEqual([]);
  });

  it("同じ人でも、別の重要論点の会話は混ざらない", async () => {
    const res = await threadByQuestion({
      userId: PARTICIPANT_A,
      questionId: await createQuestion("評価の面談を誰が担当するか？"),
    });

    expect(res.status).toBe(200);
    expect(res.body.threadId).toBeNull();
    expect(res.body.messages).toEqual([]);
  });

  it.each([
    ["無い", {}],
    ["空文字", { userId: "" }],
    ["2 つある", { userId: [PARTICIPANT_A, PARTICIPANT_B] }],
  ])("userId が%sなら 400 で、会話は返らない", async (_label, query) => {
    const res = await threadByQuestion({ ...query, questionId });

    expect(res.status).toBe(400);
    expect(res.body.messages).toBeUndefined();
  });
});

describe("テーマ全体のチャットは、userId が 1 つの文字列でなければ返らない", () => {
  let themeId: string;

  beforeEach(async () => {
    // 前提: 参加者 A がスレッドを作っている
    themeId = await createTheme(app, await loginAsFirstAdmin(app));
    await startThread(themeId, PARTICIPANT_A);
  });

  it.each([
    ["無い", {}],
    ["空文字", { userId: "" }],
    ["2 つある", { userId: [PARTICIPANT_A, PARTICIPANT_B] }],
  ])("userId が%sなら 400 で、会話は返らない", async (_label, query) => {
    const res = await (await api(app))
      .get(`/api/themes/${themeId}/chat/thread`)
      .query(query);

    expect(res.status).toBe(400);
    expect(res.body.messages).toBeUndefined();
  });
});

describe("管理者のアカウント", () => {
  const EDITOR = {
    name: "編集 次郎",
    email: "jiro@example.com",
    password: "editor password 123",
  };
  let auth: string;

  beforeEach(async () => {
    auth = await loginAsFirstAdmin(app);
  });

  it("自分の情報に、パスワードのハッシュは入らない", async () => {
    const res = await (await api(app))
      .get("/api/auth/me")
      .set("Authorization", auth);

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(FIRST_ADMIN.email);
    expect(res.body.user).not.toHaveProperty("password");
  });

  it("作ったアカウントの応答に、パスワードのハッシュは入らない", async () => {
    const res = await (await api(app))
      .post("/api/auth/users")
      .set("Authorization", auth)
      .send(EDITOR);

    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe(EDITOR.email);
    expect(res.body.user).not.toHaveProperty("password");
  });

  it("同じメールアドレスでは 2 人目を作れず、400 で断る", async () => {
    const res = await (await api(app))
      .post("/api/auth/users")
      .set("Authorization", auth)
      .send({ ...EDITOR, email: FIRST_ADMIN.email });

    expect(res.status).toBe(400);
    expect(await AdminUser.countDocuments()).toBe(1);
  });
});

describe("管理者だけの操作は、管理者でなければ拒否される", () => {
  /** 参加者に見せないテーマの、書き換えを試す操作 */
  const renameTheme = async (themeId: string, auth?: string) => {
    const req = (await api(app))
      .put(`/api/themes/${themeId}`)
      .send({ title: "書き換えられたテーマ名" });
    if (auth) req.set("Authorization", auth);
    return req;
  };

  let adminAuth: string;
  let themeId: string;
  let originalTitle: string;

  beforeEach(async () => {
    // 前提: 管理者がテーマを 1 つ作っている
    adminAuth = await loginAsFirstAdmin(app);
    themeId = await createTheme(app, adminAuth);
    originalTitle = String((await Theme.findById(themeId).lean())?.title);
  });

  it("トークンが無ければ 401", async () => {
    expect((await renameTheme(themeId)).status).toBe(401);
  });

  it("不正なトークンなら 401", async () => {
    expect((await renameTheme(themeId, "Bearer not-a-real-token")).status).toBe(
      401
    );
  });

  it("管理者でない（editor の）トークンなら 403", async () => {
    // 前提: 管理者が editor を作り、その editor でログインする
    await (await api(app))
      .post("/api/auth/users")
      .set("Authorization", adminAuth)
      .send({
        name: "編集 次郎",
        email: "jiro@example.com",
        password: "editor password 123",
        role: "editor",
      })
      .expect(201);
    const editorAuth = await login(
      app,
      "jiro@example.com",
      "editor password 123"
    );

    expect((await renameTheme(themeId, editorAuth)).status).toBe(403);
  });

  it("削除された管理者のトークンなら 401", async () => {
    await AdminUser.deleteMany({});

    expect((await renameTheme(themeId, adminAuth)).status).toBe(401);
  });

  it("テーマは拒否された操作で変わっていない（対照）", async () => {
    await renameTheme(themeId);
    await renameTheme(themeId, "Bearer not-a-real-token");

    const theme = await Theme.findById(themeId).lean();
    expect(theme?.title).toBe(originalTitle);
  });

  it("管理者のトークンなら通る（対照）", async () => {
    const res = await renameTheme(themeId, adminAuth);

    expect(res.status).toBe(200);
    const theme = await Theme.findById(themeId).lean();
    expect(theme?.title).toBe("書き換えられたテーマ名");
  });
});

describe("最初の管理者の作成", () => {
  /** 最初の管理者の作成を、指定したトークンで試す */
  const initialize = async (bootstrapToken: string) =>
    (await api(app))
      .post("/api/auth/initialize")
      .set("x-admin-bootstrap-token", bootstrapToken)
      .send({
        name: "名乗る 三郎",
        email: "saburo@example.com",
        password: "another password 456",
      });

  it("ADMIN_BOOTSTRAP_TOKEN が合わなければ作れない", async () => {
    const res = await initialize("guessed-bootstrap-token");

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await AdminUser.countDocuments()).toBe(0);
  });

  it("管理者がいれば、正しいトークンでも 2 人目は作れない", async () => {
    await loginAsFirstAdmin(app);

    const res = await initialize(TEST_ENV.ADMIN_BOOTSTRAP_TOKEN);

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await AdminUser.countDocuments()).toBe(1);
  });

  it("間違ったパスワードではログインできない", async () => {
    await loginAsFirstAdmin(app);

    const res = await (await api(app))
      .post("/api/auth/login")
      .send({ email: FIRST_ADMIN.email, password: "まちがったパスワード" });

    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
  });
});

describe("MongoDB の演算子を含む入力は断る", () => {
  let themeId: string;

  beforeEach(async () => {
    // 前提: 参加者 A がスレッドを作っている
    const auth = await loginAsFirstAdmin(app);
    themeId = await createTheme(app, auth);
    await startThread(themeId, PARTICIPANT_A);
  });

  it("クエリの userId に演算子を入れると 400 で、他人のスレッドは返らない", async () => {
    const res = await (await api(app))
      .get(`/api/themes/${themeId}/chat/thread`)
      .query({ "userId[$ne]": "x" });

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain("評価の基準");
  });

  it("本文の userId に演算子を入れると 400", async () => {
    const res = await (await api(app))
      .post(`/api/themes/${themeId}/chat/messages`)
      .send({ userId: { $ne: null }, message: "演算子で他人を名乗る" });

    expect(res.status).toBe(400);
  });

  it("いいねの userId に演算子を入れると 400 で、他の参加者のいいねは消えない", async () => {
    // 前提: 参加者 A が課題に「いいね」を付けている
    const problem = await Problem.create({
      statement: "評価の基準が部署ごとに違う",
      sourceOriginId: new mongoose.Types.ObjectId(),
      sourceType: "chat",
      themeId,
    });
    const url = `/api/likes/problem/${problem._id}`;
    await (await api(app))
      .post(url)
      .send({ userId: PARTICIPANT_A })
      .expect(201);

    await (await api(app))
      .post(url)
      .send({ userId: { $ne: null } })
      .expect(400);

    const res = await (await api(app))
      .get(url)
      .query({ userId: PARTICIPANT_A })
      .expect(200);
    expect(res.body).toEqual({ liked: true, count: 1 });
  });

  it("演算子を含まない入力は通る（対照）", async () => {
    const res = await (await api(app))
      .get(`/api/themes/${themeId}/chat/thread`)
      .query({ userId: PARTICIPANT_A });

    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain("評価の基準");
  });
});
