/**
 * useThemeDetail のテスト（issue #177）
 *
 * 目的: テーマの詳細を取得するときに、端末の参加者の ID を渡すことを検証する。
 *       バックエンドは参加者自身の意見に isMine: true を付け、画面はその意見に反応ボタンを出さない。
 *       取り直し（refetch。Issue #512）では、読み込み中にせず、失敗しても表示中の詳細を残すことも検証する
 *       （読み込み中やエラーの表示に切り替わると、開いているチャットが消えるため）。
 * 前提: apiClient と userIdManager（端末に保存した参加者の ID）はモックする。
 *       フックの戻り値は、フックを呼ぶだけの小さな部品を描画して読み取る。
 */
import { err, ok } from "neverthrow";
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
  /** 最後に描画したときのフックの戻り値 */
  let latest: ReturnType<typeof useThemeDetail>;

  /** フックを呼ぶだけの部品 */
  function HookProbe() {
    latest = useThemeDetail(THEME_ID);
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

  it("取り直しでは、読み込み中にせずに新しい詳細へ替えること（Issue #512）", async () => {
    let resolveRefetch: (value: unknown) => void = () => {};
    mocks.getThemeDetail.mockResolvedValueOnce(ok({ issues: ["元の詳細"] }));
    mocks.getThemeDetail.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRefetch = resolve;
      })
    );
    await act(async () => {
      root.render(<HookProbe />);
    });

    await act(async () => latest.refetch());
    expect(latest.isLoading).toBe(false);
    expect(latest.themeDetail).toEqual({ issues: ["元の詳細"] });

    await act(async () => resolveRefetch(ok({ issues: [] })));
    expect(latest.themeDetail).toEqual({ issues: [] });
  });

  it("取り直しに失敗しても、エラーにせず表示中の詳細を残すこと（Issue #512）", async () => {
    mocks.getThemeDetail.mockResolvedValueOnce(ok({ issues: ["元の詳細"] }));
    mocks.getThemeDetail.mockResolvedValueOnce(
      err(new Error("サーバーに接続できません"))
    );
    await act(async () => {
      root.render(<HookProbe />);
    });

    await act(async () => latest.refetch());

    expect(latest.error).toBeNull();
    expect(latest.themeDetail).toEqual({ issues: ["元の詳細"] });
  });
});
