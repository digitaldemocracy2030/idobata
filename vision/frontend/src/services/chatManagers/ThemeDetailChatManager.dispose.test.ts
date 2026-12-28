/**
 * テーマのページを離れた後に届いた応答の扱い（ThemeDetailChatManager）のテスト
 *
 * 目的: 破棄（cleanup）した後に届いた履歴・送信の応答では、表示も購読もしないことを確かめる。
 * 背景: 論点のページの QuestionChatManager は破棄の後を確かめていたが、テーマのページの側は、
 *       履歴が届いた後の購読と、送信の応答の表示・スレッドの購読が、破棄の後にも走っていた。
 *       購読は cleanup の後に始まるので、解除されないまま残っていた。
 * 前提: apiClient と socketClient はモックする（ThemeDetailChatManager.opinionOrigin.test.ts と同じ）。
 */
import { ok } from "neverthrow";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getThreadByUserAndTheme: vi.fn(),
  sendMessage: vi.fn(),
  subscribeToTheme: vi.fn(),
  subscribeToThread: vi.fn(),
  onNewExtraction: vi.fn(() => () => {}),
}));

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getThreadByUserAndTheme: mocks.getThreadByUserAndTheme,
    sendMessage: mocks.sendMessage,
  },
}));
vi.mock("../../services/socket/socketClient", () => ({
  socketClient: {
    subscribeToTheme: mocks.subscribeToTheme,
    subscribeToThread: mocks.subscribeToThread,
    unsubscribeFromTheme: vi.fn(),
    unsubscribeFromThread: vi.fn(),
    onNewExtraction: mocks.onNewExtraction,
    onExtractionUpdate: () => () => {},
  },
}));

import type { Message } from "../../types";
import { ThemeDetailChatManager } from "./ThemeDetailChatManager";

const threadId = "650000000000000000000100";

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 返す時刻をテストが決める応答 */
const pending = () => {
  let resolve: (value: unknown) => void = () => {};
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const createManager = () => {
  const shown: Message[] = [];
  const manager = new ThemeDetailChatManager({
    themeId: "650000000000000000000001",
    themeName: "駅前の広場をどう使うか",
    userId: "participant-sato",
    onNewMessage: (message) => shown.push(message),
    onNewExtraction: () => {},
  });
  return { manager, shown };
};

beforeEach(() => vi.clearAllMocks());

/** 履歴の読み込みが返る前に破棄し、その後で履歴を届ける */
const leaveWhileLoadingHistory = async () => {
  const history = pending();
  mocks.getThreadByUserAndTheme.mockReturnValue(history.promise);
  const { manager, shown } = createManager();

  manager.cleanup();
  history.resolve(
    ok({
      threadId,
      messages: [{ role: "user", content: "店の前、自転車で歩けないんです" }],
    })
  );
  await flushPromises();
  return shown;
};

it("履歴の読み込み中に破棄したら、届いた履歴を表示しないこと", async () => {
  expect(await leaveWhileLoadingHistory()).toEqual([]);
});

it("履歴の読み込み中に破棄したら、テーマもスレッドも購読しないこと", async () => {
  await leaveWhileLoadingHistory();
  expect(mocks.subscribeToTheme).not.toHaveBeenCalled();
  expect(mocks.subscribeToThread).not.toHaveBeenCalled();
});

it("履歴の読み込み中に破棄したら、抽出の受け口を登録しないこと", async () => {
  await leaveWhileLoadingHistory();
  expect(mocks.onNewExtraction).not.toHaveBeenCalled();
});

/** そのテーマでの最初の発言の返事を待つ間に破棄し、その後で返事を届ける */
const leaveWhileWaitingForReply = async () => {
  mocks.getThreadByUserAndTheme.mockResolvedValue(
    ok({ threadId: null, messages: [] })
  );
  const reply = pending();
  mocks.sendMessage.mockReturnValue(reply.promise);
  const { manager, shown } = createManager();
  await flushPromises();

  const sending = manager.addMessage("店の前、自転車で歩けないんです", "user");
  await flushPromises();
  const shownBeforeLeaving = shown.length;
  manager.cleanup();
  reply.resolve(ok({ response: "なるほど。", threadId }));
  const isAccepted = await sending;
  return { shown, shownBeforeLeaving, isAccepted };
};

it("最初の発言の返事を待つ間に破棄したら、返ってきたスレッドを購読しないこと", async () => {
  await leaveWhileWaitingForReply();
  expect(mocks.subscribeToThread).not.toHaveBeenCalled();
});

it("最初の発言の返事を待つ間に破棄したら、返事を表示しないこと", async () => {
  const { shown, shownBeforeLeaving } = await leaveWhileWaitingForReply();
  expect(shown).toHaveLength(shownBeforeLeaving);
});

it("返事を待つ間に破棄したら、送った文を入力欄に戻す合図（false）を返さないこと", async () => {
  const { isAccepted } = await leaveWhileWaitingForReply();
  expect(isAccepted).toBe(true);
});

it("破棄しなければ、今までどおり履歴を表示し、スレッドを購読すること（対照）", async () => {
  mocks.getThreadByUserAndTheme.mockResolvedValue(
    ok({
      threadId,
      messages: [{ role: "user", content: "店の前、自転車で歩けないんです" }],
    })
  );
  const { shown } = createManager();
  await flushPromises();

  expect(shown.map((message) => message.content)).toContain(
    "店の前、自転車で歩けないんです"
  );
  expect(mocks.subscribeToThread).toHaveBeenCalledWith(threadId);
});
