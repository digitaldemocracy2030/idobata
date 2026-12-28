/**
 * 意見と論点の結び付けの途中で、管理者が論点を取り下げたときの結合テスト
 *
 * 目的: 取り下げた論点には、取り下げの後から紐付けが足されも消されもしないことを確かめる
 *       （issue #272。取り下げ時点の記録を変えないため）。
 * 背景: 結び付けは、始めたときに読んだ論点の状態だけを見ていたので、AI の判定を待つ間に
 *       取り下げられた論点にも、判定が届いた時点で紐付けを保存していた。
 * 仕組み: 偽の AI は、返す時刻をテストが決める。
 */
import mongoose from "mongoose";
import type { Server } from "socket.io";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/llmService.js")>()),
  callLLM: vi.fn(),
}));

import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Theme from "../../models/Theme.js";
import { callLLM } from "../../services/llmService.js";
import { withdrawActiveQuestion } from "../../services/questionSetService.js";
import { initSocketService } from "../../services/socketService.js";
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

const relevant = (rationale: string) => ({
  is_relevant: true,
  link_type: "prompts_question",
  relevanceScore: 0.9,
  rationale,
});
const irrelevant = {
  is_relevant: false,
  link_type: "prompts_question",
  relevanceScore: 0.1,
  rationale: "関係がない",
};

/** 返事を待っている、結び付けの AI の呼び出し（始まった順） */
let replies: Array<(judgement: object) => void>;
let themeId: string;
let questionId: string;
let problemId: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  replies = [];
  vi.mocked(callLLM).mockReset();
  vi.mocked(callLLM).mockImplementation(
    (() =>
      new Promise((resolve) => {
        replies.push(resolve);
      })) as unknown as typeof callLLM
  );
  const room = { emit: () => true, except: () => room };
  initSocketService({ to: () => room } as unknown as Server);
  themeId = String(
    (await Theme.create({ title: "駅前の広場をどう使うか", status: "active" }))
      ._id
  );
  questionId = String(
    (
      await SharpQuestion.create({
        themeId,
        questionText: "どうすれば、駅前を歩きやすくできるだろうか？",
        status: "published",
      })
    )._id
  );
  problemId = String(
    (
      await Problem.create({
        themeId,
        statement: "駅前の店の前は、歩道が自転車でふさがっている。",
        sourceOriginId: new mongoose.Types.ObjectId(),
        sourceType: "chat",
      })
    )._id
  );
});

/** 結び付けの AI の呼び出しが count 件始まるまで待つ */
const waitForCalls = (count: number) =>
  vi.waitFor(() => expect(replies).toHaveLength(count), { timeout: 4000 });

const withdraw = async () => {
  const result = await withdrawActiveQuestion(
    themeId,
    questionId,
    "論点の文に誤りがあったため",
    new mongoose.Types.ObjectId()
  );
  expect(result).toEqual({ kind: "done" });
};

it("意見の側からの結び付けの途中で取り下げた論点には、紐付けを足さないこと", async () => {
  const linking = linkItemToQuestions(problemId, "problem");
  await waitForCalls(1);

  await withdraw();
  replies[0](relevant("歩道の話なので関係がある"));
  await linking;

  expect(await QuestionLink.countDocuments({ questionId })).toBe(0);
});

it("論点の側からの結び付けの途中で取り下げた論点には、紐付けを足さないこと", async () => {
  const linking = linkQuestionToAllItems(questionId);
  await waitForCalls(1);

  await withdraw();
  replies[0](relevant("歩道の話なので関係がある"));
  await linking;

  expect(await QuestionLink.countDocuments({ questionId })).toBe(0);
});

it("取り下げの前からあった紐付けは、後から届いた判定で消えも変わりもしないこと", async () => {
  // 文を直したことのある意見は、関係がないと判定されると紐付けを消す。その判定が取り下げの後に届く
  await Problem.updateOne({ _id: problemId }, { $set: { version: 2 } });
  await QuestionLink.create({
    questionId,
    linkedItemId: problemId,
    linkedItemType: "problem",
    linkedItemTypeModel: "Problem",
    linkType: "prompts_question",
    relevanceScore: 0.8,
    rationale: "取り下げの前の判定",
  });
  const linking = linkItemToQuestions(problemId, "problem");
  await waitForCalls(1);

  await withdraw();
  replies[0](irrelevant);
  await linking;

  const links = await QuestionLink.find({ questionId }).lean();
  expect(links.map((link) => link.rationale)).toEqual(["取り下げの前の判定"]);
});

it("取り下げた後に始めた結び付けは、AI を呼ばないこと", async () => {
  await withdraw();

  await linkItemToQuestions(problemId, "problem");
  await linkQuestionToAllItems(questionId);

  expect(callLLM).not.toHaveBeenCalled();
});

it("ほかの論点の判定を待つ間に取り下げた論点は、AI に判定させないこと", async () => {
  // 前提: テーマに論点が 2 つある。意見の結び付けは、論点を 1 つずつ順に判定する
  const second = await SharpQuestion.create({
    themeId,
    questionText: "どうすれば、駅前に自転車を置く場所を増やせるだろうか？",
    status: "published",
  });
  const linking = linkItemToQuestions(problemId, "problem");
  await waitForCalls(1);

  // 1 つ目の判定を待つ間に、2 つ目を取り下げる
  const result = await withdrawActiveQuestion(
    themeId,
    String(second._id),
    "論点の文に誤りがあったため",
    new mongoose.Types.ObjectId()
  );
  expect(result).toEqual({ kind: "done" });
  replies[0](relevant("歩道の話なので関係がある"));
  await linking;

  expect(callLLM).toHaveBeenCalledTimes(1);
  expect(await QuestionLink.countDocuments({ questionId: second._id })).toBe(0);
  expect(await QuestionLink.countDocuments({ questionId })).toBe(1);
});

it("取り下げなければ、今までどおり結び付くこと（対照）", async () => {
  const linking = linkItemToQuestions(problemId, "problem");
  await waitForCalls(1);

  replies[0](relevant("歩道の話なので関係がある"));
  await linking;

  const links = await QuestionLink.find({ questionId }).lean();
  expect(links.map((link) => link.rationale)).toEqual([
    "歩道の話なので関係がある",
  ]);
});
