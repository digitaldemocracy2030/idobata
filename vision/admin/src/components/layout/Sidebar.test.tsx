/**
 * Sidebar のユニットテスト
 *
 * 目的: ログイン中のユーザーの役割に応じて、
 *       「ユーザー管理」へのリンクを出し分けることを検証する。
 */
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { useAuth } from "../../contexts/AuthContext";
import Sidebar from "./Sidebar";

vi.mock("../../contexts/AuthContext", () => ({
  useAuth: vi.fn(),
}));

/** 指定した役割のユーザーでログインしている状態にする */
const loginAs = (role: "admin" | "editor") => {
  vi.mocked(useAuth).mockReturnValue({
    user: {
      id: "user-1",
      name: "山田花子",
      email: "hanako@example.com",
      role,
    },
    token: "dummy-token",
    isAuthenticated: true,
    isLoading: false,
    login: vi.fn(),
    logout: vi.fn(),
  });
};

const renderSidebar = () =>
  render(
    <MemoryRouter>
      <Sidebar />
    </MemoryRouter>
  );

describe("Sidebar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("admin のユーザーには「ユーザー管理」のリンクが表示されること", () => {
    loginAs("admin");
    renderSidebar();

    expect(
      screen.getByRole("link", { name: "ユーザー管理" }).getAttribute("href")
    ).toBe("/users");
  });

  test("editor のユーザーには「ユーザー管理」のリンクが表示されないこと", () => {
    loginAs("editor");
    renderSidebar();

    // 共通のリンクは表示されている（描画自体は行われている）ことを確認する
    screen.getByRole("link", { name: "テーマ管理" });
    expect(screen.queryByRole("link", { name: "ユーザー管理" })).toBeNull();
  });

  test.each(["admin", "editor"] as const)(
    "%s のユーザーには、GitHub のリリース一覧を新しいタブで開く「更新履歴」のリンクが表示されること",
    (role) => {
      loginAs(role);
      renderSidebar();

      const link = screen.getByRole("link", {
        name: "更新履歴（新しいタブで開く）",
      });
      expect(link.getAttribute("href")).toBe(
        "https://github.com/digitaldemocracy2030/idobata/releases"
      );
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  );
});
