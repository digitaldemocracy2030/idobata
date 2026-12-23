/**
 * apiClient.getQuestionClusterMap のテスト（issue #301）
 *
 * 目的: クラスタリング方式で作った重要論点の散布図を、管理者用 API から取得できることを検証する。
 *       - テーマの cluster-map API を呼ぶこと
 *       - レスポンスの clusterMap を返すこと（記録が無ければ null）
 * 前提: fetch はモックする。
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "./apiClient";

afterEach(() => {
  vi.unstubAllGlobals();
});

const THEME_ID = "650000000000000000000001";

/** fetch が、指定した本文を 200 で返すようにする */
const stubFetchWith = (body: unknown) => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

describe("apiClient.getQuestionClusterMap", () => {
  test("テーマの cluster-map API を呼び、散布図を返す", async () => {
    const clusterMap = {
      createdAt: "2026-12-01T10:00:00.000Z",
      embeddingModel: "openai/text-embedding-3-small",
      threshold: { kind: "opinions", min: 3 },
      clusters: [
        {
          label: 0,
          problemCount: 1,
          writerCount: 1,
          question: { kind: "none" },
        },
      ],
      points: [{ x: 1, y: 2, label: 0, text: "バスの本数が少ない。" }],
    };
    const fetchMock = stubFetchWith({ clusterMap });

    const result = await apiClient.getQuestionClusterMap(THEME_ID);

    expect(String(fetchMock.mock.calls[0][0])).toMatch(
      new RegExp(`/api/themes/${THEME_ID}/questions/cluster-map$`)
    );
    expect(result._unsafeUnwrap()).toEqual(clusterMap);
  });

  test("記録が無ければ null を返す", async () => {
    stubFetchWith({ clusterMap: null });

    const result = await apiClient.getQuestionClusterMap(THEME_ID);

    expect(result._unsafeUnwrap()).toBeNull();
  });
});
