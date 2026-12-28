/**
 * apiClient の、意見の一覧・非公開・元に戻す API のテスト（Issue #512）
 *
 * 目的: 管理者用 API を正しい URL・メソッド・本文で呼び、応答とエラーを画面が使える形で返すことを検証する。
 * 前提: fetch はモックする。
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "./apiClient";

afterEach(() => {
  vi.unstubAllGlobals();
});

const THEME_ID = "650000000000000000000001";
const opinion = {
  _id: "650000000000000000000011",
  type: "solution",
  statement: "街灯を増やす",
  createdAt: "2026-12-01T09:00:00.000Z",
  visibility: "public",
} as const;

/** fetch が指定した応答を返すようにする */
const stubFetch = (body: object, status = 200) => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

describe("apiClient の意見の API", () => {
  test("getOpinions は、応答の opinions を返す", async () => {
    const fetchMock = stubFetch({ opinions: [opinion] });

    const result = await apiClient.getOpinions(THEME_ID);

    expect(String(fetchMock.mock.calls[0][0])).toMatch(
      new RegExp(`/api/themes/${THEME_ID}/opinions$`)
    );
    expect(result._unsafeUnwrap()).toEqual([opinion]);
  });

  test("hideOpinion は、種類と ID の URL に理由の区分を送る", async () => {
    const response = {
      ...opinion,
      visibility: "hidden",
      hiding: { reason: "defamation", hiddenAt: "2026-12-02T09:00:00.000Z" },
      staleOutputs: [],
      otherOpinionsStale: true,
      derivedOpinions: [],
    };
    const fetchMock = stubFetch(response);

    const result = await apiClient.hideOpinion(THEME_ID, opinion, "defamation");

    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(
      new RegExp(`/themes/${THEME_ID}/opinions/solution/${opinion._id}/hide$`)
    );
    expect(options.method).toBe("POST");
    expect(JSON.parse(options.body)).toEqual({ reason: "defamation" });
    expect(result._unsafeUnwrap()).toEqual(response);
  });

  test("restoreOpinion は、非公開でないとき（409）の理由をエラーで返す", async () => {
    const fetchMock = stubFetch(
      { message: "この意見は非公開ではありません。" },
      409
    );

    const result = await apiClient.restoreOpinion(THEME_ID, opinion);

    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(
      new RegExp(
        `/themes/${THEME_ID}/opinions/solution/${opinion._id}/restore$`
      )
    );
    expect(options.method).toBe("POST");
    expect(result._unsafeUnwrapErr()).toMatchObject({
      status: 409,
      message: "この意見は非公開ではありません。",
    });
  });
});
