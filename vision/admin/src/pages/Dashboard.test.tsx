/**
 * Dashboard のユニットテスト
 *
 * 目的: admin がダッシュボードを開いたとき、OpenRouter の APIキーの当月の利用額・上限・残り・
 *       次のリセット日時（日本時間）を表示することを検証する（issue #256）。
 *       利用額の API は admin 専用のため、editor には表示しないことも検証する。
 *       OpenRouter 以外の接続先で LLM の設定が足りないとき、案内を出すことも検証する（Issue #578）。
 * 前提: useAuth と apiClient はモックし、バックエンドには通信しない。
 */
import { render, screen } from "@testing-library/react";
import { err, ok } from "neverthrow";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { useAuth } from "../contexts/AuthContext";
import { apiClient } from "../services/api/apiClient";
import { ApiError, ApiErrorType } from "../services/api/apiError";
import type { SystemConfig } from "../services/api/types";
import Dashboard from "./Dashboard";

vi.mock("../contexts/AuthContext", () => ({
  useAuth: vi.fn(),
}));
vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    getUsage: vi.fn(),
    getSystemConfig: vi.fn(),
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

/** 案内にリンクがあるので、ルーターの中で描画する */
const renderDashboard = () =>
  render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>
  );

/** システム設定。既定は、OpenAI 互換の窓口にキーと 3 つのモデルを登録した状態 */
const systemConfig = (
  overrides: {
    llm?: Partial<SystemConfig["llm"]>;
    models?: Partial<SystemConfig["models"]>;
  } = {}
): SystemConfig => ({
  llm: {
    kind: "openai-compatible",
    baseUrl: "https://llm-gateway.example.com/v1",
    hasApiKey: true,
    apiKeyUnreadable: false,
    apiKeyMasked: "...6789",
    ...overrides.llm,
  },
  models: {
    standard: "社内-標準モデル",
    pro: "社内-上位モデル",
    visual: "社内-図表モデル",
    ...overrides.models,
  },
  embedding: {
    useLlmConnection: true,
    kind: null,
    baseUrl: null,
    hasApiKey: false,
    apiKeyUnreadable: false,
    apiKeyMasked: null,
    model: null,
  },
  envImportedAt: null,
  unusedEnvNames: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(systemConfig()));
});

describe("Dashboard の OpenRouter API の利用状況", () => {
  test("admin には、当月の利用額・上限・残りと、次のリセット日時を日本時間で表示する", async () => {
    // 前提: 月 $20 の上限のうち、今月は $7.5 を使った。上限は 2027年1月1日 00:00 UTC にリセットされる
    loginAs("admin");
    vi.mocked(apiClient.getUsage).mockResolvedValue(
      ok({
        limitUsd: 20,
        limitRemainingUsd: 12.5,
        limitReset: "monthly",
        usageMonthlyUsd: 7.5,
        nextResetAt: "2027-01-01T00:00:00.000Z",
      })
    );

    renderDashboard();

    // 検証: 金額はドルで小数2桁、リセット日時は日本時間（UTC+9）で表示する
    const card = await screen.findByRole("region", {
      name: "OpenRouter API の利用状況",
    });
    expect(card).toHaveTextContent("当月の利用額$7.50");
    expect(card).toHaveTextContent("上限$20.00（毎月リセット）");
    expect(card).toHaveTextContent("上限までの残り$12.50");
    expect(card).toHaveTextContent("次のリセット（予定）2027年1月1日 09:00");
    // 検証: リセットの規則の時刻の基準を、分かる言葉で示す
    expect(card).toHaveTextContent("日付は UTC（協定世界時）で数えます");
  });

  test("上限が設定されていなければ、上限は「設定なし」と表示し、残りとリセット日時は表示しない", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getUsage).mockResolvedValue(
      ok({
        limitUsd: null,
        limitRemainingUsd: null,
        limitReset: null,
        usageMonthlyUsd: 2.25,
        nextResetAt: null,
      })
    );

    renderDashboard();

    const card = await screen.findByRole("region", {
      name: "OpenRouter API の利用状況",
    });
    expect(card).toHaveTextContent("当月の利用額$2.25");
    expect(card).toHaveTextContent("上限設定なし");
    expect(card).not.toHaveTextContent("上限までの残り");
    expect(screen.queryByText("次のリセット（予定）")).not.toBeInTheDocument();
  });

  test("利用状況を取得できなかったときは、取得できなかったことを表示する", async () => {
    // 前提: OpenRouter が応答せず、バックエンドが 502 を返した
    loginAs("admin");
    vi.mocked(apiClient.getUsage).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.SERVER_ERROR,
          "OpenRouter から APIキーの利用額を取得できませんでした。",
          502
        )
      )
    );

    renderDashboard();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "OpenRouter から APIキーの利用額を取得できませんでした。"
    );
    // 検証: 金額を表示していないので、金額の注記は出さない
    expect(screen.queryByText(/米ドル/)).not.toBeInTheDocument();
  });

  test("APIキーが未設定のときは、エラーではなく登録を促す案内を表示する", async () => {
    // 前提: 導入直後で、システム設定に APIキーをまだ登録していない（バックエンドは 404 を返す）
    loginAs("admin");
    vi.mocked(apiClient.getUsage).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.NOT_FOUND,
          "OpenRouter の APIキーが設定されていません。システム設定で登録してください。",
          404
        )
      )
    );

    renderDashboard();

    // 検証: 案内は表示するが、エラー（role="alert"）としては扱わない
    expect(
      await screen.findByText(
        "OpenRouter の APIキーが設定されていません。システム設定で登録してください。"
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("LLM の接続先が OpenRouter でなければ、利用状況のカードを出さない（Issue #552）", async () => {
    // 前提: 社内の OpenAI 互換の窓口を使っている（バックエンドは 404 と LLM_PROVIDER_NOT_OPENROUTER を返す）
    loginAs("admin");
    vi.mocked(apiClient.getUsage).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.NOT_FOUND,
          "LLM の接続先が OpenRouter ではないため、OpenRouter の利用額はありません。",
          404,
          "LLM_PROVIDER_NOT_OPENROUTER"
        )
      )
    );

    renderDashboard();

    // 検証: 問い合わせの後、カードが消える
    await vi.waitFor(() => expect(apiClient.getUsage).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "OpenRouter API の利用状況" })
      ).not.toBeInTheDocument()
    );
  });

  test("editor には利用状況を表示せず、利用額の API も呼ばない", () => {
    loginAs("editor");

    renderDashboard();

    expect(
      screen.queryByRole("region", { name: "OpenRouter API の利用状況" })
    ).not.toBeInTheDocument();
    expect(apiClient.getUsage).not.toHaveBeenCalled();
  });
});

describe("Dashboard の LLM の設定の案内（Issue #578）", () => {
  const NOTICE = { name: "LLM の設定が足りません" };

  beforeEach(() => {
    vi.mocked(apiClient.getUsage).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.NOT_FOUND,
          "LLM の接続先が OpenRouter ではないため、OpenRouter の利用額はありません。",
          404,
          "LLM_PROVIDER_NOT_OPENROUTER"
        )
      )
    );
  });

  test("OpenAI 互換の接続先で API キーが無ければ、登録を促す案内とシステム設定へのリンクを出す", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(
      ok(systemConfig({ llm: { hasApiKey: false, apiKeyMasked: null } }))
    );

    renderDashboard();

    const notice = await screen.findByRole("region", NOTICE);
    expect(notice).toHaveTextContent("API キーが登録されていません。");
    // 検証: モデルはそろっているので、足りないとは言わない
    expect(notice).not.toHaveTextContent("モデルが登録されていません");
    expect(screen.getByRole("link", { name: "システム設定" })).toHaveAttribute(
      "href",
      "/systemConfig/edit"
    );
  });

  test("保存した API キーを読み取れなければ、入れ直しを促す", async () => {
    // 前提: SYSTEM_CONFIG_ENCRYPTION_KEY が変わり、保存済みのキーを復号できない
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(
      ok(systemConfig({ llm: { apiKeyUnreadable: true, apiKeyMasked: null } }))
    );

    renderDashboard();

    expect(await screen.findByRole("region", NOTICE)).toHaveTextContent(
      "保存した API キーを読み取れません。入れ直してください。"
    );
  });

  test("Azure OpenAI で用途ごとのモデルが足りなければ、足りない欄の名前を出す", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(
      ok(
        systemConfig({
          llm: { kind: "azure-openai" },
          models: { pro: null, visual: null },
        })
      )
    );

    renderDashboard();

    const notice = await screen.findByRole("region", NOTICE);
    expect(notice).toHaveTextContent(
      "上位のモデル・図表のモデルが登録されていません。"
    );
    expect(notice).not.toHaveTextContent("標準のモデル");
  });

  test.each([
    ["設定がそろっている", systemConfig()],
    [
      "OpenRouter でキーもモデルも無い（キーの案内は利用状況のカードが出す）",
      systemConfig({
        llm: { kind: "openrouter", baseUrl: null, hasApiKey: false },
        models: { standard: null, pro: null, visual: null },
      }),
    ],
  ])("%s ときは、案内を出さない", async (_name, config) => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(config));

    renderDashboard();

    await vi.waitFor(() =>
      expect(apiClient.getSystemConfig).toHaveBeenCalled()
    );
    // 応答を反映し終えてから確かめる
    await Promise.resolve();
    expect(screen.queryByRole("region", NOTICE)).not.toBeInTheDocument();
  });

  test("editor には案内を出さず、システム設定の API も呼ばない", () => {
    loginAs("editor");

    renderDashboard();

    expect(screen.queryByRole("region", NOTICE)).not.toBeInTheDocument();
    expect(apiClient.getSystemConfig).not.toHaveBeenCalled();
  });
});
