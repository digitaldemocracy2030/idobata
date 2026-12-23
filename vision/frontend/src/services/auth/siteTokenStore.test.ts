/**
 * siteTokenStore のテスト
 *
 * 目的: 利用者画面のログイン状態（トークンと、サーバーがログインを求めたかどうか）を
 *       保存・削除し、変化を購読者に知らせることを検証する。
 * 前提: localStorage は jsdom のものを使う。モジュールの状態をテストごとに作り直すため、
 *       vi.resetModules() の後で動的に import する。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** 管理画面のトークンと同じオリジンの localStorage に入るため、キー名が別であることも確かめる */
const ADMIN_TOKEN_KEY = "auth_token";

const loadStore = async () => (await import("./siteTokenStore")).siteTokenStore;

describe("siteTokenStore", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  it("保存したトークンを読み出せ、ページを読み込み直しても残ること", async () => {
    const store = await loadStore();

    store.saveToken("token-of-site-viewer");

    expect(store.getSnapshot().token).toBe("token-of-site-viewer");
    // 読み込み直しを再現する
    vi.resetModules();
    const reloadedStore = await loadStore();
    expect(reloadedStore.getSnapshot().token).toBe("token-of-site-viewer");
  });

  it("管理画面のトークン（auth_token）とは別の場所に保存し、上書きしないこと", async () => {
    localStorage.setItem(ADMIN_TOKEN_KEY, "token-of-office-admin");
    const store = await loadStore();

    store.saveToken("token-of-site-viewer");
    store.logout();

    expect(localStorage.getItem(ADMIN_TOKEN_KEY)).toBe("token-of-office-admin");
  });

  it("ログアウトするとトークンを消し、購読者に知らせること", async () => {
    const store = await loadStore();
    store.saveToken("token-of-site-viewer");
    const listener = vi.fn();
    store.subscribe(listener);

    store.logout();

    expect(store.getSnapshot().token).toBeNull();
    // サイト設定を読めず、ログイン必須か分からないときも、ログイン画面に切り替えるため
    expect(store.getSnapshot().serverRequiresLogin).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("サーバーが 401 を返したら、トークンを消し、サーバーがログインを求めていると記録すること", async () => {
    // 前提: 画面を開いた後で、管理者がログイン必須を ON にした場合などに起きる
    const store = await loadStore();
    store.saveToken("token-of-expired-session");

    store.handleUnauthorized("token-of-expired-session");

    expect(store.getSnapshot()).toEqual({
      token: null,
      serverRequiresLogin: true,
      storageUnavailable: false,
    });
  });

  it("ログインせずに送ったリクエストが 401 になったら、サーバーがログインを求めていると記録すること", async () => {
    const store = await loadStore();

    store.handleUnauthorized(null);

    expect(store.getSnapshot().serverRequiresLogin).toBe(true);
  });

  it("古いトークン（またはログイン前）で送ったリクエストの 401 は、後からログインした新しいトークンを消さないこと", async () => {
    // 前提: リクエストを送った後、401 が返る前に、利用者がログインし直した場合
    const store = await loadStore();
    store.saveToken("token-of-new-session");

    store.handleUnauthorized("token-of-old-session");
    store.handleUnauthorized(null);

    expect(store.getSnapshot().token).toBe("token-of-new-session");
  });

  it("状態が変わらない間は、同じスナップショットを返すこと", async () => {
    // 前提: React の useSyncExternalStore は、毎回別のオブジェクトが返ると再描画を繰り返す
    const store = await loadStore();

    expect(store.getSnapshot()).toBe(store.getSnapshot());
  });

  it("購読を解除すると、それ以降は知らせないこと", async () => {
    const store = await loadStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    unsubscribe();
    store.saveToken("token-of-site-viewer");

    expect(listener).not.toHaveBeenCalled();
  });
});

describe("siteTokenStore（同じ端末の複数のタブで開いている場合）", () => {
  const STORAGE_KEY = "idobata_site_token";

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  /** 別のタブが localStorage を書き換えたことを再現する（storage イベントは書き換えた本人のタブには届かない） */
  const changeInAnotherTab = (token: string | null) => {
    if (token === null) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, token);
    }
    window.dispatchEvent(
      new StorageEvent("storage", { key: STORAGE_KEY, newValue: token })
    );
  };

  it("別のタブでログアウトすると、このタブもログアウトしてログイン画面を求めること", async () => {
    // 前提: 共有端末を次の人に渡す前に、片方のタブだけでログアウトした場合
    const store = await loadStore();
    store.saveToken("token-of-site-viewer");

    changeInAnotherTab(null);

    expect(store.getSnapshot()).toMatchObject({
      token: null,
      serverRequiresLogin: true,
    });
  });

  it("別のタブでログインすると、このタブもログインした状態になること", async () => {
    const store = await loadStore();

    changeInAnotherTab("token-of-site-viewer");

    expect(store.getSnapshot().token).toBe("token-of-site-viewer");
  });

  it("管理画面のトークンなど、別のキーの変化では状態を変えないこと", async () => {
    const store = await loadStore();
    store.saveToken("token-of-site-viewer");

    window.dispatchEvent(
      new StorageEvent("storage", { key: ADMIN_TOKEN_KEY, newValue: null })
    );

    expect(store.getSnapshot().token).toBe("token-of-site-viewer");
  });

  it("別のタブでログインし直した後に、古いトークンの 401 を受けても、新しいトークンを消さずに使うこと", async () => {
    // 前提: storage イベントが届く前に、このタブの古いリクエストの 401 が返った場合
    const store = await loadStore();
    store.saveToken("token-of-expired-session");
    localStorage.setItem(STORAGE_KEY, "token-of-new-session");

    store.handleUnauthorized("token-of-expired-session");

    expect(localStorage.getItem(STORAGE_KEY)).toBe("token-of-new-session");
    expect(store.getSnapshot().token).toBe("token-of-new-session");
  });
});

describe("siteTokenStore（ブラウザがサイトデータの保存をブロックしている場合）", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** localStorage へのアクセスが SecurityError になる状態を再現する */
  const blockStorage = () => {
    const blocked = () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked);
  };

  it("読み込みで例外が出ても、利用者画面の起動を止めず、保存できないことを記録すること", async () => {
    blockStorage();

    const store = await loadStore();

    expect(store.getSnapshot()).toEqual({
      token: null,
      serverRequiresLogin: false,
      storageUnavailable: true,
    });
  });

  it("トークンを保存できなければ、ログイン状態にせず、保存できないことを記録すること", async () => {
    const store = await loadStore();
    blockStorage();

    store.saveToken("token-of-site-viewer");

    expect(store.getSnapshot().token).toBeNull();
    expect(store.getSnapshot().storageUnavailable).toBe(true);
  });

  it("トークンを削除できなくても、ログアウトはできること", async () => {
    const store = await loadStore();
    store.saveToken("token-of-site-viewer");
    blockStorage();

    store.logout();

    expect(store.getSnapshot().token).toBeNull();
  });
});
