/**
 * SystemConfigEdit（システム設定のページ）のテスト
 *
 * 目的: LLM と埋め込みの接続先（OpenRouter・OpenAI 互換・Azure OpenAI）と段ごとのモデルを、
 *       管理画面から登録できることを検証する（Issue #552）。
 *       - 保存済みの設定（種類・URL・キーの末尾・モデル）を表示する
 *       - 保存では、入力した接続先・モデル・埋め込みの設定を送る。キーを入れなければキーは送らない
 *       - 「モデルの一覧を取得」で、入力した接続先のモデルを取り、モデルの候補にする
 *       - .env に残った LLM の設定の名前を知らせる
 *       - OpenRouter の利用状況は、admin で、接続先が OpenRouter のときだけ表示する（issue #256）
 * 前提: useAuth と apiClient はモックし、バックエンドには通信しない。
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { useAuth } from "../contexts/AuthContext";
import { apiClient } from "../services/api/apiClient";
import { ApiError, ApiErrorType } from "../services/api/apiError";
import type { SystemConfig } from "../services/api/types";
import SystemConfigEdit from "./SystemConfigEdit";

vi.mock("../contexts/AuthContext", () => ({
  useAuth: vi.fn(),
}));
vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    getSystemConfig: vi.fn(),
    updateSystemConfig: vi.fn(),
    deleteSystemConfig: vi.fn(),
    listProviderModels: vi.fn(),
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

/** OpenRouter のキーを登録し、段のモデルは既定のままの設定 */
const openRouterConfig: SystemConfig = {
  llm: {
    kind: "openrouter",
    baseUrl: null,
    hasApiKey: true,
    apiKeyUnreadable: false,
    apiKeyMasked: "...cdef",
  },
  models: { standard: null, pro: null, visual: null },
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
};

/** 社内の OpenAI 互換の窓口を登録した設定 */
const gatewayConfig: SystemConfig = {
  ...openRouterConfig,
  llm: {
    kind: "openai-compatible",
    baseUrl: "https://llm-gateway.example.com/v1",
    hasApiKey: true,
    apiKeyUnreadable: false,
    apiKeyMasked: "...6789",
  },
  models: {
    standard: "社内-標準モデル",
    pro: "社内-上位モデル",
    visual: "社内-図表モデル",
  },
  embedding: { ...openRouterConfig.embedding, model: "社内-埋め込みモデル" },
};

/** カードの見出し（region の名前） */
const usageRegion = { name: "OpenRouter API の利用状況" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(openRouterConfig));
  vi.mocked(apiClient.updateSystemConfig).mockImplementation(async () =>
    ok(gatewayConfig)
  );
  // 画面を開くと自動で一覧を取るので、応答を用意しておく
  vi.mocked(apiClient.listProviderModels).mockResolvedValue(ok({ models: [] }));
  // 前提: 月 $20 の上限のうち、今月は $7.5 を使った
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

describe("保存済みの設定の表示", () => {
  test("モデルの欄を「用途ごとのモデル」と呼び、「段」という言葉を画面に出さない", async () => {
    // 前提: OpenRouter の設定（空欄の欄は既定のモデルを使う）
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(
      ok(openRouterConfig)
    );

    const { unmount } = render(<SystemConfigEdit />);

    expect(
      await screen.findByRole("heading", { name: "用途ごとのモデル" })
    ).toBeInTheDocument();
    expect(
      // 説明は、テーマごとのモデルの注意と同じ段落にあるので、部分一致で探す
      screen.getByText(/空欄の用途は、処理ごとの既定のモデルを使います。/)
    ).toBeInTheDocument();
    // 検証: テーマで選んだモデルは、接続先に関わらず名前をそのまま送ること（接続先に無いと失敗すること）を伝える
    expect(
      screen.getByText(
        /テーマの AI パイプラインでモデルを選んでいる処理は、プロバイダーに関わらず、そのモデルの名前をそのまま送ります。プロバイダーで使えるモデルか確かめてください。/
      )
    ).toBeInTheDocument();
    // 検証: OpenAI 互換の例は、具体的な名前だけを挙げる
    expect(
      screen.getByRole("option", {
        name: "OpenAI 互換（OpenAI・LiteLLM・Ollama など）",
      })
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("段");
    unmount();

    // 前提: OpenAI 互換の窓口（3 つとも登録が要る）
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));
    render(<SystemConfigEdit />);

    expect(
      await screen.findByText(
        /OpenRouter 以外のプロバイダーでは、3 つとも登録してください。登録していない用途の処理は、エラーで止まります。/
      )
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("段");
    expect(
      screen.getByText(
        "OpenAI と同じ形式の API の URL を入れてください（例: https://api.openai.com/v1）。"
      )
    ).toBeInTheDocument();
  });

  test("OpenAI 互換の接続先の種類・URL・キーの末尾・段のモデルを表示する", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));

    render(<SystemConfigEdit />);

    expect(await screen.findByLabelText("LLM プロバイダー")).toHaveValue(
      "openai-compatible"
    );
    expect(screen.getByLabelText("LLM の接続先の URL")).toHaveValue(
      "https://llm-gateway.example.com/v1"
    );
    expect(screen.getByText("設定済み")).toBeInTheDocument();
    expect(screen.getByText("...6789")).toBeInTheDocument();
    expect(screen.getByLabelText("標準のモデル")).toHaveValue(
      "社内-標準モデル"
    );
    expect(screen.getByLabelText("上位のモデル")).toHaveValue(
      "社内-上位モデル"
    );
    expect(screen.getByLabelText("図表のモデル")).toHaveValue(
      "社内-図表モデル"
    );
    expect(screen.getByLabelText("埋め込みのモデル")).toHaveValue(
      "社内-埋め込みモデル"
    );
  });

  test("見出しと欄の名前は「LLM プロバイダー」「API キー」のように短く出す", async () => {
    loginAs("admin");

    render(<SystemConfigEdit />);

    expect(await screen.findByLabelText("LLM プロバイダー")).toBeVisible();
    expect(screen.getByRole("heading", { name: "LLM" })).toBeInTheDocument();
    // 検証: 「LLM の」は、埋め込みの欄と区別するために画面の読み上げにだけ出す
    for (const hidden of document.querySelectorAll(".sr-only")) hidden.remove();
    expect(
      screen.getByText("API キー", { normalizer: (text) => text.trim() })
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("LLM の接続先");
  });

  test("OpenRouter の API キーの取得先を、新しいタブで開くリンクで案内する", async () => {
    loginAs("admin");

    render(<SystemConfigEdit />);

    const link = await screen.findByRole("link", { name: /^OpenRouter/ });
    expect(link).toHaveAttribute("href", "https://openrouter.ai/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  test("OpenRouter なら URL の欄は出さない", async () => {
    loginAs("admin");

    render(<SystemConfigEdit />);

    expect(await screen.findByLabelText("LLM プロバイダー")).toHaveValue(
      "openrouter"
    );
    expect(
      screen.queryByLabelText("LLM の接続先の URL")
    ).not.toBeInTheDocument();
  });

  test(".env に LLM の設定が残っていれば、使われていないことと名前を知らせる", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(
      ok({
        ...openRouterConfig,
        unusedEnvNames: ["LLM_BASE_URL", "LLM_API_KEY"],
      })
    );

    render(<SystemConfigEdit />);

    const notice = await screen.findByRole("note", {
      name: "使われていない .env の設定",
    });
    expect(notice).toHaveTextContent("LLM_BASE_URL");
    expect(notice).toHaveTextContent("LLM_API_KEY");
  });
});

describe("設定の保存", () => {
  test("OpenAI 互換の窓口に切り替えて、URL・キー・段のモデルを保存する", async () => {
    loginAs("admin");
    const user = userEvent.setup();

    render(<SystemConfigEdit />);

    // 操作: 種類を OpenAI 互換にし、URL・キー・モデルを入れて保存する
    await user.selectOptions(
      await screen.findByLabelText("LLM プロバイダー"),
      "openai-compatible"
    );
    await user.type(
      screen.getByLabelText("LLM の接続先の URL"),
      "https://llm-gateway.example.com/v1"
    );
    await user.type(
      screen.getByLabelText("LLM の API キー"),
      "sk-company-gateway-key"
    );
    await user.type(screen.getByLabelText("標準のモデル"), "社内-標準モデル");
    await user.type(
      screen.getByLabelText("埋め込みのモデル"),
      "社内-埋め込みモデル"
    );
    await user.click(screen.getByRole("button", { name: "設定を保存" }));

    // 検証: バックエンドが受け取る本文（空の段は null で「登録しない」）
    expect(apiClient.updateSystemConfig).toHaveBeenCalledWith({
      llm: {
        kind: "openai-compatible",
        baseUrl: "https://llm-gateway.example.com/v1",
        apiKey: "sk-company-gateway-key",
      },
      models: { standard: "社内-標準モデル", pro: null, visual: null },
      embedding: { useLlmConnection: true, model: "社内-埋め込みモデル" },
    });
    // 検証: 保存した後は、キーの入力欄を閉じて「設定済み」にする
    expect(await screen.findByText("設定済み")).toBeInTheDocument();
    expect(screen.queryByLabelText("LLM の API キー")).not.toBeInTheDocument();
  });

  test("キーを入れずに保存したときは、キーを送らない（登録済みのキーのまま）", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    const standardModel = await screen.findByLabelText("標準のモデル");
    await user.clear(standardModel);
    await user.type(standardModel, "社内-新しい標準モデル");
    await user.click(screen.getByRole("button", { name: "設定を保存" }));

    const [payload] = vi.mocked(apiClient.updateSystemConfig).mock.calls[0];
    expect(payload.llm).toEqual({
      kind: "openai-compatible",
      baseUrl: "https://llm-gateway.example.com/v1",
    });
    expect(payload.models?.standard).toBe("社内-新しい標準モデル");
  });

  test("埋め込みを別の接続先にすると、その種類・URL・キーを送る", async () => {
    loginAs("admin");
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.click(
      await screen.findByLabelText("埋め込みも LLM と同じプロバイダーを使う")
    );
    await user.selectOptions(
      screen.getByLabelText("埋め込みのプロバイダー"),
      "openai-compatible"
    );
    await user.type(
      screen.getByLabelText("埋め込みの接続先の URL"),
      "https://api.openai.com/v1"
    );
    await user.type(
      screen.getByLabelText("埋め込みの API キー"),
      "sk-openai-key"
    );
    await user.type(
      screen.getByLabelText("埋め込みのモデル"),
      "text-embedding-3-small"
    );
    await user.click(screen.getByRole("button", { name: "設定を保存" }));

    const [payload] = vi.mocked(apiClient.updateSystemConfig).mock.calls[0];
    expect(payload.embedding).toEqual({
      useLlmConnection: false,
      kind: "openai-compatible",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-openai-key",
      model: "text-embedding-3-small",
    });
  });
});

describe("API キーの設定", () => {
  /** キーをまだ登録していない設定 */
  const noKeyConfig: SystemConfig = {
    ...openRouterConfig,
    llm: { ...openRouterConfig.llm, hasApiKey: false, apiKeyMasked: null },
  };

  test("登録済みなら「設定済み」と末尾を出し、空の入力欄は出さない", async () => {
    loginAs("admin");

    render(<SystemConfigEdit />);

    expect(await screen.findByText("設定済み")).toBeInTheDocument();
    expect(screen.getByText("...cdef")).toBeInTheDocument();
    expect(screen.queryByLabelText("LLM の API キー")).not.toBeInTheDocument();
  });

  test("未登録なら「未設定」と入力欄を出し、「設定済み」とは出さない", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(noKeyConfig));

    render(<SystemConfigEdit />);

    expect(await screen.findByLabelText("LLM の API キー")).toHaveValue("");
    expect(screen.getByText("未設定")).toBeInTheDocument();
    expect(screen.queryByText("設定済み")).not.toBeInTheDocument();
  });

  test("「再設定」で入力欄を開き、「キャンセル」で登録済みの表示に戻す", async () => {
    loginAs("admin");
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.click(
      await screen.findByRole("button", { name: "LLM の API キーを再設定" })
    );
    await user.type(screen.getByLabelText("LLM の API キー"), "sk-入力の途中");
    await user.click(screen.getByRole("button", { name: "キャンセル" }));

    expect(screen.getByText("設定済み")).toBeInTheDocument();
    expect(screen.queryByLabelText("LLM の API キー")).not.toBeInTheDocument();
    // 検証: やめたキーは、後の保存でも送らない
    await user.click(screen.getByRole("button", { name: "設定を保存" }));
    const [payload] = vi.mocked(apiClient.updateSystemConfig).mock.calls[0];
    expect(payload.llm).toEqual({ kind: "openrouter" });
  });

  test("入力欄の横のボタンで接続先とキーだけを保存し、ほかの欄の未保存の入力は残す", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(noKeyConfig));
    vi.mocked(apiClient.updateSystemConfig).mockResolvedValue(
      ok(openRouterConfig)
    );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.type(
      await screen.findByLabelText("標準のモデル"),
      "保存前の標準モデル"
    );
    await user.type(
      screen.getByLabelText("LLM の API キー"),
      "sk-or-v1-abcdef"
    );
    await user.click(
      screen.getByRole("button", { name: "LLM の API キーを保存" })
    );

    expect(apiClient.updateSystemConfig).toHaveBeenCalledTimes(1);
    expect(apiClient.updateSystemConfig).toHaveBeenCalledWith({
      llm: { kind: "openrouter", apiKey: "sk-or-v1-abcdef" },
    });
    expect(await screen.findByText("設定済み")).toBeInTheDocument();
    expect(screen.getByText("API キーを保存しました。")).toBeInTheDocument();
    expect(screen.getByLabelText("標準のモデル")).toHaveValue(
      "保存前の標準モデル"
    );
  });

  test("キーの欄で Enter を押しても保存する。空のままでは保存しない", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(noKeyConfig));
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    const keyField = await screen.findByLabelText("LLM の API キー");
    await user.type(keyField, "{Enter}");
    expect(apiClient.updateSystemConfig).not.toHaveBeenCalled();

    await user.type(keyField, "sk-or-v1-abcdef{Enter}");
    expect(apiClient.updateSystemConfig).toHaveBeenCalledWith({
      llm: { kind: "openrouter", apiKey: "sk-or-v1-abcdef" },
    });
  });

  test("保存に失敗したら、キーの欄のそばに理由を出し、入力を残す", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(noKeyConfig));
    vi.mocked(apiClient.updateSystemConfig).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーの障害です", 500))
    );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.type(
      await screen.findByLabelText("LLM の API キー"),
      "sk-or-v1-abcdef{Enter}"
    );

    expect(
      await screen.findByText("保存に失敗しました: サーバーの障害です")
    ).toBeInTheDocument();
    expect(screen.getByLabelText("LLM の API キー")).toHaveValue(
      "sk-or-v1-abcdef"
    );
  });

  test("接続先を変えたら、登録済みのキーは使えないので入力欄を出し、元に戻せば登録済みの表示に戻す", async () => {
    loginAs("admin");
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    const kind = await screen.findByLabelText("LLM プロバイダー");
    await user.selectOptions(kind, "openai-compatible");
    expect(screen.getByLabelText("LLM の API キー")).toBeInTheDocument();
    expect(screen.queryByText("設定済み")).not.toBeInTheDocument();

    await user.selectOptions(kind, "openrouter");
    expect(screen.getByText("設定済み")).toBeInTheDocument();
  });

  test("埋め込みの別の接続先のキーも、欄の横のボタンで保存する", async () => {
    loginAs("admin");
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.click(
      await screen.findByLabelText("埋め込みも LLM と同じプロバイダーを使う")
    );
    await user.type(
      screen.getByLabelText("埋め込みの接続先の URL"),
      "https://api.openai.com/v1"
    );
    await user.type(
      screen.getByLabelText("埋め込みの API キー"),
      "sk-openai-key"
    );
    await user.click(
      screen.getByRole("button", { name: "埋め込みの API キーを保存" })
    );

    expect(apiClient.updateSystemConfig).toHaveBeenCalledWith({
      embedding: {
        useLlmConnection: false,
        kind: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-openai-key",
      },
    });
  });
});

describe("保存中の入力", () => {
  test("保存の応答を待つ間は、入力欄と削除のボタンを使えない（保存の応答で入力を消さないため）", async () => {
    loginAs("admin");
    // 前提: 保存の応答はまだ届かない
    let resolveSave: () => void = () => {};
    vi.mocked(apiClient.updateSystemConfig).mockReturnValue(
      new Promise((resolve) => {
        resolveSave = () => resolve(ok(openRouterConfig));
      }) as ReturnType<typeof apiClient.updateSystemConfig>
    );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.click(await screen.findByRole("button", { name: "設定を保存" }));

    // 検証: 保存中は変えられない
    expect(screen.getByLabelText("標準のモデル")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "LLM の API キーを削除" })
    ).toBeDisabled();

    resolveSave();
    // 検証: 保存が終われば、また変えられる（対照）
    await vi.waitFor(() =>
      expect(screen.getByLabelText("標準のモデル")).toBeEnabled()
    );
  });
});

describe("保存・削除の後の表示（Issue #552）", () => {
  test("保存した後は、保存した接続先のモデルの一覧を取り直す", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));
    vi.mocked(apiClient.listProviderModels)
      .mockResolvedValueOnce(ok({ models: ["社内-標準モデル"] }))
      .mockResolvedValueOnce(
        ok({ models: ["社内-標準モデル", "社内-上位モデル"] })
      );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    expect(
      await screen.findByText("接続できました。モデルが 1 件あります。")
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "設定を保存" }));

    expect(await screen.findByText("保存しました。")).toBeInTheDocument();
    expect(
      await screen.findByText("接続できました。モデルが 2 件あります。")
    ).toBeInTheDocument();
  });

  test("LLM の API キーを削除したら、削除前に取ったモデルの一覧の結果を消す（入力は残す）", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));
    vi.mocked(apiClient.listProviderModels).mockResolvedValue(
      ok({ models: ["社内-標準モデル"] })
    );
    vi.mocked(apiClient.deleteSystemConfig).mockResolvedValue(
      ok({
        ...gatewayConfig,
        llm: { ...gatewayConfig.llm, hasApiKey: false, apiKeyMasked: null },
      })
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    const standardModel = await screen.findByLabelText("標準のモデル");
    await user.clear(standardModel);
    await user.type(standardModel, "社内-新しい標準モデル");
    await user.click(
      screen.getByRole("button", { name: "LLM のモデルの一覧を取得" })
    );
    expect(
      await screen.findByText("接続できました。モデルが 1 件あります。")
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "LLM の API キーを削除" })
    );

    // 検証: キーを消した後は、消す前のキーで確かめた結果と候補を出さない
    await vi.waitFor(() =>
      expect(screen.queryByText(/接続できました/)).not.toBeInTheDocument()
    );
    expect(document.querySelectorAll("#llm-model-options option")).toHaveLength(
      0
    );
    // 検証: 保存していない入力は残る
    expect(screen.getByLabelText("標準のモデル")).toHaveValue(
      "社内-新しい標準モデル"
    );
  });

  test("一覧の取得中にキーを削除したら、遅れて届いた一覧の応答を出さない", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));
    // 前提: 一覧の応答は、キーの削除が終わった後に届く
    let resolveList: (models: string[]) => void = () => {};
    vi.mocked(apiClient.listProviderModels).mockReturnValue(
      new Promise((resolve) => {
        resolveList = (models) => resolve(ok({ models }));
      }) as ReturnType<typeof apiClient.listProviderModels>
    );
    vi.mocked(apiClient.deleteSystemConfig).mockResolvedValue(
      ok({
        ...gatewayConfig,
        llm: { ...gatewayConfig.llm, hasApiKey: false, apiKeyMasked: null },
      })
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.click(
      await screen.findByRole("button", { name: "LLM のモデルの一覧を取得" })
    );
    await user.click(
      screen.getByRole("button", { name: "LLM の API キーを削除" })
    );
    await vi.waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "LLM の API キーを削除" })
      ).not.toBeInTheDocument()
    );
    resolveList(["社内-標準モデル"]);

    // 検証: 削除前に問い合わせた結果は出さない
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByText(/接続できました/)).not.toBeInTheDocument();
    expect(document.querySelectorAll("#llm-model-options option")).toHaveLength(
      0
    );
  });

  test("LLM の API キーを削除しても、保存していないほかの欄の入力は残す", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));
    vi.mocked(apiClient.deleteSystemConfig).mockResolvedValue(
      ok({
        ...gatewayConfig,
        llm: { ...gatewayConfig.llm, hasApiKey: false, apiKeyMasked: null },
      })
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    const standardModel = await screen.findByLabelText("標準のモデル");
    await user.clear(standardModel);
    await user.type(standardModel, "社内-新しい標準モデル");
    await user.click(
      screen.getByRole("button", { name: "LLM の API キーを削除" })
    );

    // 検証: キーは消え、モデルの欄の入力は残る
    await vi.waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "LLM の API キーを削除" })
      ).not.toBeInTheDocument()
    );
    expect(screen.getByLabelText("標準のモデル")).toHaveValue(
      "社内-新しい標準モデル"
    );
  });

  test("保存済みのキーを復号できなければ、そのことと入れ直す案内を出す", async () => {
    loginAs("admin");
    // 前提: SYSTEM_CONFIG_ENCRYPTION_KEY が変わり、保存済みのキーを読めない
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(
      ok({
        ...gatewayConfig,
        llm: {
          ...gatewayConfig.llm,
          hasApiKey: true,
          apiKeyUnreadable: true,
          apiKeyMasked: null,
        },
      })
    );

    render(<SystemConfigEdit />);

    expect(
      await screen.findByText(
        /保存済みの API キーを復号できません。SYSTEM_CONFIG_ENCRYPTION_KEY が変わった可能性があります。キーを入れ直してください。/
      )
    ).toBeInTheDocument();
  });
});

describe("http: の接続先の注意（Issue #552）", () => {
  test("URL が http: なら、暗号化されないことを知らせ、https: なら知らせない", async () => {
    loginAs("admin");
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.selectOptions(
      await screen.findByLabelText("LLM プロバイダー"),
      "openai-compatible"
    );
    const url = screen.getByLabelText("LLM の接続先の URL");
    await user.type(url, "http://ollama.internal:11434/v1");

    expect(
      screen.getByText(
        /http: の接続先には、API キーと意見の文が暗号化されずに送られます/
      )
    ).toBeInTheDocument();
    // 検証: どこの接続先なら使ってよいかを、分かる言葉で示す
    expect(
      screen.getByText(
        /同じコンピューター上か、外部とつながらないネットワークの中の接続先/
      )
    ).toBeInTheDocument();

    await user.clear(url);
    await user.type(url, "https://llm-gateway.example.com/v1");
    expect(
      screen.queryByText(
        /http: の接続先には、API キーと意見の文が暗号化されずに送られます/
      )
    ).not.toBeInTheDocument();
  });
});

describe("埋め込みの作り直しの案内（Issue #552）", () => {
  /** 埋め込みの作り直しの案内 */
  const rebuildNotice = /埋め込みのプロバイダーかモデルが変わりました/;

  test("保存して埋め込みの接続先かモデルが変わったら、作り直しを案内する", async () => {
    loginAs("admin");
    // 前提: 保存すると、埋め込みが OpenAI の API の別の接続先になる
    vi.mocked(apiClient.updateSystemConfig).mockResolvedValue(
      ok({
        ...openRouterConfig,
        embedding: {
          useLlmConnection: false,
          kind: "openai-compatible",
          baseUrl: "https://api.openai.com/v1",
          hasApiKey: true,
          apiKeyUnreadable: false,
          apiKeyMasked: "...9999",
          model: "text-embedding-3-small",
        },
      })
    );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.click(await screen.findByRole("button", { name: "設定を保存" }));

    expect(await screen.findByText(rebuildNotice)).toBeInTheDocument();
    // 検証: 作り直す場所を、テーマの画面の実際の名前（埋め込み生成）で案内する
    expect(screen.getByText(rebuildNotice)).toHaveTextContent(
      "テーマの「埋め込み生成」で作り直してください"
    );
  });

  test("対照: 埋め込みの接続先もモデルも変わらなければ、案内しない", async () => {
    loginAs("admin");
    vi.mocked(apiClient.updateSystemConfig).mockResolvedValue(
      ok({
        ...openRouterConfig,
        models: {
          ...openRouterConfig.models,
          standard: "google/gemini-3.8-flash",
        },
      })
    );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.click(await screen.findByRole("button", { name: "設定を保存" }));

    expect(await screen.findByText("保存しました。")).toBeInTheDocument();
    expect(screen.queryByText(rebuildNotice)).not.toBeInTheDocument();
  });
});

describe("モデルの一覧の自動取得", () => {
  test("キーが登録済みなら、ボタンを押さなくても画面を開いたときに取る", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));
    vi.mocked(apiClient.listProviderModels).mockResolvedValue(
      ok({ models: ["社内-標準モデル"] })
    );

    render(<SystemConfigEdit />);

    expect(
      await screen.findByText("接続できました。モデルが 1 件あります。")
    ).toBeInTheDocument();
    expect(apiClient.listProviderModels).toHaveBeenCalledTimes(1);
    expect(apiClient.listProviderModels).toHaveBeenCalledWith({
      target: "llm",
      kind: "openai-compatible",
      baseUrl: "https://llm-gateway.example.com/v1",
    });
  });

  test("埋め込みが別の接続先なら、その一覧も取る", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(
      ok({
        ...openRouterConfig,
        embedding: {
          useLlmConnection: false,
          kind: "openai-compatible",
          baseUrl: "https://api.openai.com/v1",
          hasApiKey: true,
          apiKeyUnreadable: false,
          apiKeyMasked: "...9999",
          model: "text-embedding-3-small",
        },
      })
    );

    render(<SystemConfigEdit />);

    await vi.waitFor(() =>
      expect(apiClient.listProviderModels).toHaveBeenCalledWith({
        target: "embedding",
        kind: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
      })
    );
  });

  test("キーが未登録なら取らず、キーを保存したら取る", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(
      ok({
        ...openRouterConfig,
        llm: { ...openRouterConfig.llm, hasApiKey: false, apiKeyMasked: null },
      })
    );
    vi.mocked(apiClient.updateSystemConfig).mockResolvedValue(
      ok(openRouterConfig)
    );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    const keyField = await screen.findByLabelText("LLM の API キー");
    expect(apiClient.listProviderModels).not.toHaveBeenCalled();

    await user.type(keyField, "sk-or-v1-abcdef{Enter}");

    await vi.waitFor(() =>
      expect(apiClient.listProviderModels).toHaveBeenCalledWith({
        target: "llm",
        kind: "openrouter",
      })
    );
  });
});

describe("モデルの候補", () => {
  /** datalist の候補の値 */
  const optionValues = (listId: string) =>
    [...document.querySelectorAll(`#${listId} option`)].map((option) =>
      option.getAttribute("value")
    );

  test("埋め込みの候補には埋め込みのモデルだけを、LLM の候補にはそれ以外を出す", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));
    vi.mocked(apiClient.listProviderModels).mockResolvedValue(
      ok({ models: ["bge-m3", "gpt-5", "text-embedding-3-small"] })
    );

    render(<SystemConfigEdit />);
    await screen.findByText("接続できました。モデルが 3 件あります。");

    expect(optionValues("embedding-model-options")).toEqual([
      "bge-m3",
      "text-embedding-3-small",
    ]);
    expect(optionValues("llm-model-options")).toEqual(["gpt-5"]);
    expect(screen.getByLabelText("埋め込みのモデル")).toHaveAttribute(
      "list",
      "embedding-model-options"
    );
  });

  test("名前から埋め込みのモデルを見分けられなければ、すべてを候補に出す（Azure のデプロイ名など）", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));
    vi.mocked(apiClient.listProviderModels).mockResolvedValue(
      ok({ models: ["社内-A", "社内-B"] })
    );

    render(<SystemConfigEdit />);
    await screen.findByText("接続できました。モデルが 2 件あります。");

    expect(optionValues("embedding-model-options")).toEqual([
      "社内-A",
      "社内-B",
    ]);
  });

  test("OpenRouter では使わない埋め込みのモデルの欄を出さず、選ぶ場所を案内する", async () => {
    loginAs("admin");

    render(<SystemConfigEdit />);

    expect(
      await screen.findByText(
        /埋め込みのモデルは、テーマごとに「埋め込み生成」の画面で選びます/
      )
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("埋め込みのモデル")).not.toBeInTheDocument();
  });
});

describe("モデルの一覧の取得", () => {
  test("一覧の取得中に URL を変えたら、前の接続先の結果を新しい接続先の下に出さない", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));
    // 前提: 一覧の応答は、URL を変えた後で届く
    let resolveList: (models: string[]) => void = () => {};
    vi.mocked(apiClient.listProviderModels).mockReturnValue(
      new Promise((resolve) => {
        resolveList = (models) => resolve(ok({ models }));
      }) as ReturnType<typeof apiClient.listProviderModels>
    );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.click(
      await screen.findByRole("button", { name: "LLM のモデルの一覧を取得" })
    );
    await user.type(screen.getByLabelText("LLM の接続先の URL"), "-other");
    resolveList(["社内-標準モデル"]);

    // 検証: 前の接続先の結果（接続できた・候補）は出さない
    await vi.waitFor(() =>
      expect(apiClient.listProviderModels).toHaveBeenCalledTimes(1)
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByText(/接続できました/)).not.toBeInTheDocument();
    expect(document.querySelectorAll("#llm-model-options option")).toHaveLength(
      0
    );
  });

  test("一覧を取った後で接続先を変えたら、結果と候補を消す", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));
    vi.mocked(apiClient.listProviderModels).mockResolvedValue(
      ok({ models: ["社内-標準モデル"] })
    );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.click(
      await screen.findByRole("button", { name: "LLM のモデルの一覧を取得" })
    );
    expect(
      await screen.findByText("接続できました。モデルが 1 件あります。")
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "LLM の API キーを再設定" })
    );
    await user.type(screen.getByLabelText("LLM の API キー"), "sk-別のキー");

    // 検証: 変えた後の接続先は確かめていないので、結果と候補を消す
    expect(screen.queryByText(/接続できました/)).not.toBeInTheDocument();
    expect(document.querySelectorAll("#llm-model-options option")).toHaveLength(
      0
    );
  });

  test("入力した接続先とキーで一覧を取り、件数を知らせて、モデルの候補にする", async () => {
    loginAs("admin");
    vi.mocked(apiClient.listProviderModels).mockResolvedValue(
      ok({ models: ["社内-上位モデル", "社内-標準モデル"] })
    );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await user.selectOptions(
      await screen.findByLabelText("LLM プロバイダー"),
      "openai-compatible"
    );
    await user.type(
      screen.getByLabelText("LLM の接続先の URL"),
      "https://llm-gateway.example.com/v1"
    );
    await user.type(
      screen.getByLabelText("LLM の API キー"),
      "sk-company-gateway-key"
    );
    await user.click(
      screen.getByRole("button", { name: "LLM のモデルの一覧を取得" })
    );

    expect(apiClient.listProviderModels).toHaveBeenCalledWith({
      target: "llm",
      kind: "openai-compatible",
      baseUrl: "https://llm-gateway.example.com/v1",
      apiKey: "sk-company-gateway-key",
    });
    expect(
      await screen.findByText("接続できました。モデルが 2 件あります。")
    ).toBeInTheDocument();
    // 検証: 段のモデルの欄の候補（datalist）に入る
    const options = within(
      document.getElementById("llm-model-options") as HTMLElement
    ).getAllByRole("option", { hidden: true });
    expect(options.map((option) => option.getAttribute("value"))).toEqual([
      "社内-上位モデル",
      "社内-標準モデル",
    ]);
  });
});

describe("OpenRouter API の利用状況", () => {
  test("admin で接続先が OpenRouter なら、利用状況を表示する", async () => {
    loginAs("admin");

    render(<SystemConfigEdit />);

    // 検証: カードは読み込み中から表示されるため、利用額が表示されるまで待つ
    const card = await screen.findByRole("region", usageRegion);
    await vi.waitFor(() => expect(card).toHaveTextContent("当月の利用額$7.50"));
  });

  test("接続先が OpenRouter でなければ、利用状況を表示せず、利用額の API も呼ばない", async () => {
    loginAs("admin");
    vi.mocked(apiClient.getSystemConfig).mockResolvedValue(ok(gatewayConfig));

    render(<SystemConfigEdit />);

    expect(
      await screen.findByLabelText("LLM プロバイダー")
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", usageRegion)).not.toBeInTheDocument();
    expect(apiClient.getUsage).not.toHaveBeenCalled();
  });

  test("editor には利用状況を表示せず、利用額の API も呼ばない", async () => {
    loginAs("editor");

    render(<SystemConfigEdit />);

    expect(
      await screen.findByRole("heading", { name: "システム設定" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", usageRegion)).not.toBeInTheDocument();
    expect(apiClient.getUsage).not.toHaveBeenCalled();
  });

  test("OpenRouter のキーを入れ直したら、新しいキーの利用状況を取り直す", async () => {
    loginAs("admin");
    vi.mocked(apiClient.updateSystemConfig).mockResolvedValue(
      ok({
        ...openRouterConfig,
        llm: { ...openRouterConfig.llm, apiKeyMasked: "...9876" },
      })
    );
    const user = userEvent.setup();

    render(<SystemConfigEdit />);
    await screen.findByRole("region", usageRegion);
    expect(apiClient.getUsage).toHaveBeenCalledTimes(1);

    await user.click(
      screen.getByRole("button", { name: "LLM の API キーを再設定" })
    );
    await user.type(
      screen.getByLabelText("LLM の API キー"),
      "sk-or-v1-new-key-9876"
    );
    await user.click(screen.getByRole("button", { name: "設定を保存" }));

    await vi.waitFor(() => expect(apiClient.getUsage).toHaveBeenCalledTimes(2));
  });
});
