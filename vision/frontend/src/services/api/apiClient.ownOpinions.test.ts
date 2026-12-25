/**
 * 論点詳細・テーマ詳細の取得で、参加者の userId を渡すことのテスト（issue #177）
 *
 * 目的: バックエンドは、クエリの userId をもとに、参加者自身の意見に isMine: true を付ける。
 *       画面は isMine の意見に反応ボタンを出さないため、取得時に userId を渡すことを検証する。
 * 前提: HttpClient はモックし、get に渡されたパスを観測する。
 */
import { ok } from "neverthrow";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("./httpClient", () => ({
  HttpClient: vi.fn(function (this: { get: typeof mocks.get }) {
    this.get = mocks.get;
  }),
}));

import { apiClient } from "./apiClient";

const themeId = "650000000000000000000001";
const questionId = "650000000000000000000002";
/** 端末ごとに作られる参加者の ID。URL で特別な意味を持つ文字を含めて、エンコードを確かめる */
const userId = "uuid-営業部の佐藤さん&端末";

describe("apiClient.getQuestionDetails", () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue(ok({}));
  });

  it("userId を付けて取得すること", async () => {
    await apiClient.getQuestionDetails(questionId, themeId, userId);

    expect(mocks.get).toHaveBeenCalledWith(
      `/themes/${themeId}/questions/${questionId}/details?userId=${encodeURIComponent(userId)}`
    );
  });
});

describe("apiClient.getThreadByUserAndQuestion", () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue(ok({}));
  });

  // サーバーは、URL のテーマに属さない論点の会話を返さない
  it("論点が属するテーマの URL から取得すること", async () => {
    await apiClient.getThreadByUserAndQuestion(userId, themeId, questionId);

    expect(mocks.get).toHaveBeenCalledWith(
      `/themes/${themeId}/chat/thread-by-question?userId=${encodeURIComponent(userId)}&questionId=${questionId}`
    );
  });
});

describe("apiClient.getThemeDetail", () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue(ok({}));
  });

  it("userId を付けて取得すること", async () => {
    await apiClient.getThemeDetail(themeId, userId);

    expect(mocks.get).toHaveBeenCalledWith(
      `/themes/${themeId}/detail?userId=${encodeURIComponent(userId)}`
    );
  });
});
