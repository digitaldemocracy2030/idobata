/**
 * socketClient のテスト
 *
 * 目的: スレッドのルームを購読するとき、スレッド ID と一緒に本人の userId を送ることを検証する。
 *       サーバーは、スレッドの持ち主の userId を示したときだけ購読を許可する（issue #146）。
 *       接続済みで購読する場合と、未接続で購読して接続時に送る場合の両方を確かめる。
 *       あわせて、API のベース URL がパスを含む場合でも、Socket.IO にはオリジンだけを渡すことを検証する。
 *       Socket.IO のクライアントは URL のパスを名前空間と解釈するため、パスを渡すと
 *       サーバーに存在しない名前空間として拒否される（Invalid namespace）。
 *       さらに、利用者画面のログイン必須に備えて、接続時にトークンを渡すことと、
 *       サーバーが接続を拒否（unauthorized）したらログイン状態を解除することを検証する。
 * 前提: socket.io-client と userIdManager はモックする。siteTokenStore は実物を使う。
 */
import { io } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** socket.io-client が返すソケットのモック。on で登録したハンドラを呼び出せるようにする */
const fakeSocket = vi.hoisted(() => {
  const handlers: Record<string, (payload?: unknown) => void> = {};
  return {
    handlers,
    id: "socket-1",
    on: vi.fn((event: string, handler: (payload?: unknown) => void) => {
      handlers[event] = handler;
    }),
    emit: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
});

vi.mock("socket.io-client", () => ({
  io: vi.fn(() => fakeSocket),
}));
vi.mock("../../utils/userIdManager", () => ({
  userIdManager: { getUserId: () => "uuid-営業部の佐藤さんの端末" },
}));

describe("socketClient のスレッド購読", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("未接続で購読した場合、接続したときにスレッド ID と本人の userId を送ること", async () => {
    const { socketClient } = await import("./socketClient");

    socketClient.subscribeToThread("650000000000000000000099");
    fakeSocket.handlers.connect();

    expect(fakeSocket.emit).toHaveBeenCalledWith("subscribe-thread", {
      threadId: "650000000000000000000099",
      userId: "uuid-営業部の佐藤さんの端末",
    });
  });

  it("接続済みで購読した場合、すぐにスレッド ID と本人の userId を送ること", async () => {
    const { socketClient } = await import("./socketClient");
    fakeSocket.handlers.connect();

    socketClient.subscribeToThread("650000000000000000000098");

    expect(fakeSocket.emit).toHaveBeenCalledWith("subscribe-thread", {
      threadId: "650000000000000000000098",
      userId: "uuid-営業部の佐藤さんの端末",
    });
  });
});

describe("socketClient の接続先", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("API のベース URL がパスを含む場合、パスを除いたオリジンに接続すること", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "https://idobata.example.com/api/idea");

    await import("./socketClient");

    expect(io).toHaveBeenCalledWith(
      "https://idobata.example.com",
      expect.anything()
    );
  });

  it("API のベース URL がオリジンだけの場合、そのオリジンに接続すること", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "http://localhost:3000");

    await import("./socketClient");

    expect(io).toHaveBeenCalledWith("http://localhost:3000", expect.anything());
  });
});

describe("socketClient のログイン", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
  });

  /** io に渡した auth 関数を呼び、接続時にサーバーへ渡す値を返す */
  const authSentOnConnect = async (): Promise<unknown> => {
    const options = vi.mocked(io).mock.calls[0][1];
    const auth = options?.auth;
    if (typeof auth !== "function") {
      throw new Error("io に auth 関数が渡されていません");
    }
    return new Promise((resolve) => auth(resolve));
  };

  it("ログイン中は、接続のたびにその時点のトークンをサーバーへ渡すこと", async () => {
    const { siteTokenStore } = await import("../auth/siteTokenStore");
    await import("./socketClient");

    // 前提: ソケットはログイン前に作られるため、接続時に読み直す必要がある
    siteTokenStore.saveToken("token-of-site-viewer");

    expect(await authSentOnConnect()).toEqual({
      token: "token-of-site-viewer",
    });
  });

  it("ログインしていなければ、トークンを渡さないこと", async () => {
    await import("./socketClient");

    expect(await authSentOnConnect()).toEqual({});
  });

  it("サーバーが unauthorized で接続を拒否したら、ログイン状態を解除すること", async () => {
    const { siteTokenStore } = await import("../auth/siteTokenStore");
    await import("./socketClient");
    siteTokenStore.saveToken("token-of-deleted-account");
    // 接続時に削除済みアカウントのトークンを渡す
    await authSentOnConnect();

    fakeSocket.handlers.connect_error(new Error("unauthorized"));

    expect(siteTokenStore.getSnapshot()).toMatchObject({
      token: null,
      serverRequiresLogin: true,
    });
  });

  it("古いトークンで接続して拒否されても、その間にログインし直したトークンは消さないこと", async () => {
    const { siteTokenStore } = await import("../auth/siteTokenStore");
    await import("./socketClient");
    siteTokenStore.saveToken("token-of-old-session");
    // 接続時に古いトークンを渡す
    await authSentOnConnect();
    siteTokenStore.saveToken("token-of-new-session");

    fakeSocket.handlers.connect_error(new Error("unauthorized"));

    expect(siteTokenStore.getSnapshot().token).toBe("token-of-new-session");
  });

  it("unauthorized 以外の接続エラー（通信の切断など）では、ログイン状態を変えないこと", async () => {
    const { siteTokenStore } = await import("../auth/siteTokenStore");
    await import("./socketClient");
    siteTokenStore.saveToken("token-of-site-viewer");

    fakeSocket.handlers.connect_error(new Error("websocket error"));

    expect(siteTokenStore.getSnapshot().token).toBe("token-of-site-viewer");
  });

  it("古いトークンで拒否されたとき、すでにログインし直していれば、新しいトークンで接続し直すこと", async () => {
    // 前提: サーバーに拒否された接続は、Socket.IO が自動では再接続しない
    const { siteTokenStore } = await import("../auth/siteTokenStore");
    await import("./socketClient");
    siteTokenStore.saveToken("token-of-old-session");
    await authSentOnConnect();
    siteTokenStore.saveToken("token-of-new-session");

    fakeSocket.handlers.connect_error(new Error("unauthorized"));

    expect(fakeSocket.connect).toHaveBeenCalledTimes(1);
  });

  it("接続を拒否された後にログインし直すと、同じテーマをもう一度購読できること", async () => {
    const { siteTokenStore } = await import("../auth/siteTokenStore");
    const { socketClient } = await import("./socketClient");
    siteTokenStore.saveToken("token-of-expired-session");
    socketClient.subscribeToTheme("650000000000000000000001");
    await authSentOnConnect();
    fakeSocket.handlers.connect_error(new Error("unauthorized"));
    fakeSocket.connect.mockClear();

    // ログインし直して、同じテーマの画面をもう一度開く
    siteTokenStore.saveToken("token-of-new-session");
    socketClient.subscribeToTheme("650000000000000000000001");

    expect(fakeSocket.connect).toHaveBeenCalledTimes(1);
  });

  it("ログアウトすると切断し、ログインし直した後に同じテーマ・スレッドをもう一度購読できること", async () => {
    const { siteTokenStore } = await import("../auth/siteTokenStore");
    const { socketClient } = await import("./socketClient");
    siteTokenStore.saveToken("token-of-site-viewer");
    fakeSocket.handlers.connect();
    socketClient.subscribeToTheme("650000000000000000000001");
    socketClient.subscribeToThread("650000000000000000000002");

    siteTokenStore.logout();
    fakeSocket.handlers.disconnect();
    expect(fakeSocket.disconnect).toHaveBeenCalledTimes(1);
    fakeSocket.emit.mockClear();

    socketClient.subscribeToTheme("650000000000000000000001");
    socketClient.subscribeToThread("650000000000000000000002");
    fakeSocket.handlers.connect();

    expect(fakeSocket.emit).toHaveBeenCalledWith(
      "subscribe-theme",
      "650000000000000000000001"
    );
    expect(fakeSocket.emit).toHaveBeenCalledWith("subscribe-thread", {
      threadId: "650000000000000000000002",
      userId: "uuid-営業部の佐藤さんの端末",
    });
  });
});

describe("socketClient の opinions-changed（Issue #512）", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("意見の公開状態が変わった通知を購読に届け、購読をやめたら届けないこと", async () => {
    const { socketClient } = await import("./socketClient");
    const callback = vi.fn();
    const unsubscribe = socketClient.onOpinionsChanged(callback);
    const event = { themeId: "650000000000000000000001" };

    fakeSocket.handlers["opinions-changed"](event);
    expect(callback.mock.calls).toEqual([[event]]);

    unsubscribe();
    fakeSocket.handlers["opinions-changed"](event);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("切れた接続がつながり直したら、購読中のテーマの通知を1回届けること。最初の接続では届けないこと", async () => {
    const { socketClient } = await import("./socketClient");
    const callback = vi.fn();
    socketClient.onOpinionsChanged(callback);
    socketClient.subscribeToTheme("650000000000000000000001");

    fakeSocket.handlers.connect();
    expect(callback).not.toHaveBeenCalled();

    fakeSocket.handlers.disconnect();
    fakeSocket.handlers.connect();
    expect(callback.mock.calls).toEqual([
      [{ themeId: "650000000000000000000001" }],
    ]);
  });
});
