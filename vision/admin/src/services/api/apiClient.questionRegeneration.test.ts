/**
 * apiClient の重要論点のセットの操作（作り直し・まとめての公開と破棄）のテスト（issue #293）
 *
 * 目的: 管理画面から、論点をセットとして作り直し・公開・破棄できることを検証する。
 *       - generateQuestions は、保存した論点の数と、置き換えた古い下書きの数を返すこと
 *       - publishDraftQuestions は、取り下げの理由を指定したときだけボディで送り、公開・取り下げた数を返すこと
 *       - discardDraftQuestions は、下書きのセットを破棄し、破棄した数を返すこと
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
      "論点を作り直したため"
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(
      new RegExp(`/api/themes/${THEME_ID}/questions/drafts/publish$`)
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      withdrawalReason: "論点を作り直したため",
    });
    expect(result._unsafeUnwrap()).toMatchObject({
      publishedCount: 6,
      withdrawnCount: 6,
    });
  });

  test("理由を指定しなければ（公開中の論点が無いとき）、ボディを送らない", async () => {
    const fetchMock = stubFetchResponding({
      message: "Draft questions published successfully",
      publishedCount: 6,
      withdrawnCount: 0,
    });

    await apiClient.publishDraftQuestions(THEME_ID);

    expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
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
