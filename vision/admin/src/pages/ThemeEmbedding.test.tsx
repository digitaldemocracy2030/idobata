/**
 * 埋め込み生成ページ（ThemeEmbedding）のテスト（Issue #568）
 *
 * 目的: 管理者が、使われる埋め込みのモデルを読み取り、効く場所でだけ変えられることを検証する。
 *       - OpenRouter では、モデルだけを保存でき、選択を消して既定に戻せる
 *       - OpenRouter 以外では、効かない選択欄を出さず、使われるモデルと変える場所を示す
 *       - 埋め込みを作っても、モデルの選択をテーマに保存しない
 *       - 画面に出ているモデルを送り、別のモデルで作られないようにする
 *       - 作り直しが必要なら知らせる
 *       - 選んだモデルを保存するまでは、前のモデルで作らないよう、生成ボタンを押せない
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../services/api/apiClient";
import { ApiError, ApiErrorType } from "../services/api/apiError";
import type { Theme, ThemeModelSettings } from "../services/api/types";
import ThemeEmbedding from "./ThemeEmbedding";

vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    getThemeById: vi.fn(),
    getThemeModelSettings: vi.fn(),
    updateTheme: vi.fn(),
    generateThemeEmbeddings: vi.fn(),
  },
}));

const theme: Theme = {
  _id: "650000000000000000000001",
  title: "駅前の広場をどう使うか",
  status: "draft",
};
const DEFAULT_MODEL = "openai/text-embedding-3-small";
const LARGE_MODEL = "openai/text-embedding-3-large";

const mockEmbedding = (embedding: ThemeModelSettings["embedding"]) => {
  vi.mocked(apiClient.getThemeModelSettings).mockResolvedValue(
    ok({ stages: [], embedding })
  );
};

/** OpenRouter で、テーマではモデルを選んでいない状態 */
const openRouterDefault: ThemeModelSettings["embedding"] = {
  model: DEFAULT_MODEL,
  source: "default",
  inherited: { model: DEFAULT_MODEL, source: "default" },
  selectableInTheme: true,
  searchableModels: [],
  needsRebuild: false,
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={[`/themes/${theme._id}/embeddings`]}>
      <Routes>
        <Route
          path="/themes/:themeId/embeddings"
          element={<ThemeEmbedding />}
        />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.getThemeById).mockResolvedValue(ok(theme));
  vi.mocked(apiClient.updateTheme).mockResolvedValue(ok(theme));
  vi.mocked(apiClient.generateThemeEmbeddings).mockResolvedValue(
    ok({ status: "success", processedCount: 2 })
  );
  mockEmbedding(openRouterDefault);
});

const generateButton = () =>
  screen.getByRole("button", { name: "埋め込み生成" });

describe("ThemeEmbedding", () => {
  test("OpenRouter では、モデルだけを保存でき、保存するまで生成ボタンを押せない", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(
      await screen.findByText(`使われるモデル: ${DEFAULT_MODEL}（既定）`)
    ).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText("Embeddingモデル"),
      LARGE_MODEL
    );
    expect(generateButton()).toBeDisabled();

    mockEmbedding({
      ...openRouterDefault,
      model: LARGE_MODEL,
      source: "theme",
    });
    await user.click(screen.getByRole("button", { name: "モデルを保存" }));

    expect(apiClient.updateTheme).toHaveBeenCalledWith(theme._id, {
      embeddingModel: LARGE_MODEL,
    });
    expect(apiClient.generateThemeEmbeddings).not.toHaveBeenCalled();
    expect(
      await screen.findByText(
        `使われるモデル: ${LARGE_MODEL}（このテーマの設定）`
      )
    ).toBeInTheDocument();
    expect(generateButton()).toBeEnabled();
  });

  test("テーマの選択を消して保存すると、null を送る", async () => {
    const user = userEvent.setup();
    mockEmbedding({
      ...openRouterDefault,
      model: LARGE_MODEL,
      source: "theme",
    });
    renderPage();

    await user.selectOptions(
      await screen.findByLabelText("Embeddingモデル"),
      ""
    );
    await user.click(screen.getByRole("button", { name: "モデルを保存" }));

    expect(apiClient.updateTheme).toHaveBeenCalledWith(theme._id, {
      embeddingModel: null,
    });
  });

  test("埋め込みを作っても、モデルの選択はテーマに保存しない", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(/^使われるモデル: /);

    await user.click(generateButton());

    expect(
      await screen.findByText("処理済みアイテム数: 2")
    ).toBeInTheDocument();
    expect(apiClient.updateTheme).not.toHaveBeenCalled();
    // 検証: 画面に出ているモデルを送る（別のモデルになるときは、サーバーが断る）
    expect(apiClient.generateThemeEmbeddings).toHaveBeenCalledWith(theme._id, {
      itemType: undefined,
      expectedModel: DEFAULT_MODEL,
    });
  });

  test("画面を開いた後にモデルが変わっていて断られたら、理由と新しいモデルを出す", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(`使われるモデル: ${DEFAULT_MODEL}（既定）`);
    vi.mocked(apiClient.generateThemeEmbeddings).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "使われるモデルが変わりました",
          409
        )
      )
    );
    mockEmbedding({
      ...openRouterDefault,
      model: LARGE_MODEL,
      source: "system",
    });

    await user.click(generateButton());

    expect(
      await screen.findByText(/使われるモデルが変わりました/)
    ).toBeInTheDocument();
    expect(
      await screen.findByText(`使われるモデル: ${LARGE_MODEL}（システム設定）`)
    ).toBeInTheDocument();
  });

  test("作り直しが必要なら知らせ、作り直したら消す", async () => {
    const user = userEvent.setup();
    mockEmbedding({ ...openRouterDefault, needsRebuild: true });
    renderPage();
    expect(
      await screen.findByText(/埋め込みの作り直しが必要です/)
    ).toBeInTheDocument();

    mockEmbedding(openRouterDefault);
    await user.click(generateButton());

    await screen.findByText("処理済みアイテム数: 2");
    expect(
      screen.queryByText(/埋め込みの作り直しが必要です/)
    ).not.toBeInTheDocument();
  });

  test("OpenRouter 以外では、選択欄を出さず、使われるモデルと変える場所を示す", async () => {
    mockEmbedding({
      model: "社内-埋め込みモデル",
      source: "system",
      inherited: { model: "社内-埋め込みモデル", source: "system" },
      selectableInTheme: false,
      searchableModels: [],
      needsRebuild: false,
    });
    renderPage();

    expect(
      await screen.findByText(
        "使われるモデル: 社内-埋め込みモデル（システム設定）"
      )
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Embeddingモデル")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "システム設定" })).toHaveAttribute(
      "href",
      "/systemConfig/edit"
    );
  });

  test("モデルが未登録なら、生成ボタンを押せない", async () => {
    mockEmbedding({
      model: null,
      source: "unset",
      inherited: { model: null, source: "unset" },
      selectableInTheme: false,
      searchableModels: [],
      needsRebuild: false,
    });
    renderPage();

    expect(
      await screen.findByText(/使われるモデル: 未登録/)
    ).toBeInTheDocument();
    expect(generateButton()).toBeDisabled();
  });

  test("保存に失敗したら、エラーを表示する", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    renderPage();
    await user.selectOptions(
      await screen.findByLabelText("Embeddingモデル"),
      LARGE_MODEL
    );
    await user.click(screen.getByRole("button", { name: "モデルを保存" }));

    expect(
      await screen.findByText(/モデルの保存に失敗しました/)
    ).toBeInTheDocument();
  });
});
