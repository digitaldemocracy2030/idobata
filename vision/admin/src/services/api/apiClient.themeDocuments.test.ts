/**
 * apiClient のテーマ参考資料API のテスト（issue #200）
 *
 * 目的: 管理画面からバックエンドの参考資料API（/api/themes/:themeId/documents）を呼ぶときに、
 *       正しいメソッド・パス・本文・認証ヘッダーで送ることを検証する。
 *       - 添付は multipart（FormData）で送り、Content-Type は付けない（ブラウザに境界を付けさせるため）
 *       - 削除の成功（204・本文なし）を成功として扱う
 *       - 失敗時は、バックエンドが返した理由をエラーのメッセージにする
 * 前提: fetch はモックする。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "./apiClient";

const THEME_ID = "650000000000000000000001";
const DOCUMENT_ID = "650000000000000000000101";

/** API が返す参考資料（就業規則） */
const workRulesDocument = {
  _id: DOCUMENT_ID,
  fileName: "就業規則.md",
  fileType: "md",
  text: "在宅勤務は週2日まで認められています。",
  charCount: 19,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
};

/** fetch をモックし、指定の応答を返す。呼ばれた URL と設定を後から読めるようにする */
const mockFetch = (response: Response) => {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

/** fetch に渡された URL と設定を取り出す */
const lastFetchCall = (fetchMock: ReturnType<typeof vi.fn>) => {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return { url, init, headers: new Headers(init.headers) };
};

beforeEach(() => {
  localStorage.setItem("auth_token", "token-of-general-affairs-admin");
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("apiClient.getThemeDocuments", () => {
  test("テーマの参考資料の一覧を、認証ヘッダーつきで取得すること", async () => {
    const listResponse = {
      documents: [workRulesDocument],
      totalChars: 19,
      maxTotalChars: 100000,
    };
    const fetchMock = mockFetch(
      new Response(JSON.stringify(listResponse), { status: 200 })
    );

    const result = await apiClient.getThemeDocuments(THEME_ID);

    expect(result._unsafeUnwrap()).toEqual(listResponse);
    const { url, headers } = lastFetchCall(fetchMock);
    expect(url).toMatch(new RegExp(`/api/themes/${THEME_ID}/documents$`));
    expect(headers.get("Authorization")).toBe(
      "Bearer token-of-general-affairs-admin"
    );
  });
});

describe("apiClient.uploadThemeDocument", () => {
  test("ファイルと変更理由を multipart で送り、Content-Type を自分では付けないこと", async () => {
    const fetchMock = mockFetch(
      new Response(JSON.stringify(workRulesDocument), { status: 201 })
    );
    const file = new File(["在宅勤務は週2日まで"], "就業規則.md", {
      type: "text/markdown",
    });

    const result = await apiClient.uploadThemeDocument(
      THEME_ID,
      file,
      "最新の就業規則を参照させるため"
    );

    expect(result._unsafeUnwrap()).toEqual(workRulesDocument);
    const { url, init, headers } = lastFetchCall(fetchMock);
    expect(url).toMatch(new RegExp(`/api/themes/${THEME_ID}/documents$`));
    expect(init.method).toBe("POST");
    expect(headers.get("Content-Type")).toBeNull();
    expect(headers.get("Authorization")).toBe(
      "Bearer token-of-general-affairs-admin"
    );
    const body = init.body as FormData;
    expect((body.get("file") as File).name).toBe("就業規則.md");
    expect(body.get("reason")).toBe("最新の就業規則を参照させるため");
  });

  test("変更理由がなければ reason を送らないこと（下書きのテーマ）", async () => {
    const fetchMock = mockFetch(
      new Response(JSON.stringify(workRulesDocument), { status: 201 })
    );

    await apiClient.uploadThemeDocument(
      THEME_ID,
      new File(["在宅勤務は週2日まで"], "就業規則.md")
    );

    const body = lastFetchCall(fetchMock).init.body as FormData;
    expect(body.has("reason")).toBe(false);
  });

  test("サイズ超過（413）では、バックエンドが返した理由をメッセージにすること", async () => {
    const reason =
      "ファイルが大きすぎます。5MB 以下のファイルを添付してください。";
    mockFetch(
      new Response(JSON.stringify({ message: reason }), { status: 413 })
    );

    const result = await apiClient.uploadThemeDocument(
      THEME_ID,
      new File(["大きな資料"], "大きな資料.pdf")
    );

    const error = result._unsafeUnwrapErr();
    expect(error.status).toBe(413);
    expect(error.message).toBe(reason);
  });
});

describe("apiClient.updateThemeDocument", () => {
  test("テキストと変更理由を JSON で PUT すること", async () => {
    const fetchMock = mockFetch(
      new Response(
        JSON.stringify({ ...workRulesDocument, text: "在宅勤務は週3日まで" }),
        { status: 200 }
      )
    );

    const result = await apiClient.updateThemeDocument(THEME_ID, DOCUMENT_ID, {
      text: "在宅勤務は週3日まで",
      reason: "規程の改定を反映",
    });

    expect(result._unsafeUnwrap().text).toBe("在宅勤務は週3日まで");
    const { url, init, headers } = lastFetchCall(fetchMock);
    expect(url).toMatch(
      new RegExp(`/api/themes/${THEME_ID}/documents/${DOCUMENT_ID}$`)
    );
    expect(init.method).toBe("PUT");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(init.body as string)).toEqual({
      text: "在宅勤務は週3日まで",
      reason: "規程の改定を反映",
    });
  });

  test("他の操作と競合した（409）ときは、バックエンドが返した理由をメッセージにすること", async () => {
    const reason =
      "参考資料が他の操作で変更または削除されました。読み込み直してから編集してください。";
    mockFetch(
      new Response(JSON.stringify({ message: reason }), { status: 409 })
    );

    const result = await apiClient.updateThemeDocument(THEME_ID, DOCUMENT_ID, {
      text: "古い本文をもとに書き換えた本文",
    });

    expect(result._unsafeUnwrapErr().message).toBe(reason);
  });
});

describe("apiClient.deleteThemeDocument", () => {
  test("本文のない 204 を成功として扱い、変更理由を JSON で送ること", async () => {
    const fetchMock = mockFetch(new Response(null, { status: 204 }));

    const result = await apiClient.deleteThemeDocument(
      THEME_ID,
      DOCUMENT_ID,
      "古い規程を参照させないため"
    );

    expect(result.isOk()).toBe(true);
    const { url, init } = lastFetchCall(fetchMock);
    expect(url).toMatch(
      new RegExp(`/api/themes/${THEME_ID}/documents/${DOCUMENT_ID}$`)
    );
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(init.body as string)).toEqual({
      reason: "古い規程を参照させないため",
    });
  });
});

describe("apiClient.updateThemeDocumentSourceGuide", () => {
  test("要約・トピック・変更理由を JSON で PUT すること", async () => {
    const fetchMock = mockFetch(
      new Response(JSON.stringify(workRulesDocument), { status: 200 })
    );

    await apiClient.updateThemeDocumentSourceGuide(THEME_ID, DOCUMENT_ID, {
      summary: "在宅勤務の日数と申請の方法を定めた規程です。",
      topics: ["在宅勤務の日数", "申請の方法"],
      reason: "申請の期限を要約に加えるため",
    });

    const { url, init } = lastFetchCall(fetchMock);
    expect(url).toMatch(
      new RegExp(
        `/api/themes/${THEME_ID}/documents/${DOCUMENT_ID}/source-guide$`
      )
    );
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body as string)).toEqual({
      summary: "在宅勤務の日数と申請の方法を定めた規程です。",
      topics: ["在宅勤務の日数", "申請の方法"],
      reason: "申請の期限を要約に加えるため",
    });
  });
});

describe("apiClient.regenerateThemeDocumentSourceGuide", () => {
  test("再生成を POST し、受け付け（202）を成功として扱うこと", async () => {
    const fetchMock = mockFetch(
      new Response(
        JSON.stringify({
          ...workRulesDocument,
          sourceGuideStatus: "generating",
        }),
        { status: 202 }
      )
    );

    const result = await apiClient.regenerateThemeDocumentSourceGuide(
      THEME_ID,
      DOCUMENT_ID
    );

    expect(result._unsafeUnwrap().sourceGuideStatus).toBe("generating");
    const { url, init } = lastFetchCall(fetchMock);
    expect(url).toMatch(
      new RegExp(
        `/api/themes/${THEME_ID}/documents/${DOCUMENT_ID}/source-guide/regenerate$`
      )
    );
    expect(init.method).toBe("POST");
  });
});

describe("apiClient.generateThemeDocumentSourceGuides", () => {
  test("ソースガイドの一括作成を POST し、受け付け（202）を成功として、今の資料の一覧を返すこと", async () => {
    const fetchMock = mockFetch(
      new Response(
        JSON.stringify({
          documents: [
            { ...workRulesDocument, sourceGuideStatus: "generating" },
          ],
        }),
        { status: 202 }
      )
    );

    const result = await apiClient.generateThemeDocumentSourceGuides(THEME_ID);

    expect(result._unsafeUnwrap().documents[0].sourceGuideStatus).toBe(
      "generating"
    );
    const { url, init } = lastFetchCall(fetchMock);
    expect(url).toMatch(
      new RegExp(`/api/themes/${THEME_ID}/documents/source-guides/generate$`)
    );
    expect(init.method).toBe("POST");
  });
});
