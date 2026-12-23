/**
 * SiteLogoutButton のテスト
 *
 * 目的: ログイン必須のポータルにログインしているときだけログアウトボタンを表示し、
 *       押すとログイン状態を解除して、リアルタイム通信（Socket.IO）も切断することを検証する。
 * 前提: サイト設定（useSiteConfig）と socketClient はモックする。siteTokenStore は実物を使う。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  siteConfig: { requireLogin: true },
  // サイト設定の取得に失敗したときのエラー文言（成功時は null）
  error: null as string | null,
}));

vi.mock("../../contexts/SiteConfigContext", () => ({
  useSiteConfig: () => ({
    siteConfig: mocks.siteConfig,
    loading: false,
    error: mocks.error,
  }),
}));
vi.mock("../../services/socket/socketClient", () => ({
  socketClient: { disconnect: vi.fn() },
}));

import { siteTokenStore } from "../../services/auth/siteTokenStore";
import { socketClient } from "../../services/socket/socketClient";
import SiteLogoutButton from "./SiteLogoutButton";

describe("SiteLogoutButton", () => {
  let container: HTMLDivElement;
  let root: Root;

  const render = async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(<SiteLogoutButton />);
    });
  };

  const findLogoutButton = () =>
    Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("ログアウト")
    );

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    siteTokenStore.logout();
    mocks.siteConfig = { requireLogin: true };
    mocks.error = null;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
  });

  it("ログイン必須のポータルにログインしていれば、ログアウトボタンを表示すること", async () => {
    siteTokenStore.saveToken("token-of-portal-viewer");

    await render();

    expect(findLogoutButton()).toBeDefined();
  });

  it("ログインしていなければ、ログアウトボタンを表示しないこと", async () => {
    await render();

    expect(findLogoutButton()).toBeUndefined();
  });

  it("ログイン必須が OFF なら、トークンが残っていてもログアウトボタンを表示しないこと", async () => {
    mocks.siteConfig = { requireLogin: false };
    siteTokenStore.saveToken("token-of-portal-viewer");

    await render();

    expect(findLogoutButton()).toBeUndefined();
  });

  it("サイト設定の取得に失敗した場合でも、ログイン中ならログアウトボタンを表示すること", async () => {
    // 前提: 取得に失敗すると requireLogin は分からず、表示用の既定値（false）になる。
    //       共有端末を次の人に渡す前にログアウトできるよう、ボタンは残す
    mocks.siteConfig = { requireLogin: false };
    mocks.error = "サイト設定の取得に失敗しました";
    siteTokenStore.saveToken("token-of-portal-viewer");

    await render();

    expect(findLogoutButton()).toBeDefined();
  });

  it("押すとログイン状態を解除し、リアルタイム通信を切断すること", async () => {
    siteTokenStore.saveToken("token-of-portal-viewer");
    await render();

    await act(async () => {
      findLogoutButton()?.click();
    });

    expect(siteTokenStore.getSnapshot().token).toBeNull();
    expect(socketClient.disconnect).toHaveBeenCalled();
  });
});
