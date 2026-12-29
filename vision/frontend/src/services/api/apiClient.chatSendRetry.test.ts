/**
 * チャットの送信を、自動でやり直す条件のテスト
 *
 * 目的: サーバーがエラーを返したときは、1 回の送信で AI を何度も呼ばないよう、やり直さないことを検証する。
 *       通信できなかったときのやり直しと、読み出しのやり直しは、今までどおり残す。
 * 前提: HttpClient はモックし、送った回数を数える。やり直しの待ち時間は偽の時計で進める。
 */
import { err } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock("./httpClient", () => ({
  HttpClient: vi.fn(function (this: typeof mocks) {
    this.get = mocks.get;
    this.post = mocks.post;
  }),
}));

import { apiClient } from "./apiClient";
import { ApiError } from "./apiError";

const userId = "uuid-営業部の佐藤さんの端末";
const themeId = "650000000000000000000001";
const questionId = "650000000000000000000002";
const origin = {
  type: "problem",
  id: "650000000000000000000003",
  reaction: "agree",
} as const;

const serverError = ApiError.fromHttpError({ status: 500 } as Response);
const networkError = ApiError.fromNetworkError(
  new TypeError("Failed to fetch")
);

/** チャットに発言を送る 4 つの入り口 */
const sends: Array<[string, () => Promise<unknown>]> = [
  ["sendMessage", () => apiClient.sendMessage(userId, "発言", themeId)],
  [
    "sendQuestionMessage",
    () => apiClient.sendQuestionMessage(userId, "発言", themeId, questionId),
  ],
  [
    "startThemeChatFromOpinion",
    () => apiClient.startThemeChatFromOpinion(userId, themeId, origin),
  ],
  [
    "startQuestionChatFromOpinion",
    () =>
      apiClient.startQuestionChatFromOpinion(
        userId,
        themeId,
        questionId,
        origin
      ),
  ],
];

describe("チャットの送信のやり直し", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.get.mockReset();
    mocks.post.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(sends)(
    "%s は、サーバーがエラーを返したら 1 回しか送らないこと",
    async (_name, send) => {
      mocks.post.mockResolvedValue(err(serverError));

      const result = send();
      await vi.runAllTimersAsync();
      await result;

      expect(mocks.post).toHaveBeenCalledTimes(1);
    }
  );

  it.each(sends)(
    "%s は、通信できなかったときはやり直すこと",
    async (_name, send) => {
      mocks.post.mockResolvedValue(err(networkError));

      const result = send();
      await vi.runAllTimersAsync();
      await result;

      expect(mocks.post).toHaveBeenCalledTimes(4);
    }
  );

  it("読み出しは、サーバーがエラーを返してもやり直すこと", async () => {
    mocks.get.mockResolvedValue(err(serverError));

    const result = apiClient.getAllThemes();
    await vi.runAllTimersAsync();
    await result;

    expect(mocks.get).toHaveBeenCalledTimes(4);
  });
});
