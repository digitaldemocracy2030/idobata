/**
 * UserCreate ページのユニットテスト
 *
 * 目的: 管理者ユーザー追加フォームの入力・送信・結果表示を検証する。
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../services/api/apiClient";
import { ApiError, ApiErrorType } from "../services/api/apiError";
import UserCreate from "./UserCreate";

// apiClient のモック
vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    createUser: vi.fn(),
  },
}));

type CreateUserResult = Awaited<ReturnType<typeof apiClient.createUser>>;

/** createUser の成功結果を作る */
const okResult = (role: string) =>
  ({
    isOk: () => true,
    value: {
      user: {
        id: "user-1",
        name: "山田花子",
        email: "hanako@example.com",
        role,
      },
    },
  }) as CreateUserResult;

/** createUser の失敗結果を作る */
const errResult = (message: string) =>
  ({
    isOk: () => false,
    error: new ApiError(ApiErrorType.VALIDATION_ERROR, message, 400),
  }) as CreateUserResult;

const renderUserCreate = () =>
  render(
    <MemoryRouter>
      <UserCreate />
    </MemoryRouter>
  );

/** 名前・メールアドレス・パスワードを入力する */
const fillRequiredFields = () => {
  fireEvent.change(screen.getByLabelText(/名前/), {
    target: { value: "山田花子" },
  });
  fireEvent.change(screen.getByLabelText(/メールアドレス/), {
    target: { value: "hanako@example.com" },
  });
  fireEvent.change(screen.getByLabelText(/パスワード/), {
    target: { value: "secret-password" },
  });
};

describe("UserCreate ページ", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("名前・メールアドレス・パスワード・役割の入力欄が表示され、役割の初期値は editor であること", () => {
    renderUserCreate();

    screen.getByLabelText(/名前/);
    screen.getByLabelText(/メールアドレス/);
    screen.getByLabelText(/パスワード/);
    expect(screen.getByLabelText<HTMLSelectElement>(/役割/).value).toBe(
      "editor"
    );
  });

  test("入力した内容と既定の役割 editor で createUser が呼ばれること", async () => {
    vi.mocked(apiClient.createUser).mockResolvedValue(okResult("editor"));
    renderUserCreate();

    fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "ユーザーを追加" }));

    await waitFor(() => {
      expect(apiClient.createUser).toHaveBeenCalledWith({
        name: "山田花子",
        email: "hanako@example.com",
        password: "secret-password",
        role: "editor",
      });
    });
  });

  test("役割に admin を選ぶと role: admin で createUser が呼ばれること", async () => {
    vi.mocked(apiClient.createUser).mockResolvedValue(okResult("admin"));
    renderUserCreate();

    fillRequiredFields();
    fireEvent.change(screen.getByLabelText(/役割/), {
      target: { value: "admin" },
    });
    fireEvent.click(screen.getByRole("button", { name: "ユーザーを追加" }));

    await waitFor(() => {
      expect(apiClient.createUser).toHaveBeenCalledWith(
        expect.objectContaining({ role: "admin" })
      );
    });
  });

  test("役割に利用者画面の閲覧用（viewer）を選ぶと role: viewer で createUser が呼ばれること", async () => {
    // 前提: 利用者画面をログイン必須にしたときに配る共有アカウントを作る
    vi.mocked(apiClient.createUser).mockResolvedValue(okResult("viewer"));
    renderUserCreate();

    fillRequiredFields();
    fireEvent.change(screen.getByLabelText(/役割/), {
      target: { value: "viewer" },
    });
    fireEvent.click(screen.getByRole("button", { name: "ユーザーを追加" }));

    await waitFor(() => {
      expect(apiClient.createUser).toHaveBeenCalledWith(
        expect.objectContaining({ role: "viewer" })
      );
    });
  });

  test("追加に成功すると成功メッセージが表示され、入力欄が空に戻ること", async () => {
    vi.mocked(apiClient.createUser).mockResolvedValue(okResult("editor"));
    renderUserCreate();

    fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "ユーザーを追加" }));

    await screen.findByText("山田花子 さんを追加しました");
    expect(screen.getByLabelText<HTMLInputElement>(/名前/).value).toBe("");
    expect(
      screen.getByLabelText<HTMLInputElement>(/メールアドレス/).value
    ).toBe("");
    expect(screen.getByLabelText<HTMLInputElement>(/パスワード/).value).toBe(
      ""
    );
  });

  test("送信中は入力欄が操作できず、完了すると操作できるように戻ること", async () => {
    // 前提: 送信中に次のユーザーを入力すると、送信成功時のリセットで消えてしまう。
    //       それを防ぐため、送信中は入力欄を操作できないようにする
    let resolveCreate: (result: CreateUserResult) => void = () => {};
    vi.mocked(apiClient.createUser).mockReturnValue(
      new Promise<CreateUserResult>((resolve) => {
        resolveCreate = resolve;
      })
    );
    renderUserCreate();

    fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "ユーザーを追加" }));

    // 送信中: すべての入力欄が無効になっている
    await waitFor(() => {
      expect(screen.getByLabelText(/名前/).matches(":disabled")).toBe(true);
    });
    expect(screen.getByLabelText(/メールアドレス/).matches(":disabled")).toBe(
      true
    );
    expect(screen.getByLabelText(/パスワード/).matches(":disabled")).toBe(true);
    expect(screen.getByLabelText(/役割/).matches(":disabled")).toBe(true);

    // 完了後: 入力欄が再び操作できる
    resolveCreate(okResult("editor"));
    await screen.findByText("山田花子 さんを追加しました");
    expect(screen.getByLabelText(/名前/).matches(":disabled")).toBe(false);
  });

  test("API がエラーを返すと、そのメッセージが表示されること", async () => {
    vi.mocked(apiClient.createUser).mockResolvedValue(
      errResult("このメールアドレスは既に使用されています")
    );
    renderUserCreate();

    fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "ユーザーを追加" }));

    await screen.findByText("このメールアドレスは既に使用されています");
  });

  test("名前が空のまま送信すると、エラーが表示され createUser は呼ばれないこと", async () => {
    renderUserCreate();

    fireEvent.click(screen.getByRole("button", { name: "ユーザーを追加" }));

    await screen.findByText("名前を入力してください");
    expect(apiClient.createUser).not.toHaveBeenCalled();
  });
});
