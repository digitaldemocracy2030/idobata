/**
 * スレッド未作成時のチャットマネージャーのテスト（ThemeDetailChatManager・QuestionChatManager 共通）
 *
 * 目的: 取得 API が threadId: null（スレッド未作成）を返したときの振る舞いを検証する（issue #169）。
 *       - 履歴の読み込み時点では、スレッドの購読を始めないこと
 *       - 最初のメッセージ送信で返ってきた threadId を保存し、そのスレッドの購読を始めること
 *       - 2通目以降の送信には、保存した threadId を付けること
 * 前提: apiClient と socketClient はモックする。
 */
import { err, ok } from "neverthrow";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  sendQuestionMessage: vi.fn(),
  subscribeToThread: vi.fn(),
}));

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getThreadByUserAndTheme: vi.fn(async () =>
      ok({ threadId: null, themeId: "650000000000000000000001", messages: [] })
    ),
    getThreadByUserAndQuestion: vi.fn(async () =>
      ok({
        threadId: null,
        themeId: "650000000000000000000001",
        questionId: "650000000000000000000002",
        messages: [],
      })
    ),
    sendMessage: mocks.sendMessage,
    sendQuestionMessage: mocks.sendQuestionMessage,
  },
}));
vi.mock("../../services/socket/socketClient", () => ({
  socketClient: {
    subscribeToTheme: vi.fn(),
    subscribeToThread: mocks.subscribeToThread,
    unsubscribeFromTheme: vi.fn(),
    unsubscribeFromThread: vi.fn(),
    onNewExtraction: () => () => {},
    onExtractionUpdate: () => () => {},
  },
}));

import { apiClient } from "../../services/api/apiClient";
import { ApiError } from "../../services/api/apiError";
import { QuestionChatManager } from "./QuestionChatManager";
import { ThemeDetailChatManager } from "./ThemeDetailChatManager";

const createdThreadId = "650000000000000000000100";

type ManagerLike = {
  addMessage: (content: string, type: "user") => Promise<unknown>;
};

/** 検証対象のマネージャーと、その送信 API のモックの組 */
const cases: Array<[string, () => ManagerLike, typeof mocks.sendMessage]> = [
  [
    "ThemeDetailChatManager",
    () =>
      new ThemeDetailChatManager({
        themeId: "650000000000000000000001",
        themeName: "定例会議の在り方",
        userId: "uuid-営業部の佐藤さんの端末",
        onNewMessage: () => {},
        onNewExtraction: () => {},
      }),
    mocks.sendMessage,
  ],
  [
    "QuestionChatManager",
    () =>
      new QuestionChatManager({
        themeId: "650000000000000000000001",
        questionId: "650000000000000000000002",
        questionText: "定例会議の時間をどう短くするか",
        userId: "uuid-営業部の佐藤さんの端末",
        onNewMessage: () => {},
        onNewExtraction: () => {},
      }),
    mocks.sendQuestionMessage,
  ],
];

async function flushPromises(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** 送信 API のモックに渡された引数のうち、threadId（最後の引数）を取り出す */
function threadIdOfCall(sendMock: typeof mocks.sendMessage, callIndex: number) {
  const args = sendMock.mock.calls[callIndex];
  return args[args.length - 1];
}

describe.each(cases)(
  "%s のスレッド未作成時",
  (_name, createManager, sendMock) => {
    beforeEach(() => {
      vi.clearAllMocks();
      sendMock.mockResolvedValue(
        ok({
          response: "もう少し教えてください。",
          threadId: createdThreadId,
          userId: "uuid-営業部の佐藤さんの端末",
        })
      );
    });

    it("履歴の読み込み時点では、スレッドの購読を始めないこと", async () => {
      createManager();
      await flushPromises();

      expect(mocks.subscribeToThread).not.toHaveBeenCalled();
    });

    it("最初の送信で返ってきた threadId を保存し、購読を始めて、次の送信に付けること", async () => {
      const manager = createManager();
      await flushPromises();

      await manager.addMessage("会議が長引きます", "user");
      await manager.addMessage("結論が出ません", "user");

      expect(threadIdOfCall(sendMock, 0)).toBeUndefined();
      expect(mocks.subscribeToThread).toHaveBeenCalledWith(createdThreadId);
      expect(threadIdOfCall(sendMock, 1)).toBe(createdThreadId);
    });

    it("送信に失敗した場合は、threadId を保存しないこと", async () => {
      sendMock.mockResolvedValue(err(new Error("通信エラー")));
      const manager = createManager();
      await flushPromises();

      await manager.addMessage("会議が長引きます", "user");
      await manager.addMessage("結論が出ません", "user");

      expect(threadIdOfCall(sendMock, 1)).toBeUndefined();
    });

    it("サーバーがエラーを返したら、送り直してよいと伝えること", async () => {
      sendMock.mockResolvedValue(
        err(ApiError.fromHttpError({ status: 500 } as Response))
      );
      const manager = createManager();
      await flushPromises();

      expect(await manager.addMessage("会議が長引きます", "user")).toBe(false);
    });

    it("返事を待ちきれなかったら、発言が届いていることがあるので、送り直してよいとは伝えないこと", async () => {
      sendMock.mockResolvedValue(err(ApiError.fromTimeoutError()));
      const manager = createManager();
      await flushPromises();

      expect(await manager.addMessage("会議が長引きます", "user")).toBe(true);
    });
  }
);

describe("QuestionChatManager の履歴の読み込み", () => {
  // サーバーは、テーマに属さない論点の会話を返さない。取得に失敗すると、前の会話が消えて見える
  it("論点が属するテーマの ID を渡すこと", async () => {
    vi.clearAllMocks();
    cases[1][1]();
    await flushPromises();

    expect(apiClient.getThreadByUserAndQuestion).toHaveBeenCalledWith(
      "uuid-営業部の佐藤さんの端末",
      "650000000000000000000001",
      "650000000000000000000002"
    );
  });

  it("読み込み中に破棄した場合は、履歴を表示せず、購読もしないこと", async () => {
    vi.clearAllMocks();
    vi.mocked(apiClient.getThreadByUserAndQuestion).mockResolvedValueOnce(
      ok({
        threadId: createdThreadId,
        themeId: "650000000000000000000001",
        questionId: "650000000000000000000002",
        messages: [{ role: "user", content: "会議が長引きます" }],
      }) as never
    );
    const onNewMessage = vi.fn();
    const manager = new QuestionChatManager({
      themeId: "650000000000000000000001",
      questionId: "650000000000000000000002",
      questionText: "定例会議の時間をどう短くするか",
      userId: "uuid-営業部の佐藤さんの端末",
      onNewMessage,
    });
    manager.cleanup();
    await flushPromises();

    expect(onNewMessage).not.toHaveBeenCalled();
    expect(mocks.subscribeToThread).not.toHaveBeenCalled();
  });
});
