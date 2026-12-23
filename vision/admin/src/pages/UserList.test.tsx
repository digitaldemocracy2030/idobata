/**
 * UserList ページのユニットテスト
 *
 * 目的: 管理者ユーザーの一覧表示・編集画面と追加画面への導線・
 *       確認ダイアログを経た削除と、そのエラー表示を検証する。
 */
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../services/api/apiClient";
import { ApiError, ApiErrorType } from "../services/api/apiError";
import UserList from "./UserList";

vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    getUsers: vi.fn(),
    deleteUser: vi.fn(),
  },
}));

type GetUsersResult = Awaited<ReturnType<typeof apiClient.getUsers>>;
type DeleteUserResult = Awaited<ReturnType<typeof apiClient.deleteUser>>;

/** 研修事務局の管理者と、広報の編集者の2人がいる一覧 */
const usersResult = {
  isOk: () => true,
  value: {
    users: [
      {
        id: "admin-tanaka",
        name: "研修事務局 田中",
        email: "tanaka@example.com",
        role: "admin",
        lastLogin: "2026-11-30T09:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "editor-suzuki",
        name: "広報 鈴木",
        email: "suzuki@example.com",
        role: "editor",
        lastLogin: null,
        createdAt: "2026-03-01T00:00:00.000Z",
      },
    ],
  },
} as GetUsersResult;

const deleteOkResult = {
  isOk: () => true,
  value: { message: "管理者ユーザーを削除しました" },
} as DeleteUserResult;

const deleteErrResult = (message: string) =>
  ({
    isOk: () => false,
    error: new ApiError(ApiErrorType.VALIDATION_ERROR, message, 400),
  }) as DeleteUserResult;

const renderUserList = () =>
  render(
    <MemoryRouter>
      <UserList />
    </MemoryRouter>
  );

/** 指定した名前のユーザーの行を返す */
const findRow = async (name: string) => {
  const cell = await screen.findByText(name);
  const row = cell.closest("tr");
  if (!row) throw new Error(`${name} の行が見つかりません`);
  return row;
};

/** 指定した名前のユーザーの削除ボタンを押し、確認ダイアログを開く */
const openDeleteDialog = async (name: string) => {
  const row = await findRow(name);
  fireEvent.click(within(row).getByRole("button", { name: "削除" }));
  return screen.findByRole("dialog");
};

describe("UserList ページ", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.getUsers).mockResolvedValue(usersResult);
  });

  test("ユーザーの名前・メールアドレス・役割が一覧に表示されること", async () => {
    renderUserList();

    const adminRow = await findRow("研修事務局 田中");
    within(adminRow).getByText("tanaka@example.com");
    within(adminRow).getByText("管理者（admin）");

    const editorRow = await findRow("広報 鈴木");
    within(editorRow).getByText("suzuki@example.com");
    within(editorRow).getByText("編集者（editor）");
    // 一度もログインしていないユーザーは、その旨を表示する
    within(editorRow).getByText("未ログイン");
    // 最終ログイン日時は、ブラウザのタイムゾーンによらず日本時間で表示する（09:00 UTC = 18:00 JST）
    within(adminRow).getByText("2026/11/30 18:00:00");
  });

  test("各行の編集リンクが、そのユーザーの編集画面を指していること", async () => {
    renderUserList();

    const row = await findRow("広報 鈴木");
    expect(
      within(row).getByRole("link", { name: "編集" }).getAttribute("href")
    ).toBe("/users/editor-suzuki/edit");
  });

  test("一覧から追加画面へのリンクがあること", async () => {
    renderUserList();

    await findRow("広報 鈴木");
    expect(
      screen.getByRole("link", { name: "ユーザーを追加" }).getAttribute("href")
    ).toBe("/users/new");
  });

  test("確認ダイアログで削除を押すと削除され、一覧から消えること", async () => {
    vi.mocked(apiClient.deleteUser).mockResolvedValue(deleteOkResult);
    renderUserList();

    const dialog = await openDeleteDialog("広報 鈴木");
    // ダイアログに削除対象の名前が出ている
    within(dialog).getByText(/広報 鈴木/);
    fireEvent.click(within(dialog).getByRole("button", { name: "削除する" }));

    await waitFor(() => {
      expect(apiClient.deleteUser).toHaveBeenCalledWith("editor-suzuki");
    });
    await screen.findByText("広報 鈴木 さんを削除しました");
    expect(screen.queryByRole("cell", { name: "広報 鈴木" })).toBeNull();
  });

  test("確認ダイアログでキャンセルすると、削除されないこと", async () => {
    renderUserList();

    const dialog = await openDeleteDialog("広報 鈴木");
    fireEvent.click(within(dialog).getByRole("button", { name: "キャンセル" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(apiClient.deleteUser).not.toHaveBeenCalled();
    screen.getByText("広報 鈴木");
  });

  test("API が削除を拒否すると、そのメッセージが表示され、一覧に残ること", async () => {
    vi.mocked(apiClient.deleteUser).mockResolvedValue(
      deleteErrResult("自分自身は削除できません")
    );
    renderUserList();

    const dialog = await openDeleteDialog("研修事務局 田中");
    fireEvent.click(within(dialog).getByRole("button", { name: "削除する" }));

    await screen.findByText("自分自身は削除できません");
    screen.getByText("研修事務局 田中");
  });

  test("一覧の取得に失敗すると、API のメッセージが表示されること", async () => {
    vi.mocked(apiClient.getUsers).mockResolvedValue({
      isOk: () => false,
      error: new ApiError(ApiErrorType.FORBIDDEN, "管理者権限が必要です", 403),
    } as GetUsersResult);
    renderUserList();

    await screen.findByText("管理者権限が必要です");
  });
});
