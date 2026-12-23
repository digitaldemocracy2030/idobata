/**
 * SiteLoginGate のテスト
 *
 * 目的: サイト設定でログイン必須が ON のとき、ログインするまでポータルの中身を出さず、
 *       ログイン画面を出すことを検証する。あわせて、ログインの成功・失敗と、
 *       画面を開いた後でサーバーがログインを求めた（401）場合の切り替えを確かめる。
 * 前提: サイト設定（useSiteConfig）と apiClient はモックする。siteTokenStore は実物を使う
 *       （localStorage は jsdom のもの）。描画は react-dom の createRoot と act で行う。
 */
import { err, ok } from "neverthrow";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, ApiErrorType } from "../../services/api/apiError";

const mocks = vi.hoisted(() => ({
  siteConfig: {
    siteConfig: null as { requireLogin: boolean } | null,
    loading: false,
  },
}));

vi.mock("../../contexts/SiteConfigContext", () => ({
  useSiteConfig: () => mocks.siteConfig,
}));
vi.mock("../../services/api/apiClient", () => ({
  apiClient: { loginToSite: vi.fn() },
}));

import { apiClient } from "../../services/api/apiClient";
import { siteTokenStore } from "../../services/auth/siteTokenStore";
import SiteLoginGate from "./SiteLoginGate";

/** ポータルの中身として表示する文言 */
const portalContent = "テーマ一覧（ポータルの中身）";

/** React が値の変化を検知できるように、入力欄に値を入れる */
const typeInto = (input: HTMLInputElement, value: string) => {
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  )?.set;
  setValue?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("SiteLoginGate", () => {
  let container: HTMLDivElement;
  let root: Root;

  /** サイト設定を指定してゲートを描画する */
  const renderGate = async (
    siteConfig: { requireLogin: boolean } | null,
    loading = false
  ) => {
    mocks.siteConfig = { siteConfig, loading };
    await act(async () => {
      root = createRoot(container);
      root.render(
        <SiteLoginGate>
          <p>{portalContent}</p>
        </SiteLoginGate>
      );
    });
  };

  /** ログインフォームに入力して送信する */
  const submitLogin = async (email: string, password: string) => {
    const emailInput = container.querySelector<HTMLInputElement>(
      'input[type="email"]'
    );
    const passwordInput = container.querySelector<HTMLInputElement>(
      'input[type="password"]'
    );
    const form = container.querySelector("form");
    if (!emailInput || !passwordInput || !form) {
      throw new Error("ログインフォームが表示されていません");
    }
    await act(async () => {
      typeInto(emailInput, email);
      typeInto(passwordInput, password);
    });
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    siteTokenStore.logout();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
  });

  it("ログイン必須が OFF なら、ログインせずにポータルの中身を表示すること", async () => {
    await renderGate({ requireLogin: false });

    expect(container.textContent).toContain(portalContent);
    expect(container.querySelector("form")).toBeNull();
  });

  it("ログイン必須が ON でログインしていなければ、中身を出さずにログイン画面を表示すること", async () => {
    await renderGate({ requireLogin: true });

    expect(container.textContent).not.toContain(portalContent);
    expect(container.querySelector('input[type="email"]')).not.toBeNull();
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });

  it("ログイン必須が ON でも、ログイン済みならポータルの中身を表示すること", async () => {
    siteTokenStore.saveToken("token-of-portal-viewer");

    await renderGate({ requireLogin: true });

    expect(container.textContent).toContain(portalContent);
  });

  it("サイト設定の読み込み中は、中身もログイン画面も表示しないこと", async () => {
    // 前提: 読み込み中に中身を出すと、ログイン必須のときに API が 401 を返してしまう
    await renderGate(null, true);

    expect(container.textContent).not.toContain(portalContent);
    expect(container.querySelector("form")).toBeNull();
  });

  it("正しいメールアドレスとパスワードでログインすると、トークンを保存して中身を表示すること", async () => {
    vi.mocked(apiClient.loginToSite).mockResolvedValue(
      ok({ token: "token-of-portal-viewer" })
    );
    await renderGate({ requireLogin: true });

    await submitLogin("participants@training.invalid", "共有パスワード2026");

    expect(apiClient.loginToSite).toHaveBeenCalledWith(
      "participants@training.invalid",
      "共有パスワード2026"
    );
    expect(siteTokenStore.getSnapshot().token).toBe("token-of-portal-viewer");
    expect(container.textContent).toContain(portalContent);
  });

  it("メールアドレスかパスワードが違えば、そのことを表示し、中身は出さないこと", async () => {
    vi.mocked(apiClient.loginToSite).mockResolvedValue(
      err(
        new ApiError(ApiErrorType.UNAUTHORIZED, "認証に失敗しました", {
          statusCode: 401,
        })
      )
    );
    await renderGate({ requireLogin: true });

    await submitLogin("participants@training.invalid", "まちがい");

    expect(container.textContent).toContain(
      "メールアドレスまたはパスワードが正しくありません"
    );
    expect(container.textContent).not.toContain(portalContent);
  });

  it("ログインの試行回数の上限（429）に達したら、時間をおくよう表示すること", async () => {
    vi.mocked(apiClient.loginToSite).mockResolvedValue(
      err(
        new ApiError(ApiErrorType.UNKNOWN_ERROR, "Too Many Requests", {
          statusCode: 429,
        })
      )
    );
    await renderGate({ requireLogin: true });

    await submitLogin("participants@training.invalid", "まちがい");

    expect(container.textContent).toContain(
      "ログインの試行回数が上限に達しました"
    );
  });

  it("ブラウザがサイトデータの保存をブロックしていれば、ログインできない理由を表示すること", async () => {
    vi.mocked(apiClient.loginToSite).mockResolvedValue(
      ok({ token: "token-of-portal-viewer" })
    );
    await renderGate({ requireLogin: true });
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      });

    await submitLogin("participants@training.invalid", "共有パスワード2026");
    setItem.mockRestore();

    expect(container.textContent).toContain(
      "ブラウザの設定でサイトデータの保存が無効になっているため、ログインできません"
    );
    expect(container.textContent).not.toContain(portalContent);
  });

  it("ログイン必須が OFF と読み込んだ後でも、サーバーがログインを求めたらログイン画面に切り替えること", async () => {
    // 前提: 画面を開いた後で、管理者がログイン必須を ON にした場合
    await renderGate({ requireLogin: false });
    expect(container.textContent).toContain(portalContent);

    await act(async () => {
      // ログインせずに送ったリクエストが 401 になった
      siteTokenStore.handleUnauthorized(null);
    });

    expect(container.textContent).not.toContain(portalContent);
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });
});
