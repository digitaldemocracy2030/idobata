/**
 * マイページの表示名の保存のテスト
 *
 * 目的: 保存できたとき・できなかったとき・長すぎるときに、参加者に出る文言を確かめる。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { err, ok } from "neverthrow";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../contexts/AuthContext";
import { apiClient } from "../services/api/apiClient";
import { ApiError, ApiErrorType } from "../services/api/apiError";
import MyPage from "./MyPage";

vi.mock("../components/common/BreadcrumbView", () => ({ default: () => null }));

const update = vi.spyOn(apiClient, "updateUserDisplayName");

const saveAs = async (name: string) => {
  const input = await screen.findByLabelText(/お名前/);
  fireEvent.change(input, { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
};

describe("マイページの表示名の保存", () => {
  beforeEach(() => {
    update.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(apiClient, "getUserInfo").mockResolvedValue(
      ok({ displayName: "ヤマガラ12345", profileImagePath: null })
    );
    render(
      <MemoryRouter>
        <AuthProvider>
          <MyPage />
        </AuthProvider>
      </MemoryRouter>
    );
  });

  afterEach(cleanup);

  it("保存に失敗したら失敗と伝え、やり直して保存できたら、失敗の表示を消すこと", async () => {
    update.mockResolvedValueOnce(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "unavailable"))
    );
    await saveAs("山田");
    await screen.findByText(/保存に失敗しました/);
    expect(screen.queryByText("保存されました")).toBeNull();

    update.mockResolvedValueOnce(ok(undefined));
    await saveAs("山田");
    await screen.findByText("保存されました");
    expect(screen.queryByText(/失敗しました/)).toBeNull();
  });

  it("50字を超える表示名は、送らずに上限を伝えること", async () => {
    await saveAs("あ".repeat(51));

    await screen.findByText("表示名は50字以内で入力してください。");
    expect(update).not.toHaveBeenCalled();
  });
});
