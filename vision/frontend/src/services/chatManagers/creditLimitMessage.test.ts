/**
 * AI の利用上限到達時のチャットマネージャーのテスト（ThemeDetailChatManager・QuestionChatManager 共通）
 *
 * 目的: 送信 API が AI_CREDIT_LIMIT_EXCEEDED のエラーコードを返したとき、
 *       利用者に「管理者にお問い合わせください」と案内することを検証する（issue #255）。
 *       それ以外の失敗では、従来どおり汎用のエラー文言を表示することも併せて検証する。
 * 前提: apiClient と socketClient はモックする。
 */
import { err } from "neverthrow";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, ApiErrorType } from "../api/apiError";

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  sendQuestionMessage: vi.fn(),
}));

vi.mock("../../services/api/apiClient", async () => {
  const { ok } = await import("neverthrow");
  return {
    apiClient: {
      getThreadByUserAndTheme: vi.fn(async () =>
        ok({
          threadId: null,
          themeId: "650000000000000000000001",
          messages: [],
        })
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
  };
});
vi.mock("../../services/socket/socketClient", () => ({
  socketClient: {
    subscribeToTheme: vi.fn(),
    subscribeToThread: vi.fn(),
    unsubscribeFromTheme: vi.fn(),
    unsubscribeFromThread: vi.fn(),
    onNewExtraction: () => () => {},
    onExtractionUpdate: () => () => {},
  },
}));

import { QuestionChatManager } from "./QuestionChatManager";
import { ThemeDetailChatManager } from "./ThemeDetailChatManager";

type ManagerLike = {
  addMessage: (content: string, type: "user") => Promise<unknown>;
};

/** 画面に表示されたメッセージの本文を集めるための入れ物 */
type DisplayedMessages = string[];

/** 検証対象のマネージャーを作る関数と、その送信 API のモックの組 */
const cases: Array<
  [
    string,
    (displayed: DisplayedMessages) => ManagerLike,
    typeof mocks.sendMessage,
  ]
> = [
  [
    "ThemeDetailChatManager",
    (displayed) =>
      new ThemeDetailChatManager({
        themeId: "650000000000000000000001",
        themeName: "定例会議の在り方",
        userId: "uuid-営業部の佐藤さんの端末",
        onNewMessage: (message) => displayed.push(message.content),
        onNewExtraction: () => {},
      }),
    mocks.sendMessage,
  ],
  [
    "QuestionChatManager",
    (displayed) =>
      new QuestionChatManager({
        themeId: "650000000000000000000001",
        questionId: "650000000000000000000002",
        questionText: "定例会議の時間をどう短くするか",
        userId: "uuid-営業部の佐藤さんの端末",
        onNewMessage: (message) => displayed.push(message.content),
        onNewExtraction: () => {},
      }),
    mocks.sendQuestionMessage,
  ],
];

async function flushPromises(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe.each(cases)(
  "%s の送信失敗時の表示",
  (_name, createManager, sendMock) => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    it("AI の利用上限に達しているときは、管理者への問い合わせを案内する", async () => {
      // 前提: バックエンドが 503 と AI_CREDIT_LIMIT_EXCEEDED のエラーコードを返す
      sendMock.mockResolvedValue(
        err(
          new ApiError(ApiErrorType.SERVER_ERROR, "Server error occurred", {
            statusCode: 503,
            data: {
              error: "AI機能は現在利用できません。",
              code: "AI_CREDIT_LIMIT_EXCEEDED",
            },
          })
        )
      );
      const displayed: DisplayedMessages = [];
      const manager = createManager(displayed);
      await flushPromises();

      await manager.addMessage("会議が長引きます", "user");

      // 検証: 汎用のエラー文言ではなく、管理者への問い合わせの案内が表示される
      expect(displayed).toContain(
        "現在AI機能を利用できません。管理者にお問い合わせください。"
      );
    });

    it("それ以外のサーバーエラーのときは、従来どおり汎用のエラー文言を表示する", async () => {
      // 前提: バックエンドがエラーコードなしの 500 を返す
      sendMock.mockResolvedValue(
        err(
          new ApiError(ApiErrorType.SERVER_ERROR, "Server error occurred", {
            statusCode: 500,
            data: {
              error: "Internal server error while processing message.",
            },
          })
        )
      );
      const displayed: DisplayedMessages = [];
      const manager = createManager(displayed);
      await flushPromises();

      await manager.addMessage("会議が長引きます", "user");

      // 検証: 管理者への案内は出さず、汎用のエラー文言を表示する
      expect(displayed).toContain("メッセージの送信中にエラーが発生しました。");
      expect(displayed).not.toContain(
        "現在AI機能を利用できません。管理者にお問い合わせください。"
      );
    });
  }
);
