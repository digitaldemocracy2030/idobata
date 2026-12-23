/**
 * CreditLimitBanner のユニットテスト
 *
 * 目的: OpenRouter の APIキーが利用上限に達しているときだけ、
 *       管理画面の上部に上限到達のバナーを表示することを検証する（issue #255）。
 * 前提: apiClient はモックし、バックエンドには通信しない。
 */
import { render, screen } from "@testing-library/react";
import { err, ok } from "neverthrow";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import CreditLimitBanner from "./CreditLimitBanner";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getCreditStatus: vi.fn(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("CreditLimitBanner", () => {
  test("上限に達しているときは、AI の処理が失敗することをバナーで知らせる", async () => {
    // 前提: OpenRouter の APIキーの月間上限を使い切っている
    vi.mocked(apiClient.getCreditStatus).mockResolvedValue(
      ok({ creditLimitReached: true })
    );

    render(<CreditLimitBanner />);

    // 検証: 上限に達したことと、その影響が管理者に伝わる
    const banner = await screen.findByRole("alert");
    expect(banner).toHaveTextContent("OpenRouter の APIキーの利用上限");
    expect(banner).toHaveTextContent("AI の処理");
  });

  test("上限に達していないときは、バナーを表示しない", async () => {
    vi.mocked(apiClient.getCreditStatus).mockResolvedValue(
      ok({ creditLimitReached: false })
    );

    render(<CreditLimitBanner />);

    // 検証: 状態の取得が終わってもバナーは出ない
    await vi.waitFor(() =>
      expect(apiClient.getCreditStatus).toHaveBeenCalled()
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("状態を取得できなかったときは、バナーを表示しない", async () => {
    // 前提: OpenRouter が応答せず、バックエンドが 502 を返した
    vi.mocked(apiClient.getCreditStatus).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.SERVER_ERROR,
          "OpenRouter から APIキーの状態を取得できませんでした。",
          502
        )
      )
    );

    render(<CreditLimitBanner />);

    await vi.waitFor(() =>
      expect(apiClient.getCreditStatus).toHaveBeenCalled()
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
