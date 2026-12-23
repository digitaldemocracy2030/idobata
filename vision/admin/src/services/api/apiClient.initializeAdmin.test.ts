/**
 * apiClient の最初の管理者の作成（POST /api/auth/initialize）のテスト
 *
 * 目的: 最初の管理者を作るときに、セットアップ用トークンを x-admin-bootstrap-token ヘッダーで送り、
 *       本文には名前・メールアドレス・パスワードだけを入れることを検証する。
 *       トークンが違うときは、バックエンドが返した理由をエラーのメッセージにする。
 * 背景: バックエンドは、環境変数 ADMIN_BOOTSTRAP_TOKEN と同じ値をこのヘッダーで送ったときだけ、
 *       最初の管理者を作る（本家 GHSA-m9mj-r35h-64cm）。
 * 前提: fetch はモックする。
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "./apiClient";

/** 研修事務局の最初の管理者 */
const firstAdmin = {
  name: "研修事務局 佐藤",
  email: "sato@example.co.jp",
  password: "十分に長い管理者のパスワード",
};

/** 運営者が .env に設定したセットアップ用トークン */
const BOOTSTRAP_TOKEN = "bootstrap-token-of-training-office";

/** fetch をモックし、指定の応答を返す */
const mockFetch = (response: Response) => {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("apiClient.initializeAdmin", () => {
  test("セットアップ用トークンをヘッダーで送り、本文には管理者の情報だけを入れる", async () => {
    const fetchMock = mockFetch(
      new Response(
        JSON.stringify({
          message: "初期管理者ユーザーが正常に作成されました",
          user: { id: "管理者001", ...firstAdmin, role: "admin" },
        }),
        { status: 201 }
      )
    );

    const result = await apiClient.initializeAdmin(firstAdmin, BOOTSTRAP_TOKEN);

    expect(result.isOk()).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/auth\/initialize$/);
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("x-admin-bootstrap-token")).toBe(
      BOOTSTRAP_TOKEN
    );
    expect(JSON.parse(String(init.body))).toEqual(firstAdmin);
  });

  test("トークンが違うときは、バックエンドが返した理由をエラーにする", async () => {
    mockFetch(
      new Response(
        JSON.stringify({ message: "セットアップ用トークンが正しくありません" }),
        { status: 401 }
      )
    );

    const result = await apiClient.initializeAdmin(firstAdmin, "違うトークン");

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toBe(
        "セットアップ用トークンが正しくありません"
      );
    }
  });
});
