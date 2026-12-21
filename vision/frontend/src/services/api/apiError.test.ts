import { describe, expect, it } from "vitest";
import { ApiError, ApiErrorType, chatSendErrorText } from "./apiError";

const response = (status: number) => ({ status }) as Response;

describe("rate limited responses", () => {
  it("uses the server's message for 429", () => {
    const error = ApiError.fromHttpError(response(429), {
      error: "メッセージの送信が多すぎます。しばらく待ってから送ってください。",
    });
    expect(error.type).toBe(ApiErrorType.RATE_LIMITED);
    expect(chatSendErrorText(error)).toBe(
      "メッセージの送信が多すぎます。しばらく待ってから送ってください。"
    );
  });

  it("has a fallback message for 429 without a body", () => {
    const error = ApiError.fromHttpError(response(429));
    expect(chatSendErrorText(error)).toMatch(/待って/);
  });

  it("keeps the generic message for other errors", () => {
    const error = ApiError.fromHttpError(response(500));
    expect(chatSendErrorText(error)).toBe(
      "メッセージの送信中にエラーが発生しました。"
    );
  });
});
