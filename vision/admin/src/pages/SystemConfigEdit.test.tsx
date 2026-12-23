/**
 * SystemConfigEdit の OpenRouter API の利用状況のテスト
 *
 * 目的: システム設定のページにも、admin には OpenRouter API の利用状況を表示することを検証する（issue #256）。
 *       - 利用額の API は admin 専用のため、editor には表示しない
 *       - APIキーを再設定したら、新しいキーの利用状況を取り直す
 * 前提: useAuth と apiClient はモックし、バックエンドには通信しない。
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ok } from "neverthrow";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { useAuth } from "../contexts/AuthContext";
import { apiClient } from "../services/api/apiClient";
import SystemConfigEdit from "./SystemConfigEdit";

vi.mock("../contexts/AuthContext", () => ({
  useAuth: vi.fn(),
}));
vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    getSystemConfig: vi.fn(),
    updateSystemConfig: vi.fn(),
    deleteSystemConfig: vi.fn(),
    getUsage: vi.fn(),
  },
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

/** カードの見出し（region の名前） */
const usageRegion = { name: "OpenRouter API の利用状況" };

beforeEach(() => {
  vi.clearAllMocks();
  // 前提: APIキーは登録済み。月 $20 の上限のうち、今月は $7.5 を使った
  vi.mocked(apiClient.getSystemConfig).mockResolvedValue(
    ok({
      hasOpenrouterApiKey: true,
      openrouterApiKeyMasked: "sk-or-v1-abc...xyz",
    })
  );
  vi.mocked(apiClient.getUsage).mockResolvedValue(
    ok({
      limitUsd: 20,
      limitRemainingUsd: 12.5,
      limitReset: "monthly",
      usageMonthlyUsd: 7.5,
      nextResetAt: "2027-01-01T00:00:00.000Z",
    })
  );
});

describe("SystemConfigEdit の OpenRouter API の利用状況", () => {
  test("admin には、APIキーの設定と並べて利用状況を表示する", async () => {
    loginAs("admin");

    render(<SystemConfigEdit />);

    // 検証: カードは読み込み中から表示されるため、利用額が表示されるまで待つ
    const card = await screen.findByRole("region", usageRegion);
    await vi.waitFor(() => expect(card).toHaveTextContent("当月の利用額$7.50"));
  });

  test("editor には利用状況を表示せず、利用額の API も呼ばない", async () => {
    loginAs("editor");

    render(<SystemConfigEdit />);

    // 検証: 設定の読み込みが終わった後も、利用状況のカードは出ない
    expect(
      await screen.findByRole("heading", { name: "システム設定" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", usageRegion)).not.toBeInTheDocument();
    expect(apiClient.getUsage).not.toHaveBeenCalled();
  });

  test("APIキーを再設定したら、新しいキーの利用状況を取り直す", async () => {
    loginAs("admin");
    vi.mocked(apiClient.updateSystemConfig).mockResolvedValue(
      ok({
        hasOpenrouterApiKey: true,
        openrouterApiKeyMasked: "sk-or-v1-new...789",
      })
    );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await screen.findByRole("region", usageRegion);
    expect(apiClient.getUsage).toHaveBeenCalledTimes(1);

    // 操作: 新しい APIキーを入力して保存する
    await user.click(screen.getByRole("button", { name: "再設定" }));
    await user.type(
      screen.getByLabelText("新しいAPIキー"),
      "sk-or-v1-新しく発行したキー"
    );
    await user.click(screen.getByRole("button", { name: "保存" }));

    // 検証: 保存後に利用状況をもう一度取得する
    await vi.waitFor(() => expect(apiClient.getUsage).toHaveBeenCalledTimes(2));
  });
});
