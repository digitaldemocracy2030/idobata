/**
 * 同じ会話の抽出が重なったときの結合テスト（Issue #512）
 *
 * 目的: 参加者が続けて発言しても、同じ意見が 2 つできず、非公開にした意見と同じ内容が公開のまま残らないことを確かめる。
 * 仕組み: 偽の AI は、返す時刻をテストが決める。「抽出済み」として渡された意見は、もう一度抽出しない。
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

const STATEMENT = "駅前の店の前は、自転車で歩けない。";

/** 返事を待っている抽出の AI の呼び出し（始まった順） */
interface ExtractionCall {
  prompt: string;
  reply: () => void;
  fail: () => void;
}
let calls: ExtractionCall[];
let auth: string;
let themeId: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  calls = [];
  vi.mocked(callLLM).mockImplementation((async (
    messages: unknown,
    _json: unknown,
    _model: unknown,
    options?: { purpose?: string }
  ) => {
    if (options?.purpose !== "extraction_chat") return "なるほど。";
    const prompt = JSON.stringify(messages);
    return new Promise((resolve, reject) => {
      calls.push({
        prompt,
        reply: () =>
          resolve({
            additions: prompt.includes(STATEMENT)
              ? []
              : [{ type: "problem", statement: STATEMENT }],
            updates: [],
          }),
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

/** 始まるはずのない抽出が、始まっていないことを見るための間 */
const pause = () => new Promise((resolve) => setTimeout(resolve, 200));

it("抽出の途中で続けて発言しても、同じ意見は 2 つできず、非公開にすれば内容が残らない", async () => {
  await say("店の前、自転車で歩けないんです");
  await waitForCalls(1);
  await say("そうなんですよ");
  await say("毎朝です");
  await pause();
  expect(calls).toHaveLength(1);

  calls[0].reply();
  await waitForCalls(2);
  // 待つ間の 2 つの発言を 1 回で読み、前の抽出の結果も「抽出済み」として渡す
  expect(calls[1].prompt).toContain("そうなんですよ");
  expect(calls[1].prompt).toContain("毎朝です");
  expect(calls[1].prompt).toContain(STATEMENT);
  calls[1].reply();
  await pause();
  expect(calls).toHaveLength(2);

  const problems = await Problem.find();
  expect(problems).toHaveLength(1);
  await (await api(app))
    .post(`/api/themes/${themeId}/opinions/problem/${problems[0]._id}/hide`)
    .set("Authorization", auth)
    .send({ reason: "personal_info" })
    .expect(200);
  const page = await (await api(app))
    .get(`/api/themes/${themeId}/detail`)
    .expect(200);
  expect(JSON.stringify(page.body)).not.toContain(STATEMENT);
});

it("前の抽出が失敗しても、待っていた抽出は走る。終わった後の発言も抽出する", async () => {
  await say("店の前、自転車で歩けないんです");
  await waitForCalls(1);
  await say("そうなんですよ");
  await pause();
  calls[0].fail();
  await waitForCalls(2);
  calls[1].reply();
  await vi.waitFor(async () =>
    expect(
      (await ChatThread.findOne().orFail()).extractedProblemIds
    ).toHaveLength(1)
  );
  await pause();
  await say("もう 1 つあります");
  await waitForCalls(3);
  calls[2].reply();
  await pause();
  expect(await Problem.countDocuments()).toBe(1);
});

it("待っていた抽出の途中で発言しても、重ならない", async () => {
  await say("発言1");
  await waitForCalls(1);
  await say("発言2");
  await pause();
  calls[0].reply();
  await waitForCalls(2);
  await say("発言3");
  await pause();
  expect(calls).toHaveLength(2);
  calls[1].reply();
  await waitForCalls(3);
  expect(calls[2].prompt).toContain("発言3");
  calls[2].reply();
  await pause();
  expect(await Problem.countDocuments()).toBe(1);
});

it("別の参加者の抽出は待たせない", async () => {
  await say("発言", "uuid-佐藤");
  await waitForCalls(1);
  await say("発言", "uuid-高橋");
  await waitForCalls(2);
  for (const call of calls) call.reply();
  await pause();
});

it("待つ抽出の Promise は、その発言を読む抽出が終わってから解決する", async () => {
  const thread = await ChatThread.create({
    themeId,
    userId: "uuid-佐藤",
    messages: [{ role: "user", content: "発言" }],
  });
  const job = {
    data: { sourceType: "chat", sourceOriginId: String(thread._id) },
  };
  const first = processExtraction(job);
  let finished = false;
  const second = processExtraction(job).then(() => {
    finished = true;
  });
  await waitForCalls(1);
  calls[0].reply();
  await first;
  await waitForCalls(2);
  expect(finished).toBe(false);
  calls[1].reply();
  await second;
  expect(await Problem.countDocuments()).toBe(1);
});
