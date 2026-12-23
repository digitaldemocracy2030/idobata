/**
 * apiClient の参考資料の取得のテスト（issue #200）
 *
 * 目的: 参加者がテーマの参考資料を読むときに、バックエンドの参加者向けの読み取りAPI
 *       （/api/themes/:themeId/reference-documents）の正しいパスを呼ぶことを検証する。
 *       管理者専用の /documents を呼ばないことも、パスで確かめる。
 * 前提: HttpClient はモックし、get に渡されたパスと、返した結果をそのまま返すことを観測する。
 */
import { ok } from "neverthrow";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("./httpClient", () => ({
  HttpClient: vi.fn(function (this: { get: typeof mocks.get }) {
    this.get = mocks.get;
  }),
}));

import { apiClient } from "./apiClient";

const THEME_ID = "650000000000000000000001";
const DOCUMENT_ID = "650000000000000000000101";

/** 参加者向けの一覧に含まれる資料（就業規則） */
const workRulesSummary = {
  _id: DOCUMENT_ID,
  fileName: "就業規則.md",
  fileType: "md" as const,
  charCount: 19,
  updatedAt: "2026-12-02T09:00:00.000Z",
  sourceGuide: {
    summary: "在宅勤務の日数を定めた規程です。",
    topics: ["在宅勤務の日数"],
  },
};

describe("apiClient.getReferenceDocuments", () => {
  it("参加者向けの参考資料の一覧を取得すること", async () => {
    mocks.get.mockResolvedValue(ok({ documents: [workRulesSummary] }));

    const result = await apiClient.getReferenceDocuments(THEME_ID);

    expect(mocks.get).toHaveBeenCalledWith(
      `/themes/${THEME_ID}/reference-documents`
    );
    expect(result._unsafeUnwrap()).toEqual({ documents: [workRulesSummary] });
  });
});

describe("apiClient.getReferenceDocument", () => {
  it("参加者向けの参考資料1件（本文つき）を取得すること", async () => {
    const detail = {
      ...workRulesSummary,
      text: "在宅勤務は週2日まで認められています。",
    };
    mocks.get.mockResolvedValue(ok(detail));

    const result = await apiClient.getReferenceDocument(THEME_ID, DOCUMENT_ID);

    expect(mocks.get).toHaveBeenCalledWith(
      `/themes/${THEME_ID}/reference-documents/${DOCUMENT_ID}`
    );
    expect(result._unsafeUnwrap()).toEqual(detail);
  });
});
