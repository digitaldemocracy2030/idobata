/**
 * HttpClient のログイン関連の振る舞いのテスト
 *
 * 目的: ポータルにログインしているとき、API へのリクエストに Authorization ヘッダを付けること
 *       （JSON・FormData の両方）と、API が 401 を返したらログイン状態を解除することを検証する。
 * 前提: fetch はモックし、送られたリクエストを確かめる。siteTokenStore は実物を使う
 *       （localStorage は jsdom のもの）。モジュールの状態をテストごとに作り直すため、
 *       vi.resetModules() の後で動的に import する。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();

/** JSON を返すレスポンスを作る */
const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** HttpClient と siteTokenStore を読み込み直す */
const load = async () => {
  const { HttpClient } = await import("./httpClient");
  const { siteTokenStore } = await import("../auth/siteTokenStore");
  return {
    client: new HttpClient({ baseUrl: "https://forum.example.com/api" }),
    siteTokenStore,
  };
};

/** fetch に渡された n 回目のリクエストのヘッダを返す */
const sentHeaders = (callIndex = 0): Headers =>
  new Headers((fetchMock.mock.calls[callIndex][1] as RequestInit).headers);

describe("HttpClient のログイン関連の振る舞い", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ログイン中は、JSON のリクエストに Authorization ヘッダを付けること", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { themes: [] }));
    const { client, siteTokenStore } = await load();
    siteTokenStore.saveToken("token-of-portal-viewer");

    await client.get("/themes");

    expect(sentHeaders().get("Authorization")).toBe(
      "Bearer token-of-portal-viewer"
    );
  });

  it("ログイン中は、プロフィール画像のアップロード（FormData）にも Authorization ヘッダを付けること", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { profileImagePath: "/a" }));
    const { client, siteTokenStore } = await load();
    siteTokenStore.saveToken("token-of-portal-viewer");

    await client.postFormData("/users/uuid-1/profile-image", new FormData());

    expect(sentHeaders().get("Authorization")).toBe(
      "Bearer token-of-portal-viewer"
    );
  });

  it("ログインしていなければ、Authorization ヘッダを付けないこと", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { themes: [] }));
    const { client } = await load();

    await client.get("/themes");

    expect(sentHeaders().has("Authorization")).toBe(false);
  });

  it("API が 401 を返したら、トークンを消してサーバーがログインを求めていると記録すること", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(401, { message: "ログインが必要です" })
    );
    const { client, siteTokenStore } = await load();
    siteTokenStore.saveToken("token-of-deleted-account");

    const result = await client.get("/themes");

    expect(result.isErr()).toBe(true);
    expect(siteTokenStore.getSnapshot()).toMatchObject({
      token: null,
      serverRequiresLogin: true,
    });
  });

  it("ログイン前に送ったリクエストの 401 が後から返っても、その間にログインしたトークンは消さないこと", async () => {
    // 前提: リクエストの応答が返る前に、利用者が別のタブなどでログインした場合
    let respond: (response: Response) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        respond = resolve;
      })
    );
    const { client, siteTokenStore } = await load();

    const pending = client.get("/themes");
    siteTokenStore.saveToken("token-of-new-session");
    respond(jsonResponse(401, { message: "ログインが必要です" }));
    await pending;

    expect(siteTokenStore.getSnapshot().token).toBe("token-of-new-session");
  });

  it("401 以外のエラー（500）では、ログイン状態を変えないこと", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(500, { message: "サーバーエラーが発生しました" })
    );
    const { client, siteTokenStore } = await load();
    siteTokenStore.saveToken("token-of-portal-viewer");

    await client.get("/themes");

    expect(siteTokenStore.getSnapshot().token).toBe("token-of-portal-viewer");
  });
});
