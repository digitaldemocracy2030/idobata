/**
 * UserEdit ページのユニットテスト
 *
 * 目的: 管理者ユーザー編集フォームの初期表示・送信内容（パスワードは入力したときだけ送る）・
 *       結果表示を検証する。
 * 前提: 個別取得の API はないため、一覧（apiClient.getUsers）から URL の id のユーザーを探して初期値にする。
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../services/api/apiClient";
import { ApiError, ApiErrorType } from "../services/api/apiError";
import UserEdit from "./UserEdit";

vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    getUsers: vi.fn(),
    updateUser: vi.fn(),
  },
}));

type GetUsersResult = Awaited<ReturnType<typeof apiClient.getUsers>>;
type UpdateUserResult = Awaited<ReturnType<typeof apiClient.updateUser>>;

const usersResult = {
  isOk: () => true,
  value: {
    users: [
      {
        id: "admin-tanaka",
        name: "研修事務局 田中",
        email: "tanaka@example.com",
        role: "admin",
        lastLogin: null,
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

const updateOkResult = {
  isOk: () => true,
  value: {
    user: {
      id: "editor-suzuki",
      name: "広報部 鈴木一郎",
      email: "suzuki@example.com",
      role: "editor",
    },
  },
} as UpdateUserResult;

const updateErrResult = (message: string) =>
  ({
    isOk: () => false,
    error: new ApiError(ApiErrorType.VALIDATION_ERROR, message, 400),
  }) as UpdateUserResult;

/** 指定した id のユーザーの編集画面を開く */
const renderUserEdit = (id: string) =>
  render(
    <MemoryRouter initialEntries={[`/users/${id}/edit`]}>
      <Routes>
        <Route path="/users/:id/edit" element={<UserEdit />} />
      </Routes>
    </MemoryRouter>
  );

/**
 * 編集画面の上に、別のユーザーの編集画面へ移るボタンを置いて開く。
 * UserEdit を作り直さずに URL の id だけが変わる状況（ブラウザの戻る・進む等）を再現する。
 */
const renderUserEditWithSwitcher = (initialId: string, nextId: string) => {
  const Switcher = () => {
    const navigate = useNavigate();
    return (
      <button type="button" onClick={() => navigate(`/users/${nextId}/edit`)}>
        別のユーザーへ移る
      </button>
    );
  };
  return render(
    <MemoryRouter initialEntries={[`/users/${initialId}/edit`]}>
      <Switcher />
      <Routes>
        <Route path="/users/:id/edit" element={<UserEdit />} />
      </Routes>
    </MemoryRouter>
  );
};

/** 初期値が読み込まれるまで待つ */
const waitForLoaded = () => screen.findByDisplayValue("suzuki@example.com");

describe("UserEdit ページ", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.getUsers).mockResolvedValue(usersResult);
  });

  test("URL の id のユーザーの名前・メールアドレス・役割が初期値になり、パスワードは空であること", async () => {
    renderUserEdit("editor-suzuki");

    await waitForLoaded();
    expect(screen.getByLabelText<HTMLInputElement>(/名前/).value).toBe(
      "広報 鈴木"
    );
    expect(screen.getByLabelText<HTMLSelectElement>(/役割/).value).toBe(
      "editor"
    );
    expect(screen.getByLabelText<HTMLInputElement>(/パスワード/).value).toBe(
      ""
    );
  });

  test("パスワードを空のまま保存すると、パスワードを送らずに updateUser が呼ばれること", async () => {
    vi.mocked(apiClient.updateUser).mockResolvedValue(updateOkResult);
    renderUserEdit("editor-suzuki");

    await waitForLoaded();
    fireEvent.change(screen.getByLabelText(/名前/), {
      target: { value: "広報部 鈴木一郎" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(apiClient.updateUser).toHaveBeenCalledWith("editor-suzuki", {
        name: "広報部 鈴木一郎",
        email: "suzuki@example.com",
        role: "editor",
      });
    });
    await screen.findByText("広報部 鈴木一郎 さんの情報を更新しました");
  });

  test("パスワードを入力して保存すると、パスワードも送られ、保存後は欄が空に戻ること", async () => {
    vi.mocked(apiClient.updateUser).mockResolvedValue(updateOkResult);
    renderUserEdit("editor-suzuki");

    await waitForLoaded();
    fireEvent.change(screen.getByLabelText(/パスワード/), {
      target: { value: "新しいパスワード2026" },
    });
    fireEvent.change(screen.getByLabelText(/役割/), {
      target: { value: "admin" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(apiClient.updateUser).toHaveBeenCalledWith("editor-suzuki", {
        name: "広報 鈴木",
        email: "suzuki@example.com",
        role: "admin",
        password: "新しいパスワード2026",
      });
    });
    await screen.findByText("広報部 鈴木一郎 さんの情報を更新しました");
    expect(screen.getByLabelText<HTMLInputElement>(/パスワード/).value).toBe(
      ""
    );
  });

  test("API が更新を拒否すると、そのメッセージが表示されること", async () => {
    vi.mocked(apiClient.updateUser).mockResolvedValue(
      updateErrResult("自分自身の役割は変更できません")
    );
    renderUserEdit("editor-suzuki");

    await waitForLoaded();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await screen.findByText("自分自身の役割は変更できません");
  });

  test("名前が空のまま保存すると、エラーが表示され updateUser は呼ばれないこと", async () => {
    renderUserEdit("editor-suzuki");

    await waitForLoaded();
    fireEvent.change(screen.getByLabelText(/名前/), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await screen.findByText("名前を入力してください");
    expect(apiClient.updateUser).not.toHaveBeenCalled();
  });

  test("一覧に URL の id のユーザーがいなければ、見つからない旨を表示すること", async () => {
    renderUserEdit("deleted-user");

    await screen.findByText("ユーザーが見つかりません");
    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
  });

  test("別のユーザーの編集画面へ移ると、入力中のパスワードが消え、そのユーザーの値が表示されること", async () => {
    renderUserEditWithSwitcher("admin-tanaka", "editor-suzuki");

    await screen.findByDisplayValue("tanaka@example.com");
    // 田中さんの画面でパスワードを入力したまま、鈴木さんの画面へ移る
    fireEvent.change(screen.getByLabelText(/パスワード/), {
      target: { value: "田中さん用の新しいパスワード" },
    });
    fireEvent.click(screen.getByRole("button", { name: "別のユーザーへ移る" }));

    await waitForLoaded();
    expect(screen.getByLabelText<HTMLInputElement>(/名前/).value).toBe(
      "広報 鈴木"
    );
    expect(screen.getByLabelText<HTMLInputElement>(/パスワード/).value).toBe(
      ""
    );
  });

  test("前のユーザーの読み込みが後から終わっても、今のユーザーの値が上書きされないこと", async () => {
    // 前提: 田中さんの一覧取得は遅れて終わり、鈴木さんの一覧取得はすぐ終わる
    let resolveSlowLoad: (result: GetUsersResult) => void = () => {};
    vi.mocked(apiClient.getUsers)
      .mockReturnValueOnce(
        new Promise<GetUsersResult>((resolve) => {
          resolveSlowLoad = resolve;
        })
      )
      .mockResolvedValueOnce(usersResult);
    renderUserEditWithSwitcher("admin-tanaka", "editor-suzuki");

    fireEvent.click(screen.getByRole("button", { name: "別のユーザーへ移る" }));
    await waitForLoaded();

    // 田中さんの読み込みが今になって終わる
    resolveSlowLoad(usersResult);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByLabelText<HTMLInputElement>(/名前/).value).toBe(
      "広報 鈴木"
    );
    expect(
      screen.getByLabelText<HTMLInputElement>(/メールアドレス/).value
    ).toBe("suzuki@example.com");
  });

  test("一覧へ戻るリンクがあること", async () => {
    renderUserEdit("editor-suzuki");

    await waitForLoaded();
    expect(
      screen
        .getByRole("link", { name: "ユーザー一覧へ戻る" })
        .getAttribute("href")
    ).toBe("/users");
  });
});
