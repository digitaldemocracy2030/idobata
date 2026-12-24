/**
 * apiClient の重要論点の操作（生成・公開・破棄・取り下げ）のテスト（issue #293, #593）
 *
 * 目的: 管理画面から、論点を生成・公開・破棄・取り下げできることを検証する。
 *       - generateQuestions は、保存した論点の数と、置き換えた古い下書きの数を返すこと
 *       - publishDraftQuestions は、公開中の論点の扱いと取り下げの理由を送り、公開・取り下げた数を返すこと
 *       - discardDraftQuestions は、下書きのセットを破棄し、破棄した数を返すこと
 *       - 1件ずつの公開・破棄・取り下げは、論点ごとの API を呼ぶこと
 * 前提: fetch はモックする。
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "./apiClient";

afterEach(() => {
  vi.unstubAllGlobals();
});

const THEME_ID = "650000000000000000000001";

/** 指定した JSON を 200 で返す fetch のモックを登録する */
const stubFetchResponding = (body: unknown) => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

describe("apiClient.generateQuestions", () => {
  test("テーマの生成 API を呼び、保存した論点の数と置き換えた古い下書きの数を返す", async () => {
    const fetchMock = stubFetchResponding({
      message: "Sharp questions regenerated successfully.",
      savedCount: 6,
      replacedDraftCount: 4,
    });

    const result = await apiClient.generateQuestions(THEME_ID);

    expect(String(fetchMock.mock.calls[0][0])).toMatch(
      new RegExp(`/api/themes/${THEME_ID}/generate-questions$`)
    );
    expect(result._unsafeUnwrap()).toMatchObject({
      savedCount: 6,
      replacedDraftCount: 4,
    });
  });
});

describe("apiClient.publishDraftQuestions", () => {
  test("下書きのセットの公開 API に、取り下げの理由をボディで送り、公開・取り下げた数を返す", async () => {
    const fetchMock = stubFetchResponding({
      message: "Draft questions published successfully",
      publishedCount: 6,
      withdrawnCount: 6,
    });

    const result = await apiClient.publishDraftQuestions(
      THEME_ID,
      "replace",
      "論点を作り直したため"
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(
      new RegExp(`/api/themes/${THEME_ID}/questions/drafts/publish$`)
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      mode: "replace",
      withdrawalReason: "論点を作り直したため",
    });
    expect(result._unsafeUnwrap()).toMatchObject({
      publishedCount: 6,
      withdrawnCount: 6,
    });
  });

  test("公開中の論点を残して追加するときは、理由を送らない", async () => {
    const fetchMock = stubFetchResponding({
      message: "Draft questions published successfully",
      publishedCount: 6,
      withdrawnCount: 0,
    });

    await apiClient.publishDraftQuestions(THEME_ID, "add");

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      mode: "add",
    });
  });
});

describe("apiClient.discardDraftQuestions", () => {
  test("下書きのセットの破棄 API を DELETE で呼び、破棄した数を返す", async () => {
    const fetchMock = stubFetchResponding({
      message: "Draft questions discarded successfully",
      discardedCount: 6,
    });

    const result = await apiClient.discardDraftQuestions(THEME_ID);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(
      new RegExp(`/api/themes/${THEME_ID}/questions/drafts$`)
    );
    expect(init.method).toBe("DELETE");
    expect(result._unsafeUnwrap().discardedCount).toBe(6);
  });
});

describe("apiClient の論点1件の操作（Issue #593）", () => {
  const QUESTION_ID = "650000000000000000000011";
  const questionPath = `/api/themes/${THEME_ID}/questions/${QUESTION_ID}`;

  test.each([
    [
      "公開",
      () => apiClient.publishQuestion(THEME_ID, QUESTION_ID),
      "POST",
      "/publish",
      undefined,
    ],
    [
      "破棄",
      () => apiClient.discardQuestion(THEME_ID, QUESTION_ID),
      "DELETE",
      "",
      undefined,
    ],
    [
      "取り下げ",
      () => apiClient.withdrawQuestion(THEME_ID, QUESTION_ID, "重なるため"),
      "POST",
      "/withdraw",
      JSON.stringify({ withdrawalReason: "重なるため" }),
    ],
  ])("%sは、論点の API を呼ぶ", async (_label, call, method, suffix, body) => {
    const fetchMock = stubFetchResponding({ message: "ok" });

    const result = await call();

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url).endsWith(`${questionPath}${suffix}`)).toBe(true);
    expect(init.method).toBe(method);
    expect(init.body).toBe(body);
    expect(result.isOk()).toBe(true);
  });
});
