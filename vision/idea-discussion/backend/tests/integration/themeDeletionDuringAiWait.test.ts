/**
 * AI の返事を待つ間に、管理者がテーマを削除したときの結合テスト
 *
 * 目的: 削除したテーマの意見が、DB に残らないことを確かめる
 *       （企業研修では「終了後はデータを削除できる」と約束している。services/themeDeletionService.ts）。
 * 背景: 抽出は、AI の返事が届いてから意見を保存する。その間にテーマが削除されると、
 *       削除が済んだ後に意見が保存され、テーマの無い意見として残っていた。
 *       チャットも、最初の発言では AI の返事が届いてから会話を保存するので、同じことが起きていた。
 * 仕組み: 偽の AI は、チャットと抽出の返事を返す時刻をテストが決める（決めなければ、すぐに返す）。
 *         抽出は、テストから直接始めて、終わるまで待つ（待ち時間に頼らないため）。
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
import QuestionLink from "../../models/QuestionLink.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Solution from "../../models/Solution.js";
import Theme from "../../models/Theme.js";
import { callLLM } from "../../services/llmService.js";
import { initSocketService } from "../../services/socketService.js";
import { deleteThemeWithRelatedData } from "../../services/themeDeletionService.js";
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
process.env.ALLOW_DELETE_THEME = "true";
const { default: app } = (await import("../../app.js")) as { default: Express };

const STATEMENT = "駅前の店の前は、歩道が自転車でふさがっている。";
/** 返事を待っている、抽出の AI の呼び出し */
let replies: Array<() => void>;
/** チャットの返事を、テストが届けるまで待たせるか */
let holdsChatReply: boolean;
/** 返事を待っている、チャットの AI の呼び出し */
let chatReplies: Array<() => void>;
/** テーマとスレッドのルームに送った通知の数 */
let emitted: number;
let auth: string;
let themeId: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  replies = [];
  holdsChatReply = false;
  chatReplies = [];
  emitted = 0;
  vi.mocked(callLLM).mockImplementation((async (
    _messages: unknown,
    _json: unknown,
    _model: unknown,
    options?: { purpose?: string }
  ) => {
    if (options?.purpose !== "extraction_chat") {
      if (!holdsChatReply) return "なるほど。";
      return new Promise((resolve) => {
        chatReplies.push(() => resolve("なるほど。"));
      });
    }
    return new Promise((resolve) => {
      replies.push(() =>
        resolve({
          additions: [
            { type: "problem", statement: STATEMENT },
            { type: "solution", statement: "自転車を置く場所を決める。" },
          ],
          updates: [],
        })
      );
    });
  }) as unknown as typeof callLLM);
  const room = {
    emit: () => {
      emitted += 1;
      return true;
    },
    except: () => room,
  };
  initSocketService({ to: () => room } as unknown as Server);
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);
});

/** 参加者の発言のある会話を作って抽出を始め、抽出が AI の返事を待つところまで進める */
const startExtraction = async () => {
  const sentAt = new Date(Date.UTC(2026, 11, 29, 9, 0));
  const thread = await ChatThread.create({
    themeId,
    userId: "participant-sato",
    messages: [
      {
        role: "user",
        content: "店の前、自転車で歩けないんです",
        timestamp: sentAt,
      },
      { role: "assistant", content: "なるほど。", timestamp: sentAt },
    ],
  });
  const extraction = processExtraction({
    data: {
      sourceType: "chat",
      sourceOriginId: String(thread._id),
      messageSentAt: sentAt,
    },
  });
  await vi.waitFor(() => expect(replies).toHaveLength(1), { timeout: 4000 });
  return { extraction };
};

const deleteTheme = async () => {
  await (await api(app))
    .delete(`/api/themes/${themeId}`)
    .set("Authorization", auth)
    .expect(200);
  expect(await Theme.countDocuments()).toBe(0);
};

it("抽出の返事を待つ間にテーマを削除したら、そのテーマの意見を DB に残さず、通知もしないこと", async () => {
  const { extraction } = await startExtraction();

  await deleteTheme();
  replies[0]();
  await extraction;

  expect(await Problem.countDocuments()).toBe(0);
  expect(await Solution.countDocuments()).toBe(0);
  expect(emitted).toBe(0);
});

it("最初の発言の返事を待つ間にテーマを削除したら、その会話を DB に残さず、404 を返すこと", async () => {
  holdsChatReply = true;
  const sending = (await api(app))
    .post(`/api/themes/${themeId}/chat/messages`)
    .send({
      userId: "participant-sato",
      message: "店の前、自転車で歩けないんです",
    })
    .then((res) => res.status);
  await vi.waitFor(() => expect(chatReplies).toHaveLength(1), {
    timeout: 4000,
  });

  await deleteTheme();
  chatReplies[0]();

  expect(await sending).toBe(404);
  expect(await ChatThread.countDocuments()).toBe(0);
  // 会話を保存しなかったので、抽出も始めない
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(replies).toHaveLength(0);
});

it("関連データを消してからテーマ本体を消すまでの間に保存された意見と紐付けも、消すこと", async () => {
  // 前提: 削除が課題・論点・紐付けを消し終えた後、テーマ本体を消す前に、待っていた抽出が課題を保存し、
  //       待っていた結び付けが、消えた論点への紐付けを保存した
  const question = await SharpQuestion.create({
    themeId,
    questionText: "どうすれば、駅前を歩きやすくできるだろうか？",
    status: "published",
  });
  const deleteThemeDocument = Theme.findByIdAndDelete.bind(Theme);
  const spy = vi.spyOn(Theme, "findByIdAndDelete").mockImplementationOnce(((
    id: string
  ) => {
    const saved = Problem.create({
      themeId,
      statement: STATEMENT,
      sourceOriginId: themeId,
      sourceType: "chat",
    }).then((problem) =>
      QuestionLink.create({
        questionId: question._id,
        linkedItemId: problem._id,
        linkedItemType: "problem",
        linkedItemTypeModel: "Problem",
        linkType: "prompts_question",
      })
    );
    return saved.then(() => deleteThemeDocument(id));
  }) as never);

  await deleteThemeWithRelatedData(themeId);
  spy.mockRestore();

  expect(await Theme.countDocuments()).toBe(0);
  expect(await Problem.countDocuments()).toBe(0);
  expect(await QuestionLink.countDocuments()).toBe(0);
});

/** テーマが残っているかの確かめ（services/themeExistence.ts）だけを、DB の読み取りの失敗にする */
const failThemeChecks = () => {
  const findById = Theme.findById.bind(Theme);
  return vi.spyOn(Theme, "findById").mockImplementation(((id: string) => {
    const query = findById(id);
    const select = query.select.bind(query);
    query.select = ((fields: string) => {
      if (fields === "_id") {
        return { lean: () => Promise.reject(new Error("読めない")) };
      }
      return select(fields);
    }) as never;
    return query;
  }) as never);
};

it("テーマが残っているかを読めなくても、意見を保存し、抽出済みの記録と通知まで済ませること", async () => {
  const { extraction } = await startExtraction();
  const spy = failThemeChecks();

  replies[0]();
  await extraction;
  spy.mockRestore();

  expect(await Problem.countDocuments()).toBe(1);
  expect(await Solution.countDocuments()).toBe(1);
  const thread = await ChatThread.findOne().orFail();
  expect(thread.extractedProblemIds).toHaveLength(1);
  expect(thread.extractedSolutionIds).toHaveLength(1);
  expect(emitted).toBeGreaterThan(0);
});

it("テーマが残っているかを読めなくても、保存した会話の返事を返すこと", async () => {
  const spy = failThemeChecks();

  const res = await (await api(app))
    .post(`/api/themes/${themeId}/chat/messages`)
    .send({
      userId: "participant-sato",
      message: "店の前、自転車で歩けないんです",
    });
  spy.mockRestore();

  expect(res.status).toBe(200);
  expect(await ChatThread.countDocuments()).toBe(1);
});

it("テーマを削除しなければ、今までどおり意見を保存すること（対照）", async () => {
  const { extraction } = await startExtraction();

  replies[0]();
  await extraction;

  expect((await Problem.find().lean()).map((p) => p.statement)).toEqual([
    STATEMENT,
  ]);
  expect(await Solution.countDocuments()).toBe(1);
});
