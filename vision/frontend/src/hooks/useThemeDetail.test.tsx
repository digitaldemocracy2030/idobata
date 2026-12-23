/**
 * useThemeDetail のテスト（issue #177）
 *
 * 目的: テーマの詳細を取得するときに、端末の参加者の ID を渡すことを検証する。
 *       バックエンドは参加者自身の意見に isMine: true を付け、画面はその意見に反応ボタンを出さない。
 * 前提: apiClient と userIdManager（端末に保存した参加者の ID）はモックする。
 *       フックの戻り値は、フックを呼ぶだけの小さな部品を描画して読み取る。
 */
import { ok } from "neverthrow";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getThemeDetail: vi.fn() }));

vi.mock("../services/api/apiClient", () => ({
  apiClient: { getThemeDetail: mocks.getThemeDetail },
}));
vi.mock("../utils/userIdManager", () => ({
  userIdManager: { getUserId: () => "uuid-営業部の佐藤さんの端末" },
}));

import { useThemeDetail } from "./useThemeDetail";

const THEME_ID = "650000000000000000000001";

describe("useThemeDetail", () => {
  let container: HTMLDivElement;
  let root: Root;

  /** フックを呼ぶだけの部品 */
  function HookProbe() {
    useThemeDetail(THEME_ID);
    return null;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("端末の参加者の ID を付けて、テーマの詳細を取得すること", async () => {
    mocks.getThemeDetail.mockResolvedValue(ok({}));

    await act(async () => {
      root.render(<HookProbe />);
    });

    expect(mocks.getThemeDetail).toHaveBeenCalledWith(
      THEME_ID,
      "uuid-営業部の佐藤さんの端末"
    );
  });
});
