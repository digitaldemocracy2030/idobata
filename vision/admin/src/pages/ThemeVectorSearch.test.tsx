/**
 * ベクトル検索ページ（ThemeVectorSearch）のテスト（Issue #568）
 *
 * 目的: 作成済みの埋め込みのうち、今の設定で使えるモデルだけを選べることを検証する。
 *       - 既定は、今使われるモデルにする（最初に作ったモデルにしない）
 *       - 使えるものが無ければ、作り直しが必要なことを知らせる
 *       - 検索結果のうち、非公開にした意見に印を付ける（Issue #512）
 * 前提: apiClient はモックする。
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../services/api/apiClient";
import { ApiError, ApiErrorType } from "../services/api/apiError";
import type { ThemeModelSettings } from "../services/api/types";
import ThemeVectorSearch from "./ThemeVectorSearch";

vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    getThemeById: vi.fn(),
    getThemeModelSettings: vi.fn(),
    searchTheme: vi.fn(),
  },
}));

const THEME_ID = "650000000000000000000001";
const OLD_MODEL = "openai/text-embedding-3-small";
const CURRENT_MODEL = "qwen/qwen3-embedding-8b";

const mockEmbedding = (embedding: Partial<ThemeModelSettings["embedding"]>) => {
  vi.mocked(apiClient.getThemeModelSettings).mockResolvedValue(
    ok({
      stages: [],
      embedding: {
        model: CURRENT_MODEL,
        source: "system",
        inherited: { model: CURRENT_MODEL, source: "system" },
        selectableInTheme: true,
        searchableModels: [OLD_MODEL, CURRENT_MODEL],
        needsRebuild: false,
        ...embedding,
      },
    })
  );
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={[`/themes/${THEME_ID}`]}>
      <Routes>
        <Route path="/themes/:themeId" element={<ThemeVectorSearch />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  // 前提: 前のモデルと今のモデルの両方で、埋め込みを作ってある
  vi.mocked(apiClient.getThemeById).mockResolvedValue(
    ok({
      _id: THEME_ID,
      title: "公園の使い方",
      status: "active",
      availableEmbeddingCollections: [OLD_MODEL, CURRENT_MODEL].map(
        (model) => ({
          model,
          collectionName: `${THEME_ID}_${model}`,
          generatedAt: "2026-12-01T00:00:00.000Z",
          itemCount: 5,
        })
      ),
    })
  );
  vi.mocked(apiClient.searchTheme).mockResolvedValue(ok([]));
});

describe("ThemeVectorSearch", () => {
  test("既定で、今使われるモデルを選ぶ", async () => {
    const user = userEvent.setup();
    mockEmbedding({});
    renderPage();

    expect(await screen.findByLabelText("使用するEmbeddingモデル")).toHaveValue(
      CURRENT_MODEL
    );

    await user.type(screen.getByLabelText(/検索テキスト/), "日陰が欲しい");
    await user.click(screen.getByRole("button", { name: "検索" }));
    expect(vi.mocked(apiClient.searchTheme).mock.calls[0][1].model).toBe(
      CURRENT_MODEL
    );
  });

  test("検索結果のうち、非公開にした意見に印を付ける", async () => {
    const user = userEvent.setup();
    mockEmbedding({});
    const result = {
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      similarity: 0.9,
    };
    vi.mocked(apiClient.searchTheme).mockResolvedValue(
      ok([
        { ...result, id: "p1", text: "木陰が少ない", visibility: "public" },
        { ...result, id: "p2", text: "隣の人の名前", visibility: "hidden" },
      ])
    );
    renderPage();
    await screen.findByLabelText("使用するEmbeddingモデル");

    await user.type(screen.getByLabelText(/検索テキスト/), "日陰");
    await user.click(screen.getByRole("button", { name: "検索" }));

    expect(await screen.findByText("隣の人の名前")).toHaveTextContent(
      "非公開隣の人の名前"
    );
    expect(screen.getByText("木陰が少ない")).not.toHaveTextContent("非公開");
  });

  test("今の設定で使えない埋め込みは、選択肢に出さない", async () => {
    mockEmbedding({
      selectableInTheme: false,
      searchableModels: [CURRENT_MODEL],
    });
    renderPage();

    await screen.findByLabelText("使用するEmbeddingモデル");
    expect(screen.queryByText(new RegExp(OLD_MODEL))).not.toBeInTheDocument();
  });

  test("使える埋め込みが無ければ、作り直しが必要なことと作る場所を知らせる", async () => {
    mockEmbedding({ searchableModels: [], needsRebuild: true });
    renderPage();

    expect(
      await screen.findByText(/埋め込みの作り直しが必要です/)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "埋め込み生成" })).toHaveAttribute(
      "href",
      `/themes/${THEME_ID}/embeddings`
    );
    expect(
      screen.queryByLabelText("使用するEmbeddingモデル")
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "検索" })).toBeDisabled();
  });

  test("今のモデルでまだ作っていなければ、使える前の埋め込みを選び、実行できる", async () => {
    mockEmbedding({ searchableModels: [OLD_MODEL], needsRebuild: true });
    renderPage();

    expect(await screen.findByLabelText("使用するEmbeddingモデル")).toHaveValue(
      OLD_MODEL
    );
    expect(screen.getByRole("button", { name: "検索" })).toBeEnabled();
  });

  test("埋め込みをまだ作っていなければ、作る場所を知らせ、実行できない", async () => {
    mockEmbedding({ searchableModels: [], needsRebuild: false });
    renderPage();

    expect(
      await screen.findByText(/埋め込みがまだありません/)
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "検索" })).toBeDisabled();
  });

  test("使われるモデルを取得できるまでと、取得できなかったときは、実行できない", async () => {
    vi.mocked(apiClient.getThemeModelSettings).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    renderPage();
    expect(screen.getByRole("button", { name: "検索" })).toBeDisabled();

    expect(
      await screen.findByText(/使われるモデルを取得できませんでした/)
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "検索" })).toBeDisabled();
  });

  test("テーマの記録を取った後に作られた埋め込みも、選択肢に出す", async () => {
    // 前提: テーマの記録は取れていないが、使えるモデルは分かっている
    vi.mocked(apiClient.getThemeById).mockResolvedValue(
      ok({ _id: THEME_ID, title: "公園の使い方", status: "active" })
    );
    mockEmbedding({});
    renderPage();

    expect(await screen.findByLabelText("使用するEmbeddingモデル")).toHaveValue(
      CURRENT_MODEL
    );
  });
});
