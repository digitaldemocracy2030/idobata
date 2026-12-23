/**
 * 管理画面の AuthContext のテスト
 *
 * 目的: 利用者画面の閲覧用の共有アカウント（viewer）では管理画面にログインできないこと、
 *       admin・editor は従来どおりログインできることを検証する。
 * 前提: apiClient はモックし、localStorage は jsdom のものを使う。
 */
import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../services/api/apiClient";
import type { User } from "../services/api/types";
import { AuthProvider, useAuth } from "./AuthContext";

vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    login: vi.fn(),
    getCurrentUser: vi.fn(),
  },
}));

const siteViewer: User = {
  id: "650000000000000000000013",
  name: "閲覧用 共有アカウント",
  email: "viewer@example.com",
  role: "viewer",
};

const officeAdmin: User = {
  id: "6500000000000000000000aa",
  name: "研修事務局 田中",
  email: "tanaka@example.com",
  role: "admin",
};

/** ログイン API が、指定したユーザーとトークンを返すようにする */
const loginReturns = (user: User, token: string) => {
  vi.mocked(apiClient.login).mockResolvedValue({
    isOk: () => true,
    value: { token, user },
  } as Awaited<ReturnType<typeof apiClient.login>>);
};

/** AuthProvider の中で useAuth の値を受け取る */
const renderAuth = () => {
  const captured: { current: ReturnType<typeof useAuth> | null } = {
    current: null,
  };
  const Capture = () => {
    captured.current = useAuth();
    return null;
  };
  render(
    <AuthProvider>
      <Capture />
    </AuthProvider>
  );
  return captured;
};

describe("管理画面の AuthContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  test("利用者画面の閲覧用（viewer）でログインすると、ログインできずトークンも保存しないこと", async () => {
    loginReturns(siteViewer, "token-of-site-viewer");
    const auth = renderAuth();
    await waitFor(() => expect(auth.current?.isLoading).toBe(false));

    let outcome: string | undefined;
    await act(async () => {
      outcome = await auth.current?.login(
        "viewer@example.com",
        "共有パスワード2026"
      );
    });

    expect(outcome).toBe("viewer_account");
    expect(auth.current?.isAuthenticated).toBe(false);
    expect(localStorage.getItem("auth_token")).toBeNull();
  });

  test("admin でログインすると、ログインできトークンを保存すること", async () => {
    loginReturns(officeAdmin, "token-of-office-admin");
    const auth = renderAuth();
    await waitFor(() => expect(auth.current?.isLoading).toBe(false));

    let outcome: string | undefined;
    await act(async () => {
      outcome = await auth.current?.login("tanaka@example.com", "パスワード");
    });

    expect(outcome).toBe("success");
    expect(auth.current?.isAuthenticated).toBe(true);
    expect(localStorage.getItem("auth_token")).toBe("token-of-office-admin");
  });

  test("メールアドレスかパスワードが違えば invalid_credentials を返すこと", async () => {
    vi.mocked(apiClient.login).mockResolvedValue({
      isOk: () => false,
    } as Awaited<ReturnType<typeof apiClient.login>>);
    const auth = renderAuth();
    await waitFor(() => expect(auth.current?.isLoading).toBe(false));

    let outcome: string | undefined;
    await act(async () => {
      outcome = await auth.current?.login("tanaka@example.com", "まちがい");
    });

    expect(outcome).toBe("invalid_credentials");
    expect(auth.current?.isAuthenticated).toBe(false);
  });

  test("保存済みのトークンが viewer のものなら、ログイン状態にせずトークンを消すこと", async () => {
    // 前提: 利用者画面と管理画面は同じオリジンのため、別の経路で viewer のトークンが入っていることがある
    localStorage.setItem("auth_token", "token-of-site-viewer");
    vi.mocked(apiClient.getCurrentUser).mockResolvedValue({
      isOk: () => true,
      value: { user: siteViewer },
    } as Awaited<ReturnType<typeof apiClient.getCurrentUser>>);

    const auth = renderAuth();
    await waitFor(() => expect(auth.current?.isLoading).toBe(false));

    expect(auth.current?.isAuthenticated).toBe(false);
    expect(localStorage.getItem("auth_token")).toBeNull();
  });

  test("保存済みのトークンの確認中にログインし直したら、遅れて返った確認の結果で新しいログインを消さないこと", async () => {
    // 前提: 保存済みのトークンは viewer のもので、その確認が終わる前に admin がログインする
    localStorage.setItem("auth_token", "token-of-site-viewer");
    type CurrentUser = Awaited<ReturnType<typeof apiClient.getCurrentUser>>;
    let finishCheck: (result: CurrentUser) => void = () => {};
    vi.mocked(apiClient.getCurrentUser).mockReturnValue(
      new Promise<CurrentUser>((resolve) => {
        finishCheck = resolve;
      })
    );
    loginReturns(officeAdmin, "token-of-office-admin");
    const auth = renderAuth();

    await act(async () => {
      await auth.current?.login("tanaka@example.com", "田中のパスワード");
    });
    await act(async () => {
      finishCheck({
        isOk: () => true,
        value: { user: siteViewer },
      } as CurrentUser);
    });

    expect(localStorage.getItem("auth_token")).toBe("token-of-office-admin");
    expect(auth.current?.token).toBe("token-of-office-admin");
    expect(auth.current?.user?.role).toBe("admin");
    expect(auth.current?.isLoading).toBe(false);
  });
});
