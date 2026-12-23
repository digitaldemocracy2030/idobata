/**
 * SiteLogoutButton のテスト
 *
 * 目的: ログイン必須の利用者画面にログインしているときだけログアウトボタンを表示し、
 *       押すとログイン状態を解除することを検証する（Socket.IO の切断は socketClient.test.ts で確かめる）。
 * 前提: サイト設定（useSiteConfig）はモックする。siteTokenStore は実物を使う。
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

// siteTokenStore はログイン状態をモジュールの変数に持つ。前のテストの状態
// （サーバーがログインを求めたこと）を引き継がないよう、テストごとに読み込み直す
let siteTokenStore: typeof import(
  "../../services/auth/siteTokenStore"
).siteTokenStore;
let SiteLogoutButton: typeof import("./SiteLogoutButton").default;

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

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
    ({ siteTokenStore } = await import("../../services/auth/siteTokenStore"));
    ({ default: SiteLogoutButton } = await import("./SiteLogoutButton"));
    mocks.siteConfig = { requireLogin: true };
    mocks.error = null;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
  });

  it("ログイン必須の利用者画面にログインしていれば、ログアウトボタンを表示すること", async () => {
    siteTokenStore.saveToken("token-of-site-viewer");

    await render();

    expect(findLogoutButton()).toBeDefined();
  });

  it("ログインしていなければ、ログアウトボタンを表示しないこと", async () => {
    await render();

    expect(findLogoutButton()).toBeUndefined();
  });

  it("ログイン必須が OFF なら、トークンが残っていてもログアウトボタンを表示しないこと", async () => {
    mocks.siteConfig = { requireLogin: false };
    siteTokenStore.saveToken("token-of-site-viewer");

    await render();

    expect(findLogoutButton()).toBeUndefined();
  });

  it("サイト設定の取得に失敗した場合でも、ログイン中ならログアウトボタンを表示すること", async () => {
    // 前提: 取得に失敗すると requireLogin は分からず、表示用の既定値（false）になる。
    //       共有端末を次の人に渡す前にログアウトできるよう、ボタンは残す
    mocks.siteConfig = { requireLogin: false };
    mocks.error = "サイト設定の取得に失敗しました";
    siteTokenStore.saveToken("token-of-site-viewer");

    await render();

    expect(findLogoutButton()).toBeDefined();
  });

  it("画面を開いた後でログイン必須になった場合も、ログインすればログアウトボタンを表示すること", async () => {
    // 前提: 画面を開いたときに読んだサイト設定は OFF のまま。
    //       その後のリクエストが 401 になってログイン画面に切り替わり、ログインした
    mocks.siteConfig = { requireLogin: false };
    siteTokenStore.handleUnauthorized(null);
    siteTokenStore.saveToken("token-of-site-viewer");

    await render();

    expect(findLogoutButton()).toBeDefined();
  });

  it("押すとログイン状態を解除すること", async () => {
    siteTokenStore.saveToken("token-of-site-viewer");
    await render();

    await act(async () => {
      findLogoutButton()?.click();
    });

    expect(siteTokenStore.getSnapshot().token).toBeNull();
  });
});
