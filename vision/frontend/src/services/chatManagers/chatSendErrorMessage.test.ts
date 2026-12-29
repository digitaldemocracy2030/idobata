/**
 * チャットの送信に失敗したときの文言のテスト
 *
 * 目的: 回数制限（429）で断られたときは、待てば送れることを利用者に伝える（本家 PR #534 の積み直し）。
 *       それ以外の失敗では、今までどおりの文言を出すことも確かめる。
 */
import { describe, expect, it } from "vitest";
import { ApiError, ApiErrorType } from "../api/apiError";
import { getChatSendErrorMessage } from "./chatSendErrorMessage";

/** バックエンドが返す HTTP エラーを、ApiError にしたもの */
const httpError = (statusCode: number, data?: unknown) =>
  ApiError.fromHttpError({ status: statusCode } as Response, data);

describe("getChatSendErrorMessage", () => {
  it("回数制限で断られたときは、サーバーの文言をそのまま見せる", () => {
    const error = httpError(429, {
      message:
        "メッセージの送信が多すぎます。しばらく待ってから送ってください。",
    });

    expect(getChatSendErrorMessage(error)).toBe(
      "メッセージの送信が多すぎます。しばらく待ってから送ってください。"
    );
  });

  it("回数制限で、本文がないときも、待てば送れることを伝える", () => {
    expect(getChatSendErrorMessage(httpError(429))).toMatch(/待って/);
  });

  it("サーバーの障害のときは、今までどおりの文言を出す", () => {
    expect(getChatSendErrorMessage(httpError(500))).toBe(
      "メッセージの送信中にエラーが発生しました。"
    );
  });

  it("通信の失敗のときも、今までどおりの文言を出す", () => {
    const error = new ApiError(ApiErrorType.NETWORK_ERROR, "Network error");

    expect(getChatSendErrorMessage(error)).toBe(
      "メッセージの送信中にエラーが発生しました。"
    );
  });

  it("返事を待ちきれなかったときは、発言が届いていることがあると伝える", () => {
    expect(getChatSendErrorMessage(ApiError.fromTimeoutError())).toMatch(
      /届いていることがある/
    );
  });
});
