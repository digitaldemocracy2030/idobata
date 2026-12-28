/**
 * 意見の文を直したときの、重要論点との紐付けの結合テスト
 *
 * 目的: 紐付けと画面への通知が、直す前の文のまま残らないことを確かめる。
 * 仕組み: 偽の AI は、返す時刻をテストが決める。文は、本番と同じ抽出の「更新」で直す。
 */
import type { Server } from "socket.io";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/llmService.js")>()),
  callLLM: vi.fn(),
}));

import ChatThread from "../../models/ChatThread.js";
import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Theme from "../../models/Theme.js";
import { callLLM } from "../../services/llmService.js";
import { initSocketService } from "../../services/socketService.js";
import { processExtraction } from "../../workers/extractionWorker.js";
import {
  linkItemToQuestions,
  linkQuestionToAllItems,
} from "../../workers/linkingWorker.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import { clearDb } from "./helpers.js";

const OLD = "直す前の文";
const NEW = "直した後の文";

/** 返事を待っている、結び付けの AI の呼び出し（始まった順） */
let calls: { prompt: string; reply: (judgement: object) => void }[];
let emitted: string[];
let themeId: string;
let problemId: string;
let questionId: string;

const relevant = (rationale: string) => ({
  is_relevant: true,
  link_type: "prompts_question",
  relevanceScore: 0.9,
  rationale,
});
const irrelevant = {
  is_relevant: false,
  link_type: null,
  relevanceScore: 0,
  rationale: "",
};

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  calls = [];
  emitted = [];
  vi.mocked(callLLM).mockImplementation(((
    messages: { content: string }[],
    _json: unknown,
    _model: unknown,
    options?: { purpose?: string }
  ) =>
    options?.purpose === "extraction_chat"
      ? Promise.resolve({
          additions: [],
          updates: [{ id: problemId, type: "problem", statement: NEW }],
        })
      : new Promise((resolve) => {
          calls.push({
            prompt: messages.map(({ content }) => content).join("\n"),
            reply: resolve,
          });
        })) as unknown as typeof callLLM);
  const room = {
    emit: (_event: string, body: unknown) => {
      emitted.push(JSON.stringify(body));
      return true;
    },
    except: () => room,
  };
  initSocketService({ to: () => room } as unknown as Server);

  const theme = await Theme.create({ title: "駅前の道" });
  themeId = String(theme._id);
  const thread = await ChatThread.create({
    themeId,
    userId: "uuid-佐藤",
    messages: [{ role: "user", content: "言い直します" }],
  });
  const problem = await Problem.create({
    themeId,
    statement: OLD,
    sourceType: "chat",
    sourceOriginId: thread._id,
  });
  problemId = String(problem._id);
  await ChatThread.updateOne(
    { _id: thread._id },
    { extractedProblemIds: [problemId] }
  );
  questionId = await createQuestion("駐輪場をどうするか？");
});

const createQuestion = async (questionText: string) =>
  String(
    (await SharpQuestion.create({ themeId, questionText, status: "published" }))
      ._id
  );

/** 本人が発言して、文が直る。直した後の文での結び付けが、裏で始まる */
const edit = async () => {
  const thread = await ChatThread.findOne().orFail();
  await processExtraction({
    data: { sourceType: "chat", sourceOriginId: String(thread._id) },
  });
  expect((await Problem.findOne().orFail()).statement).toBe(NEW);
};

const waitForCall = async (index: number) => {
  await vi.waitFor(() => expect(calls.length).toBeGreaterThan(index), {
    timeout: 4000,
  });
  return calls[index];
};
/** 直した後の文での結び付けが終わると、画面に通知が届く */
const waitForNewText = () =>
  vi.waitFor(() => expect(emitted.join()).toContain(NEW), { timeout: 4000 });
const rationales = async () =>
  (await QuestionLink.find()).map(({ rationale }) => rationale);

it("直す前の文での判定が後から届いても、直した後の文での判定を上書きしない", async () => {
  const linking = linkItemToQuestions(problemId, "problem");
  const before = await waitForCall(0);
  await edit();
  const after = await waitForCall(1);
  expect(before.prompt).toContain(OLD);
  expect(after.prompt).toContain(NEW);

  after.reply(relevant("新しい文での判定"));
  await waitForNewText();
  before.reply(relevant("古い文での判定"));
  await linking;

  expect(await rationales()).toEqual(["新しい文での判定"]);
  // 直す前の文も、画面に送らない
  expect(emitted.join()).not.toContain(OLD);
});

it("直した後の文が論点と関係なければ、後から届いた古い判定で結び付けない", async () => {
  const linking = linkItemToQuestions(problemId, "problem");
  const before = await waitForCall(0);
  await edit();
  (await waitForCall(1)).reply(irrelevant);
  await waitForNewText();
  before.reply(relevant("古い文での判定"));
  await linking;

  expect(await rationales()).toEqual([]);
});

it("直した後の文が論点と関係なければ、直す前の文で作った紐付けを消す", async () => {
  const other = await createQuestion("別の論点？");
  const linking = linkItemToQuestions(problemId, "problem");
  (await waitForCall(0)).reply(relevant("古い文での判定"));
  (await waitForCall(1)).reply(relevant("古い文での判定"));
  await linking;
  expect(await rationales()).toHaveLength(2);

  await edit();
  (await waitForCall(2)).reply(irrelevant);
  (await waitForCall(3)).reply(relevant("新しい文での判定"));
  await waitForNewText();

  const links = await QuestionLink.find();
  expect(links.map((l) => [String(l.questionId), l.rationale])).toEqual([
    [other, "新しい文での判定"],
  ]);
});

it("途中で文が直ったら、残りの論点に直す前の文を渡さない", async () => {
  await createQuestion("別の論点？");
  const linking = linkItemToQuestions(problemId, "problem");
  const before = await waitForCall(0);
  await edit();
  (await waitForCall(1)).reply(relevant("新しい文での判定"));
  before.reply(relevant("古い文での判定"));
  await linking;
  (await waitForCall(2)).reply(relevant("新しい文での判定"));
  await waitForNewText();

  expect(calls.filter(({ prompt }) => prompt.includes(OLD))).toHaveLength(1);
  expect(await rationales()).toEqual(["新しい文での判定", "新しい文での判定"]);
});

it("論点を作った後の一括の結び付けでも、古い文での判定を残さない", async () => {
  const linking = linkQuestionToAllItems(questionId);
  const before = await waitForCall(0);
  await edit();
  (await waitForCall(1)).reply(relevant("新しい文での判定"));
  await waitForNewText();
  before.reply(relevant("古い文での判定"));
  await linking;

  expect(await rationales()).toEqual(["新しい文での判定"]);
});
