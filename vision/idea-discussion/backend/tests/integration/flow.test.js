// いどばたビジョンの通しの流れを、本物の Express と MongoDB で確かめる。
// 管理者がテーマを作る → 参加者がチャットする → 課題と解決策が抽出される
// → 管理者が重要論点を生成する → 課題・解決策が重要論点に結び付く
// LLM は fakeLlm.js に差し替える。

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

import QuestionLink from "../../models/QuestionLink.js";
import { FAKE, calls, resetFakeLlm } from "./fakeLlm.js";
import {
  DB_STARTUP_TIMEOUT,
  clearDb,
  createTheme,
  loginAsAdmin,
  setTestEnv,
  startDb,
  stopDb,
  waitFor,
} from "./helpers.js";

setTestEnv();
const { default: app } = await import("../../app.js");

beforeAll(startDb, DB_STARTUP_TIMEOUT);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  resetFakeLlm();
});

describe("いどばたビジョンの通しの流れ", () => {
  it("チャットから課題・解決策が抽出され、重要論点に結び付く", async () => {
    const auth = await loginAsAdmin(app);
    const themeId = await createTheme(app, auth);

    // 公開中のテーマとして一覧に出る
    const themes = await request(app).get("/api/themes").expect(200);
    expect(themes.body.map((t) => t._id)).toContain(themeId);

    // 参加者がチャットする（userId を渡さないと、サーバーが仮の ID を振る）
    const chat = await request(app)
      .post(`/api/themes/${themeId}/chat/messages`)
      .send({ message: "駅前にベンチが無くて困っています" })
      .expect(200);
    expect(chat.body.response).toBe(FAKE.chatReply);
    const { threadId, userId } = chat.body;
    expect(threadId).toBeTruthy();
    expect(userId).toMatch(/^temp_/);

    // 抽出は応答の後に非同期で走る
    const problems = await waitFor(async () => {
      const res = await request(app)
        .get(`/api/themes/${themeId}/problems`)
        .expect(200);
      return res.body.length > 0 && res.body;
    });
    expect(problems.map((p) => p.statement)).toContain(FAKE.problem);
    const solutions = await request(app)
      .get(`/api/themes/${themeId}/solutions`)
      .expect(200);
    expect(solutions.body.map((s) => s.statement)).toContain(FAKE.solution);

    // 本人はスレッドの中身と抽出結果を読める
    const messages = await request(app)
      .get(`/api/themes/${themeId}/chat/threads/${threadId}/messages`)
      .query({ userId })
      .expect(200);
    expect(messages.body.messages.map((m) => m.role)).toEqual([
      "user",
      "assistant",
    ]);
    const extractions = await request(app)
      .get(`/api/themes/${themeId}/chat/threads/${threadId}/extractions`)
      .query({ userId })
      .expect(200);
    expect(extractions.body.problems).toHaveLength(1);
    expect(extractions.body.solutions).toHaveLength(1);

    // 管理者が重要論点を生成する
    await request(app)
      .post(`/api/themes/${themeId}/generate-questions`)
      .set("Authorization", auth)
      .expect(202);
    const questions = await request(app)
      .get(`/api/themes/${themeId}/questions`)
      .expect(200);
    expect(questions.body.map((q) => q.questionText)).toEqual([FAKE.question]);

    // 生成の後、課題と解決策が重要論点に結び付く（linkingWorker）
    const questionId = questions.body[0]._id;
    const links = await waitFor(async () => {
      const found = await QuestionLink.find({ questionId }).lean();
      return found.length >= 2 && found;
    });
    expect(links.map((l) => l.linkType).sort()).toEqual([
      "answers_question",
      "prompts_question",
    ]);

    // LLM はチャット・抽出・重要論点・結び付けの順に呼ばれている
    const kinds = new Set(calls.map((c) => c.kind));
    expect(kinds).toEqual(
      new Set(["chat", "extraction", "questions", "linking"])
    );
  });

  it("2 人がチャットしても、抽出結果はそれぞれのスレッドにだけ付く", async () => {
    const auth = await loginAsAdmin(app);
    const themeId = await createTheme(app, auth);

    const chatAs = (userId) =>
      request(app)
        .post(`/api/themes/${themeId}/chat/messages`)
        .send({ userId, message: `${userId} の意見です` })
        .expect(200)
        .then((res) => res.body.threadId);
    const threadA = await chatAs("user-a");
    const threadB = await chatAs("user-b");

    const extractionsOf = (threadId, userId) =>
      request(app)
        .get(`/api/themes/${themeId}/chat/threads/${threadId}/extractions`)
        .query({ userId })
        .expect(200)
        .then((res) => res.body);

    // 2 つのスレッドの抽出が両方終わるのを待つ
    await waitFor(async () => {
      const [a, b] = await Promise.all([
        extractionsOf(threadA, "user-a"),
        extractionsOf(threadB, "user-b"),
      ]);
      return a.problems.length > 0 && b.problems.length > 0;
    });
    const a = await extractionsOf(threadA, "user-a");
    const b = await extractionsOf(threadB, "user-b");
    expect(a.problems).toHaveLength(1);
    expect(b.problems).toHaveLength(1);
    expect(a.problems[0]._id).not.toBe(b.problems[0]._id);
  });
});
