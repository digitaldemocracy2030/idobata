/**
 * 会話からの抽出で、AI の返した追加の項目の 1 つが保存できない形だったときの結合テスト
 *
 * 目的: 形の崩れた項目（文が空・文が無い・null）を飛ばし、同じ返事の残りの追加・更新を続けること、
 *       保存した意見を会話に「抽出済み」として記録することを確かめる。
 * 背景: 追加の項目は確かめずに保存していたので、崩れた項目で例外になり、そこで抽出が止まっていた。
 *       保存した意見を会話に記録するのは、追加と更新がすべて終わった後だったので、それまでに保存した
 *       意見が会話に記録されず、次の発言（言い直し）の抽出で、同じ意見がもう 1 つできていた。
 *       更新の項目と、取り込みの抽出でも、崩れた項目で残りが止まらないことを確かめる。
 * 仕組み: 偽の AI は、本物への指示と同じく、新しい意見を「最新の発言」の欄だけから探し、
 *         「抽出済み」として渡された意見は、もう一度抽出しない（overlappingExtraction.test.ts と同じ）。
 *         1 回目の返事だけ、2 件目に保存できない項目を混ぜる。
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

import ChatThread from "../../models/ChatThread.js";
import ImportedItem from "../../models/ImportedItem.js";
import Problem from "../../models/Problem.js";
import Solution from "../../models/Solution.js";
import { callLLM } from "../../services/llmService.js";
import { initSocketService } from "../../services/socketService.js";
import { processExtraction } from "../../workers/extractionWorker.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  clearDb,
  createTheme,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

const WORD = "歩けない";
const STATEMENT = "駅前の店の前は、歩道が自転車でふさがっている。";
const SOLUTION = "自転車を置く場所を決める。";

/** 1 回目の返事の 2 件目に混ぜる、保存できない項目（3 件目は、正しい解決策） */
let brokenItem: unknown;
let extractionCalls: number;
let themeId: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
beforeEach(async () => {
  await clearDb();
  extractionCalls = 0;
  vi.mocked(callLLM).mockImplementation((async (
    messages: { content: string }[],
    _json: unknown,
    _model: unknown,
    options?: { purpose?: string }
  ) => {
    if (options?.purpose !== "extraction_chat") return "なるほど。";
    extractionCalls += 1;
    const prompt = messages.map(({ content }) => content).join("\n");
    const latestMessage =
      prompt.match(/Latest User Message:\n---\n([\s\S]*?)\n---/)?.[1] ?? "";
    const additions: unknown[] =
      latestMessage.includes(WORD) && !prompt.includes(STATEMENT)
        ? [{ type: "problem", statement: STATEMENT }]
        : [];
    if (extractionCalls === 1) {
      additions.push(brokenItem, { type: "solution", statement: SOLUTION });
    }
    return { additions, updates: [] };
  }) as unknown as typeof callLLM);
  const room = { emit: () => true, except: () => room };
  initSocketService({ to: () => room } as unknown as Server);
  themeId = await createTheme(app, await loginAsFirstAdmin(app));
});

/** 2 回の発言がある会話を作り、発言ごとの抽出を返す */
const createThread = async () => {
  const sentAt = [0, 1].map((i) => new Date(Date.UTC(2026, 11, 29, 9, i)));
  const contents = ["店の前、自転車で歩けないんです", "本当に歩けないんですよ"];
  const thread = await ChatThread.create({
    themeId,
    userId: "participant-sato",
    messages: contents.flatMap((content, i) => [
      { role: "user", content, timestamp: sentAt[i] },
      { role: "assistant", content: "なるほど。", timestamp: sentAt[i] },
    ]),
  });
  const extract = (i: number) =>
    processExtraction({
      data: {
        sourceType: "chat",
        sourceOriginId: String(thread._id),
        messageSentAt: sentAt[i],
      },
    });
  return { threadId: thread._id, extract };
};

const BROKEN_ITEMS = [
  ["文が空の項目", { type: "problem", statement: "" }],
  ["文の無い項目", { type: "problem" }],
  ["null", null],
] as const;

it.each(BROKEN_ITEMS)(
  "追加の 2 件目が %s でも、1 件目と 3 件目を保存して、会話に記録すること",
  async (_label, item) => {
    brokenItem = item;
    const { threadId, extract } = await createThread();

    await extract(0);

    const [problem] = await Problem.find();
    const [solution] = await Solution.find();
    expect([problem.statement, solution.statement]).toEqual([
      STATEMENT,
      SOLUTION,
    ]);
    const thread = await ChatThread.findById(threadId).orFail();
    expect(thread.extractedProblemIds.map(String)).toEqual([
      String(problem._id),
    ]);
    expect(thread.extractedSolutionIds.map(String)).toEqual([
      String(solution._id),
    ]);
  }
);

it.each(BROKEN_ITEMS)(
  "追加の 2 件目が %s でも、次の発言（言い直し）の抽出で、同じ意見が 2 つにならないこと",
  async (_label, item) => {
    brokenItem = item;
    const { extract } = await createThread();

    await extract(0);
    await extract(1);

    expect((await Problem.find()).map(({ statement }) => statement)).toEqual([
      STATEMENT,
    ]);
  }
);

it("保存した後の通知で失敗しても、保存した意見は会話に記録していること", async () => {
  // 前提: 1 件目を保存した後、参加者への通知で例外になる（Socket.IO の送信の失敗）
  brokenItem = { type: "solution", statement: "ベンチを増やす。" };
  const room = {
    emit: () => {
      throw new Error("通知を送れない");
    },
    except: () => room,
  };
  initSocketService({ to: () => room } as unknown as Server);
  const { threadId, extract } = await createThread();

  await extract(0);

  const thread = await ChatThread.findById(threadId).orFail();
  expect(thread.extractedProblemIds).toHaveLength(1);
  expect(await Problem.countDocuments()).toBe(1);
});

/** 抽出の AI の返事を、決まった内容にする */
const replyToExtraction = (reply: object) => {
  vi.mocked(callLLM).mockImplementation((async (
    _messages: unknown,
    _json: unknown,
    _model: unknown,
    options?: { purpose?: string }
  ) =>
    options?.purpose?.startsWith("extraction_")
      ? reply
      : "なるほど。") as unknown as typeof callLLM);
};

it.each([
  ["null", null],
  ["ID が数値の項目", { id: 12345, type: "problem", statement: "数値の ID" }],
])("更新の 1 件目が %s でも、残りの更新を行うこと", async (_label, item) => {
  const { threadId, extract } = await createThread();
  const problem = await Problem.create({
    themeId,
    statement: "駅前の歩道が狭い。",
    sourceOriginId: threadId,
    sourceType: "chat",
  });
  await ChatThread.updateOne(
    { _id: threadId },
    { $set: { extractedProblemIds: [problem._id] } }
  );
  replyToExtraction({
    additions: [],
    updates: [
      item,
      { id: String(problem._id), type: "problem", statement: STATEMENT },
    ],
  });

  await extract(0);

  expect((await Problem.findById(problem._id).orFail()).statement).toBe(
    STATEMENT
  );
});

it("取り込みの抽出でも、崩れた追加の項目を飛ばして、残りを保存し、行を処理済みにすること", async () => {
  const row = await ImportedItem.create({
    sourceType: "tweet",
    content: "店の前、自転車で歩けないんです。置く場所を決めてほしい。",
    themeId,
    status: "pending",
  });
  replyToExtraction({
    additions: [
      { type: "problem", statement: STATEMENT },
      { type: "problem" },
      { type: "意見", statement: "種類が課題でも解決策でもない項目" },
      { type: "solution", statement: SOLUTION },
    ],
  });

  await processExtraction({
    data: { sourceType: "tweet", sourceOriginId: String(row._id) },
  });

  const processed = await ImportedItem.findById(row._id).orFail();
  expect(processed.status).toBe("completed");
  expect(processed.extractedProblemIds).toHaveLength(1);
  expect(processed.extractedSolutionIds).toHaveLength(1);
  expect(await Problem.countDocuments()).toBe(1);
  expect(await Solution.countDocuments()).toBe(1);
});

/** 取り込みの行を作って抽出し、処理した後の行を返す */
const extractImportedRow = async () => {
  const row = await ImportedItem.create({
    sourceType: "tweet",
    content: "店の前、自転車で歩けないんです。",
    themeId,
    status: "pending",
  });
  await processExtraction({
    data: { sourceType: "tweet", sourceOriginId: String(row._id) },
  });
  return ImportedItem.findById(row._id).orFail();
};

it("取り込みの抽出で、返った項目がすべて崩れていたら、行を失敗にすること", async () => {
  replyToExtraction({ additions: [{ type: "problem" }, null] });

  const processed = await extractImportedRow();

  expect(processed.status).toBe("failed");
  expect(processed.errorMessage).toBeTruthy();
  expect(await Problem.countDocuments()).toBe(0);
});

it("取り込みの抽出で、意見が 1 件も返らなければ、今までどおり行を処理済みにすること（対照）", async () => {
  replyToExtraction({ additions: [] });

  expect((await extractImportedRow()).status).toBe("completed");
});

it.each([
  ["会話", async () => (await createThread()).extract(0)],
  ["取り込み", extractImportedRow],
])(
  "%sの抽出で、崩れた項目の本文を、既定ではログに出さないこと",
  async (_label, run) => {
    // 本文には参加者の発言が入る（utils/llmContentLog.ts）
    vi.stubEnv("LLM_LOG_CONTENT", undefined);
    const logged = (["log", "warn", "error"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {})
    );
    replyToExtraction({ additions: [{ type: "意見", statement: STATEMENT }] });

    await run();

    const output = JSON.stringify(logged.flatMap((spy) => spy.mock.calls));
    expect(output).toContain("Invalid addition item");
    expect(output).not.toContain(STATEMENT);
  }
);
