/**
 * チャットの AI の発言に、資料の引用を付けて表示するテスト（issue #273）
 *
 * 目的: 資料を検索して答えた AI の発言の引用（[資料N-段落M] が指す段落）が、
 *       テーマ全体のチャットと重要論点のチャットのどちらでも、表示する発言に付くことを検証する。
 *       - 送信の応答に含まれる引用を、AI の応答の発言に付ける（送信直後から引用した箇所を開けるようにするため）
 *       - 会話履歴に保存された引用を、読み込んだ AI の発言に付ける（ページを開き直しても開けるようにするため）
 *       - 引用の無い応答（全文方式など）の発言には、引用を付けない
 * 前提: apiClient と socketClient はモックする。
 */
import { ok } from "neverthrow";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getThreadByUserAndTheme: vi.fn(),
  getThreadByUserAndQuestion: vi.fn(),
  sendMessage: vi.fn(),
  sendQuestionMessage: vi.fn(),
}));

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getThreadByUserAndTheme: mocks.getThreadByUserAndTheme,
    getThreadByUserAndQuestion: mocks.getThreadByUserAndQuestion,
    sendMessage: mocks.sendMessage,
    sendQuestionMessage: mocks.sendQuestionMessage,
  },
}));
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

import { type Message, SystemMessage } from "../../types";
import { QuestionChatManager } from "./QuestionChatManager";
import { ThemeDetailChatManager } from "./ThemeDetailChatManager";

const themeId = "650000000000000000000001";
const questionId = "650000000000000000000002";
const threadId = "650000000000000000000100";

/** 子育て支援金の制度要領の段落1（第2条）の引用 */
const citationOfEligibility = {
  label: "資料1-段落1",
  documentId: "650000000000000000000101",
  fileName: "制度要領.pdf",
  textRevision: 2,
  paragraphIndex: 1,
};

async function flushPromises(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** マネージャーを作り、チャットに表示されたメッセージを記録する */
const cases: Array<
  [
    string,
    (onNewMessage: (message: Message) => void) => {
      addMessage: (content: string, type: "user") => Promise<unknown>;
    },
    typeof mocks.sendMessage,
    typeof mocks.getThreadByUserAndTheme,
  ]
> = [
  [
    "ThemeDetailChatManager",
    (onNewMessage) =>
      new ThemeDetailChatManager({
        themeId,
        themeName: "子育て支援",
        userId: "uuid-子育て中の山田さんの端末",
        onNewMessage,
        onNewExtraction: () => {},
      }),
    mocks.sendMessage,
    mocks.getThreadByUserAndTheme,
  ],
  [
    "QuestionChatManager",
    (onNewMessage) =>
      new QuestionChatManager({
        themeId,
        questionId,
        questionText: "支援金の対象をどこまで広げるか",
        userId: "uuid-子育て中の山田さんの端末",
        onNewMessage,
        onNewExtraction: () => {},
      }),
    mocks.sendQuestionMessage,
    mocks.getThreadByUserAndQuestion,
  ],
];

/** 表示された AI の発言 */
const shownAnswers = (shown: Message[]) =>
  shown.filter(
    (message): message is SystemMessage => message instanceof SystemMessage
  );

describe.each(cases)(
  "%s の引用",
  (_name, createManager, sendMock, getThreadMock) => {
    beforeEach(() => {
      vi.clearAllMocks();
      getThreadMock.mockResolvedValue(
        ok({ threadId: null, themeId, questionId, messages: [] })
      );
    });

    it("送信の応答に含まれる引用を、AI の応答の発言に付けること", async () => {
      // 準備: AI が制度要領の第2条を引用して答える
      sendMock.mockResolvedValue(
        ok({
          response: "市内在住の方が対象です[資料1-段落1]。",
          threadId,
          referenceCitations: [citationOfEligibility],
        })
      );
      const shown: Message[] = [];
      const manager = createManager((message) => shown.push(message));
      await flushPromises();

      // 実行
      await manager.addMessage("支援金は誰がもらえますか", "user");

      // 検証
      const answer = shownAnswers(shown).at(-1);
      expect(answer?.content).toBe("市内在住の方が対象です[資料1-段落1]。");
      expect(answer?.referenceCitations).toEqual([citationOfEligibility]);
    });

    it("引用の無い応答の発言には、引用を付けないこと", async () => {
      sendMock.mockResolvedValue(
        ok({ response: "市内在住の方が対象です。", threadId })
      );
      const shown: Message[] = [];
      const manager = createManager((message) => shown.push(message));
      await flushPromises();

      await manager.addMessage("支援金は誰がもらえますか", "user");

      expect(shownAnswers(shown).at(-1)?.referenceCitations).toBeUndefined();
    });

    it("会話履歴に保存された引用を、読み込んだ AI の発言に付けること", async () => {
      // 準備: 前回の会話で、AI が第2条を引用して答えていた
      getThreadMock.mockResolvedValue(
        ok({
          threadId,
          themeId,
          questionId,
          messages: [
            {
              role: "user",
              content: "支援金は誰がもらえますか",
              timestamp: "2026-12-02T10:00:00.000Z",
            },
            {
              role: "assistant",
              content: "市内在住の方が対象です[資料1-段落1]。",
              timestamp: "2026-12-02T10:00:05.000Z",
              referenceCitations: [citationOfEligibility],
            },
          ],
        })
      );
      const shown: Message[] = [];

      // 実行
      createManager((message) => shown.push(message));
      await flushPromises();

      // 検証
      const answer = shownAnswers(shown).find(
        (message) => message.content === "市内在住の方が対象です[資料1-段落1]。"
      );
      expect(answer?.referenceCitations).toEqual([citationOfEligibility]);
    });
  }
);
