/**
 * 下書きの重要論点の削除が途中で止まった後の、作り直しの結合テスト
 *
 * 目的: 作り直しで保存した論点が、必ず公開できることと、公開した論点を、遅れて動いた削除が消さないことを確かめる。
 * 仕組み: AI だけを偽物にし、作り直しと公開は API から行う。
 */
import type { Express } from "express";
import type { Server } from "socket.io";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/llmService.js")>()),
  callLLM: vi.fn(),
}));

import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import { callLLM } from "../../services/llmService.js";
import { deleteDraftQuestionWithRelatedData } from "../../services/questionDraftService.js";
import { initSocketService } from "../../services/socketService.js";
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

const A = "駐輪場をどうするか？";
const B = "夜の明かりをどうするか？";

let auth: string;
let themeId: string;
/** 次の生成で、偽の AI が返す論点の文 */
let generated: string[];

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
afterEach(() => vi.restoreAllMocks());
beforeEach(async () => {
  await clearDb();
  vi.mocked(callLLM).mockImplementation((async (
    _messages: unknown,
    _json: unknown,
    _model: unknown,
    options?: { purpose?: string }
  ) =>
    options?.purpose === "question_generation"
      ? {
          questions: generated.map((question) => ({
            question,
            tagLine: "",
            tags: [],
          })),
        }
      : {
          is_relevant: true,
          link_type: "prompts_question",
          relevanceScore: 0.9,
          rationale: "関連がある",
        }) as unknown as typeof callLLM);
  const room = { emit: () => true, except: () => room };
  initSocketService({ to: () => room } as unknown as Server);
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);
  await Problem.create({
    themeId,
    statement: "駅前の歩道が自転車でふさがっている。",
    sourceOriginId: "507f1f77bcf86cd799439011",
    sourceType: "chat",
  });
});

const post = async (path: string, body: object = {}) =>
  (await api(app))
    .post(`/api/themes/${themeId}${path}`)
    .set("Authorization", auth)
    .send(body);

/** 作り直し、保存した論点への意見の結び付けが終わるまで待つ */
const regenerate = async (...questions: string[]) => {
  generated = questions;
  const { status } = await post("/generate-questions");
  if (status < 300) {
    for (const questionText of questions) {
      const { _id } = await find(questionText);
      await vi.waitFor(async () =>
        expect(await QuestionLink.countDocuments({ questionId: _id })).toBe(1)
      );
    }
  }
  return status;
};
const find = (questionText: string) =>
  SharpQuestion.findOne({ themeId, questionText }).orFail();

/** 論点 A の下書きを消す途中で DB の操作が失敗し、A に削除の印が残った状態にする */
const leaveHalfDeletedA = async () => {
  expect(await regenerate(A)).toBeLessThan(300);
  vi.spyOn(QuestionLink, "deleteMany").mockImplementationOnce(() => {
    throw new Error("DB の接続が切れた");
  });
  expect(await regenerate(B)).toBe(500);
  expect((await find(A)).deletionStartedAt).toBeDefined();
};

it("削除が途中で止まった下書きと同じ文の論点を作り直すと、1 件ずつ公開できる", async () => {
  await leaveHalfDeletedA();
  expect(await regenerate(A)).toBeLessThan(300);

  const { status } = await post(`/questions/${(await find(A))._id}/publish`);
  expect(status).toBe(200);
  expect((await find(A)).status).toBe("published");
});

it("削除が途中で止まった下書きと同じ文の論点を作り直すと、まとめて公開できる", async () => {
  await leaveHalfDeletedA();
  expect(await regenerate(A, B)).toBeLessThan(300);

  await post("/questions/drafts/publish", { mode: "add" });
  expect((await find(A)).status).toBe("published");
  expect((await find(B)).status).toBe("published");
});

it("作り直しで生成されなかった、削除が途中で止まった下書きは、消える", async () => {
  await leaveHalfDeletedA();
  expect(await regenerate(B)).toBeLessThan(300);
  expect(await SharpQuestion.countDocuments({ questionText: A })).toBe(0);
});

it("削除が遅れている間に、作り直しで下書きに戻って公開された論点は、消さない", async () => {
  expect(await regenerate(A)).toBeLessThan(300);
  const { _id } = await find(A);
  // 操作の印の期限が切れた後も動いている削除の代わりに、印を取らずに直接呼ぶ
  let resume = () => {};
  vi.spyOn(QuestionLink, "deleteMany").mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        resume = resolve;
      }) as never
  );
  const late = deleteDraftQuestionWithRelatedData(themeId, String(_id));
  await vi.waitFor(async () =>
    expect((await find(A)).deletionStartedAt).toBeDefined()
  );
  expect(await regenerate(A)).toBeLessThan(300);
  expect((await post(`/questions/${_id}/publish`)).status).toBe(200);
  resume();

  expect(await late).toBe(false);
  expect((await find(A)).status).toBe("published");
});
