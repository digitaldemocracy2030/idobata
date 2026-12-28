/**
 * 同じ会話の抽出が重なったときの結合テスト（Issue #512）
 *
 * 目的: 参加者が続けて発言しても、同じ意見が 2 つできず、どの発言の意見も抜けないことを確かめる。
 * 仕組み: 偽の AI は、返す時刻をテストが決める。本物への指示と同じく、新しい意見を「最新の発言」の欄だけから探し、
 *         「抽出済み」として渡された意見は、もう一度抽出しない。
 */
import type { Express } from "express";
import type { Server } from "socket.io";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/llmService.js")>()),
  callLLM: vi.fn(),
}));

import ChatThread from "../../models/ChatThread.js";
import Problem from "../../models/Problem.js";
import { callLLM } from "../../services/llmService.js";
import { initSocketService } from "../../services/socketService.js";
import { processExtraction } from "../../workers/extractionWorker.js";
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

/** 発言に含まれる語と、偽の AI がそこから抽出する意見 */
const OPINIONS = [
  {
    word: "歩けない",
    statement: "駅前の店の前は、歩道が自転車でふさがっている。",
  },
  { word: "暗い", statement: "駅の裏の道は、夜に明かりが足りない。" },
];

/** 返事を待っている抽出の AI の呼び出し（始まった順） */
interface ExtractionCall {
  latestMessage: string;
  reply: () => void;
  fail: () => void;
}
let calls: ExtractionCall[];
let auth: string;
let themeId: string;

const extractFrom = (prompt: string, latestMessage: string) => ({
  additions: OPINIONS.filter(
    ({ word, statement }) =>
      latestMessage.includes(word) && !prompt.includes(statement)
  ).map(({ statement }) => ({ type: "problem", statement })),
  updates: [],
});

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  calls = [];
  vi.mocked(callLLM).mockImplementation((async (
    messages: { content: string }[],
    _json: unknown,
    _model: unknown,
    options?: { purpose?: string }
  ) => {
    if (options?.purpose !== "extraction_chat") return "なるほど。";
    const prompt = messages.map(({ content }) => content).join("\n");
    const latestMessage =
      prompt.match(/Latest User Message:\n---\n([\s\S]*?)\n---/)?.[1] ?? "";
    return new Promise((resolve, reject) => {
      calls.push({
        latestMessage,
        reply: () => resolve(extractFrom(prompt, latestMessage)),
        fail: () => reject(new Error("AI が応答しない")),
      });
    });
  }) as unknown as typeof callLLM);
  const room = { emit: () => true, except: () => room };
  initSocketService({ to: () => room } as unknown as Server);
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);
});

const say = async (message: string, userId = "uuid-佐藤") => {
  await (await api(app))
    .post(`/api/themes/${themeId}/chat/messages`)
    .send({ userId, message })
    .expect(200);
};

const waitForCalls = (count: number) =>
  vi.waitFor(() => expect(calls).toHaveLength(count), { timeout: 4000 });

/** 会話に記録された意見の数を待つ。抽出の保存が次のテストに残らないように、テストの終わりで必ず待つ */
const waitForExtracted = (count: number, userId = "uuid-佐藤") =>
  vi.waitFor(
    async () =>
      expect(
        (await ChatThread.findOne({ userId }).orFail()).extractedProblemIds
      ).toHaveLength(count),
    { timeout: 4000 }
  );

/** 始まるはずのない抽出が、始まっていないことを見るための間 */
const pause = () => new Promise((resolve) => setTimeout(resolve, 200));

const statements = async () =>
  (await Problem.find().sort({ createdAt: 1 })).map(
    ({ statement }) => statement
  );

/** 抽出を直接呼び、終わりを待てるようにする */
const createThread = async (contents: string[]) => {
  const sentAt = contents.map((_, i) => new Date(Date.UTC(2026, 11, 28, 9, i)));
  const thread = await ChatThread.create({
    themeId,
    userId: "uuid-佐藤",
    messages: contents.flatMap((content, i) => [
      { role: "user", content, timestamp: sentAt[i] },
      { role: "assistant", content: "なるほど。", timestamp: sentAt[i] },
    ]),
  });
  return sentAt.map(
    (messageSentAt) => () =>
      processExtraction({
        data: {
          sourceType: "chat",
          sourceOriginId: String(thread._id),
          messageSentAt,
        },
      })
  );
};

it("抽出の途中で言い直しても、同じ意見は 2 つできず、非公開にすれば内容が残らない", async () => {
  await say("店の前、自転車で歩けないんです");
  await waitForCalls(1);
  await say("本当に歩けないんですよ");
  await pause();
  expect(calls).toHaveLength(1);
  calls[0].reply();
  await waitForCalls(2);
  calls[1].reply();
  await waitForExtracted(1);
  // 2 回目の抽出の後に、もう 1 回抽出して、2 回目が終わったことを確かめる
  await say("以上です");
  await waitForCalls(3);
  calls[2].reply();
  expect(await statements()).toEqual([OPINIONS[0].statement]);

  const problem = await Problem.findOne().orFail();
  await (await api(app))
    .post(`/api/themes/${themeId}/opinions/problem/${problem._id}/hide`)
    .set("Authorization", auth)
    .send({ reason: "personal_info" })
    .expect(200);
  const page = await (await api(app))
    .get(`/api/themes/${themeId}/detail`)
    .expect(200);
  expect(JSON.stringify(page.body)).not.toContain(OPINIONS[0].statement);
});

it("順番を待つ間に次の発言が届いても、間の発言の意見が抜けない", async () => {
  await say("店の前、自転車で歩けないんです");
  await waitForCalls(1);
  await say("裏の道は暗いです");
  await say("今日は晴れですね");
  await pause();
  for (const index of [0, 1, 2]) {
    await waitForCalls(index + 1);
    calls[index].reply();
  }
  await waitForExtracted(2);
  expect(calls.map(({ latestMessage }) => latestMessage)).toEqual([
    "店の前、自転車で歩けないんです",
    "裏の道は暗いです",
    "今日は晴れですね",
  ]);
  expect(await statements()).toEqual(OPINIONS.map((o) => o.statement));
});

it("前の抽出が失敗しても、待っていた抽出は走る", async () => {
  const [first, second] = await createThread(["歩けない", "暗い"]);
  const running = [first(), second()];
  await waitForCalls(1);
  calls[0].fail();
  await waitForCalls(2);
  calls[1].reply();
  await Promise.all(running);
  expect(await statements()).toEqual([OPINIONS[1].statement]);
});

it("抽出の Promise は、自分の番が終わってから解決する", async () => {
  const [first, second] = await createThread(["歩けない", "暗い"]);
  const running = first();
  let finished = false;
  const waiting = second().then(() => {
    finished = true;
  });
  await waitForCalls(1);
  calls[0].reply();
  await running;
  await waitForCalls(2);
  expect(finished).toBe(false);
  calls[1].reply();
  await waiting;
  expect(await statements()).toHaveLength(2);
});

it("別の参加者の抽出は待たせない", async () => {
  await say("歩けない", "uuid-佐藤");
  await waitForCalls(1);
  await say("暗い", "uuid-高橋");
  await waitForCalls(2);
  for (const call of calls) call.reply();
  await waitForExtracted(1, "uuid-佐藤");
  await waitForExtracted(1, "uuid-高橋");
});
