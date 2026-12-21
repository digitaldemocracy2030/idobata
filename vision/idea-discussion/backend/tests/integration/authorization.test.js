// 「NG であるべきものが NG になる」ことを、本物の Express と MongoDB で確かめる。
// 正常系だけのテストでは、拒否すべき操作が通ってしまう不具合を捕まえられない。

import request from "supertest";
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
  const original = await importOriginal();
  const { fakeCallLLM } = await import("./fakeLlm.js");
  return { ...original, callLLM: fakeCallLLM };
});
vi.mock("../../services/socketService.js", () => ({
  emitNewExtraction: vi.fn(),
  emitExtractionUpdate: vi.fn(),
}));

import mongoose from "mongoose";
import AdminUser from "../../models/AdminUser.js";
import {
  DB_STARTUP_TIMEOUT,
  TEST_ENV,
  clearDb,
  createTheme,
  loginAsAdmin,
  setTestEnv,
  startDb,
  stopDb,
} from "./helpers.js";

setTestEnv();
const { default: app } = await import("../../app.js");

beforeAll(startDb, DB_STARTUP_TIMEOUT);
afterAll(stopDb);
beforeEach(clearDb);

// beforeEach で作った管理者で、もう一度ログインしてトークンを得る
async function loginAsAdminAgain() {
  const res = await request(app)
    .post("/api/auth/login")
    .send({
      email: "admin@example.com",
      password: "correct horse battery staple",
    })
    .expect(200);
  return `Bearer ${res.body.token}`;
}

// 参加者 A がチャットしてスレッドを作る
async function startThread(themeId, userId) {
  const res = await request(app)
    .post(`/api/themes/${themeId}/chat/messages`)
    .send({ userId, message: "A さんの本音です" })
    .expect(200);
  return res.body.threadId;
}

describe("参加者のチャットは本人しか読み書きできない", () => {
  let themeId;
  let threadId;

  beforeEach(async () => {
    const auth = await loginAsAdmin(app);
    themeId = await createTheme(app, auth);
    threadId = await startThread(themeId, "user-a");
  });

  it("他の参加者はメッセージを読めない", async () => {
    await request(app)
      .get(`/api/themes/${themeId}/chat/threads/${threadId}/messages`)
      .query({ userId: "user-b" })
      .expect(403);
  });

  it("userId を付けずにメッセージを読めない", async () => {
    const res = await request(app).get(
      `/api/themes/${themeId}/chat/threads/${threadId}/messages`
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.messages).toBeUndefined();
  });

  it("他の参加者は抽出結果を読めない", async () => {
    await request(app)
      .get(`/api/themes/${themeId}/chat/threads/${threadId}/extractions`)
      .query({ userId: "user-b" })
      .expect(403);
  });

  it("他の参加者はスレッドに書き込めない", async () => {
    await request(app)
      .post(`/api/themes/${themeId}/chat/messages`)
      .send({ userId: "user-b", threadId, message: "乗っ取り" })
      .expect(403);
  });

  it("別のテーマのパスからは、スレッドを読めないし書けない", async () => {
    const auth = await loginAsAdminAgain();
    const otherThemeId = await createTheme(app, auth);
    await request(app)
      .get(`/api/themes/${otherThemeId}/chat/threads/${threadId}/messages`)
      .query({ userId: "user-a" })
      .expect(403);
    await request(app)
      .get(`/api/themes/${otherThemeId}/chat/threads/${threadId}/extractions`)
      .query({ userId: "user-a" })
      .expect(403);
    await request(app)
      .post(`/api/themes/${otherThemeId}/chat/messages`)
      .send({ userId: "user-a", threadId, message: "別のテーマから" })
      .expect(403);
  });

  it("本人は同じスレッドに続けて書ける（対照）", async () => {
    const res = await request(app)
      .post(`/api/themes/${themeId}/chat/messages`)
      .send({ userId: "user-a", threadId, message: "続きです" })
      .expect(200);
    expect(res.body.threadId).toBe(threadId);
    const messages = await request(app)
      .get(`/api/themes/${themeId}/chat/threads/${threadId}/messages`)
      .query({ userId: "user-a" })
      .expect(200);
    expect(messages.body.messages).toHaveLength(4);
  });

  it("本人は読める（対照）", async () => {
    await request(app)
      .get(`/api/themes/${themeId}/chat/threads/${threadId}/messages`)
      .query({ userId: "user-a" })
      .expect(200);
  });
});

describe("管理者だけの操作は、管理者でなければ拒否される", () => {
  let themeId;
  let adminAuth;

  beforeEach(async () => {
    adminAuth = await loginAsAdmin(app);
    themeId = await createTheme(app, adminAuth);
  });

  // [メソッド, パス, 送る本文]
  // 存在しない ID でも構わない（認証と認可はハンドラより先に断る）
  const questionId = new mongoose.Types.ObjectId().toString();
  const adminOnly = () => [
    ["post", "/api/themes", { title: "t", slug: "s" }],
    ["put", `/api/themes/${themeId}`, { title: "書き換え" }],
    ["delete", `/api/themes/${themeId}`, undefined],
    ["post", `/api/themes/${themeId}/generate-questions`, undefined],
    ["put", "/api/site-config", { title: "書き換え" }],
    ["post", "/api/auth/users", { name: "n", email: "e@example.com" }],
    ["post", `/api/themes/${themeId}/import/generic`, { items: [] }],
    ["post", `/api/themes/${themeId}/embeddings/generate`, undefined],
    ["get", `/api/themes/${themeId}/search`, undefined],
    ["post", `/api/themes/${themeId}/cluster`, undefined],
    ["post", `/api/questions/${questionId}/embeddings/generate`, undefined],
    ["get", `/api/questions/${questionId}/search`, undefined],
    ["post", `/api/questions/${questionId}/cluster`, undefined],
    ...[
      "generate-policy",
      "generate-digest",
      "generate-visual-report",
      "generate-report",
      "generate-debate-analysis",
    ].map((action) => [
      "post",
      `/api/themes/${themeId}/questions/${questionId}/${action}`,
      undefined,
    ]),
  ];

  it("トークンが無ければ 401", async () => {
    for (const [method, path, body] of adminOnly()) {
      const res = await request(app)[method](path).send(body);
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("不正なトークンなら 401", async () => {
    for (const [method, path, body] of adminOnly()) {
      const res = await request(app)
        [method](path)
        .set("Authorization", "Bearer not-a-valid-token")
        .send(body);
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("管理者でない（editor の）トークンなら 403", async () => {
    await AdminUser.create({
      name: "編集者",
      email: "editor@example.com",
      password: "editor-password",
      role: "editor",
    });
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: "editor@example.com", password: "editor-password" })
      .expect(200);
    for (const [method, path, body] of adminOnly()) {
      const res = await request(app)
        [method](path)
        .set("Authorization", `Bearer ${login.body.token}`)
        .send(body);
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  it("削除された管理者のトークンなら 401", async () => {
    await AdminUser.deleteMany({});
    const res = await request(app)
      .post("/api/themes")
      .set("Authorization", adminAuth)
      .send({ title: "t", slug: "deleted-admin" });
    expect(res.status).toBe(401);
  });

  it("管理者のトークンなら通る（対照）", async () => {
    await request(app)
      .post("/api/themes")
      .set("Authorization", adminAuth)
      .send({ title: "t", slug: "by-admin" })
      .expect(201);
  });

  it("テーマは拒否された操作で変わっていない（対照）", async () => {
    await request(app)
      .put(`/api/themes/${themeId}`)
      .send({ title: "書き換え" })
      .expect(401);
    const res = await request(app).get(`/api/themes/${themeId}`).expect(200);
    expect(res.body.title).not.toBe("書き換え");
  });
});

describe("最初の管理者の作成", () => {
  const admin = {
    name: "誰か",
    email: "someone@example.com",
    password: "some-password",
  };

  it("ADMIN_BOOTSTRAP_TOKEN が合わなければ作れない", async () => {
    await request(app)
      .post("/api/auth/initialize")
      .set("x-admin-bootstrap-token", "wrong-token")
      .send(admin)
      .expect(401);
    expect(await AdminUser.countDocuments()).toBe(0);
  });

  it("管理者がいれば、正しいトークンでも 2 人目は作れない", async () => {
    await loginAsAdmin(app);
    await request(app)
      .post("/api/auth/initialize")
      .set("x-admin-bootstrap-token", TEST_ENV.ADMIN_BOOTSTRAP_TOKEN)
      .send(admin)
      .expect(403);
    expect(await AdminUser.countDocuments()).toBe(1);
  });

  it("間違ったパスワードではログインできない", async () => {
    await loginAsAdmin(app);
    await request(app)
      .post("/api/auth/login")
      .send({ email: "admin@example.com", password: "wrong" })
      .expect(401);
  });
});

describe("MongoDB の演算子を含む入力は断る", () => {
  let themeId;

  beforeEach(async () => {
    const auth = await loginAsAdmin(app);
    themeId = await createTheme(app, auth);
    await startThread(themeId, "user-a");
  });

  it("クエリの userId に演算子を入れると 400 で、他人のスレッドは返らない", async () => {
    const res = await request(app)
      .get(`/api/themes/${themeId}/chat/thread`)
      .query({ "userId[$ne]": "nobody" });
    expect(res.status).toBe(400);
    expect(res.body.messages).toBeUndefined();
  });

  it("本文に演算子を入れると 400", async () => {
    await request(app)
      .post("/api/auth/login")
      .send({ email: { $ne: null }, password: "x" })
      .expect(400);
  });

  it("演算子を含まない入力は通る（対照）", async () => {
    const res = await request(app)
      .get(`/api/themes/${themeId}/chat/thread`)
      .query({ userId: "user-a" })
      .expect(200);
    expect(res.body.messages.length).toBeGreaterThan(0);
  });
});
