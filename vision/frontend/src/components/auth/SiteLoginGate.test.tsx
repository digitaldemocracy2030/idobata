/**
 * SiteLoginGate のテスト
 *
 * 目的: サイト設定でログイン必須が ON のとき、ログインするまで利用者画面の中身を出さず、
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

// siteTokenStore はログイン状態をモジュールの変数に持つ。前のテストの状態
// （サーバーがログインを求めたこと）を引き継がないよう、テストごとに読み込み直す
let apiClient: typeof import("../../services/api/apiClient").apiClient;
let siteTokenStore: typeof import(
  "../../services/auth/siteTokenStore"
).siteTokenStore;
let SiteLoginGate: typeof import("./SiteLoginGate").default;

/** 利用者画面の中身として表示する文言 */
const siteContent = "テーマ一覧（利用者画面の中身）";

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
          <p>{siteContent}</p>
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

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
    ({ apiClient } = await import("../../services/api/apiClient"));
    ({ siteTokenStore } = await import("../../services/auth/siteTokenStore"));
    ({ default: SiteLoginGate } = await import("./SiteLoginGate"));
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
  });

  it("ログイン必須が OFF なら、ログインせずに利用者画面の中身を表示すること", async () => {
    await renderGate({ requireLogin: false });

    expect(container.textContent).toContain(siteContent);
    expect(container.querySelector("form")).toBeNull();
  });

  it("ログイン必須が ON でログインしていなければ、中身を出さずにログイン画面を表示すること", async () => {
    await renderGate({ requireLogin: true });

    expect(container.textContent).not.toContain(siteContent);
    expect(container.querySelector('input[type="email"]')).not.toBeNull();
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });

  it("ログイン必須が ON でも、ログイン済みなら利用者画面の中身を表示すること", async () => {
    siteTokenStore.saveToken("token-of-site-viewer");

    await renderGate({ requireLogin: true });

    expect(container.textContent).toContain(siteContent);
  });

  it("サイト設定を読めなかったときも、ログアウトすれば中身を消してログイン画面を表示すること", async () => {
    // 前提: サイト設定の取得に失敗すると、表示用の既定値（requireLogin: false）になる
    siteTokenStore.saveToken("token-of-site-viewer");
    await renderGate({ requireLogin: false });

    await act(async () => {
      siteTokenStore.logout();
    });

    expect(container.textContent).not.toContain(siteContent);
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });

  it("サイト設定の読み込み中は、ログイン不要のサイトの表示を遅らせないよう、中身を表示すること", async () => {
    // 前提: ログイン必須かどうかは、まだ分からない。ログイン必須なら、中身の API は 401 になる
    await renderGate(null, true);

    expect(container.textContent).toContain(siteContent);
    expect(container.querySelector("form")).toBeNull();
  });

  it("サイト設定の読み込み中でも、サーバーがログインを求めたらログイン画面に切り替えること", async () => {
    await renderGate(null, true);

    await act(async () => {
      siteTokenStore.handleUnauthorized(null);
    });

    expect(container.textContent).not.toContain(siteContent);
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });

  it("正しいメールアドレスとパスワードでログインすると、トークンを保存して中身を表示すること", async () => {
    vi.mocked(apiClient.loginToSite).mockResolvedValue(
      ok({ token: "token-of-site-viewer" })
    );
    await renderGate({ requireLogin: true });

    await submitLogin("viewer@example.com", "共有パスワード2026");

    expect(apiClient.loginToSite).toHaveBeenCalledWith(
      "viewer@example.com",
      "共有パスワード2026"
    );
    expect(siteTokenStore.getSnapshot().token).toBe("token-of-site-viewer");
    expect(container.textContent).toContain(siteContent);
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

    await submitLogin("viewer@example.com", "まちがい");

    expect(container.textContent).toContain(
      "メールアドレスまたはパスワードが正しくありません"
    );
    expect(container.textContent).not.toContain(siteContent);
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

    await submitLogin("viewer@example.com", "まちがい");

    expect(container.textContent).toContain(
      "ログインの試行回数が上限に達しました"
    );
  });

  it("ブラウザがサイトデータの保存をブロックしていれば、ログインできない理由を表示すること", async () => {
    vi.mocked(apiClient.loginToSite).mockResolvedValue(
      ok({ token: "token-of-site-viewer" })
    );
    await renderGate({ requireLogin: true });
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      });

    await submitLogin("viewer@example.com", "共有パスワード2026");
    setItem.mockRestore();

    expect(container.textContent).toContain(
      "ブラウザの設定でサイトデータの保存が無効になっているため、ログインできません"
    );
    expect(container.textContent).not.toContain(siteContent);
  });

  it("ログイン必須が OFF と読み込んだ後でも、サーバーがログインを求めたらログイン画面に切り替えること", async () => {
    // 前提: 画面を開いた後で、管理者がログイン必須を ON にした場合
    await renderGate({ requireLogin: false });
    expect(container.textContent).toContain(siteContent);

    await act(async () => {
      // ログインせずに送ったリクエストが 401 になった
      siteTokenStore.handleUnauthorized(null);
    });

    expect(container.textContent).not.toContain(siteContent);
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });
});
