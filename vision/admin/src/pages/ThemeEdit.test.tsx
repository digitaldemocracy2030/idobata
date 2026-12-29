/**
 * テーマ編集ページ（ThemeEdit）のタブ表示のテスト
 *
 * 目的: テーマ編集ページが、内容を「設定」「AIパイプライン」「重要論点」「意見」
 *       「その他の意見」「意見への反応」のタブに分けて表示することを検証する。
 *       - 最初は「設定」タブを表示し、他のタブの内容は表示しない
 *       - 参考資料はテーマの内容の一部として「設定」タブに表示する
 *       - タブを切り替えると、その内容を表示し、選んだタブを URL（?tab=）に残す
 *       - URL の ?tab= で、開いたときのタブを指定できる
 *       - タブを切り替えても、設定タブで入力中の内容は消えない
 *       - 分析ツールとチャットスレッド一覧へのリンクをヘッダーに置く
 * 前提: apiClient はモックする。AIパイプライン・重要論点・参考資料・意見・その他の意見・意見への反応のパネルは、
 *       それぞれのテストで検証するため、見出しだけを描く部品に置き換える。
 */
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ok } from "neverthrow";
import React from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../services/api/apiClient";
import type { Theme } from "../services/api/types";
import ThemeEdit from "./ThemeEdit";

vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    getThemeById: vi.fn(),
    getPipelineDefaults: vi.fn(),
    getPendingOpinionCount: vi.fn(),
  },
}));
vi.mock("../components/model/useProviderModels", () => ({
  useProviderModels: () => ({ providerKind: null, list: { kind: "idle" } }),
}));
vi.mock("../components/theme/ThemePipelinePanel", () => ({
  default: () => <p>AIパイプラインパネルの内容</p>,
}));
vi.mock("../components/theme/SharpQuestionsPanel", () => ({
  default: ({ opinionsVersion }: { opinionsVersion: number }) => (
    <p data-version={opinionsVersion}>重要論点パネルの内容</p>
  ),
}));
vi.mock("../components/theme/ThemeDocumentsPanel", () => ({
  default: () => <p>参考資料パネルの内容</p>,
}));
vi.mock("../components/theme/OpinionsPanel", () => ({
  default: ({ onVisibilityChanged }: { onVisibilityChanged: () => void }) => (
    <button type="button" onClick={onVisibilityChanged}>
      意見パネルの内容
    </button>
  ),
}));
vi.mock("../components/theme/OtherOpinionsPanel", () => ({
  default: ({ opinionsVersion }: { opinionsVersion: number }) => (
    <p data-version={opinionsVersion}>その他の意見パネルの内容</p>
  ),
}));
vi.mock("../components/theme/OpinionReactionsPanel", () => ({
  default: ({ opinionsVersion }: { opinionsVersion: number }) => (
    <p data-version={opinionsVersion}>意見への反応パネルの内容</p>
  ),
}));

const theme: Theme = {
  _id: "650000000000000000000001",
  title: "働き方の見直し",
  description: "これからの働き方について意見を集めます。",
  status: "draft",
};

/** 現在の URL のクエリ文字列を表示する（タブが URL に残ることを確かめるため） */
const LocationProbe = () => {
  const location = useLocation();
  return <output aria-label="現在のクエリ">{location.search}</output>;
};

/** 指定した URL でテーマ編集ページを表示する */
const renderPage = (initialPath = `/themes/${theme._id}`) =>
  render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route
          path="/themes/:themeId"
          element={
            <>
              <ThemeEdit />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.mocked(apiClient.getThemeById).mockResolvedValue(ok(theme));
  vi.mocked(apiClient.getPendingOpinionCount).mockResolvedValue(ok(0));
  vi.mocked(apiClient.getPipelineDefaults).mockResolvedValue(
    ok({ stages: [] })
  );
});

describe("テーマ編集ページのタブ", () => {
  test("最初は設定タブを表示し、他のタブの内容は表示しない", async () => {
    renderPage();

    // 検証: 設定タブが選ばれ、テーマのタイトルを編集できる
    expect(
      await screen.findByRole("tab", { name: "設定", selected: true })
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/タイトル/)).toHaveValue("働き方の見直し");
    // 検証: 参考資料も設定タブで見える
    expect(screen.getByText("参考資料パネルの内容")).toBeVisible();
    // 検証: 他のタブの内容は見えない
    expect(screen.getByText("AIパイプラインパネルの内容")).not.toBeVisible();
    expect(screen.getByText("重要論点パネルの内容")).not.toBeVisible();
    expect(screen.getByText("意見パネルの内容")).not.toBeVisible();
    expect(screen.getByText("その他の意見パネルの内容")).not.toBeVisible();
    expect(screen.getByText("意見への反応パネルの内容")).not.toBeVisible();
  });

  test("意見への反応タブを選ぶと、その内容を表示し、URL にタブを残す", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("tab", { name: "意見への反応" }));

    expect(screen.getByText("意見への反応パネルの内容")).toBeVisible();
    expect(screen.getByLabelText("現在のクエリ")).toHaveTextContent(
      "?tab=reactions"
    );
  });

  test("意見タブで公開の状態を変えると、ほかのパネルに読み直しを伝える（Issue #512）", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("tab", { name: "意見" }));
    expect(screen.getByLabelText("現在のクエリ")).toHaveTextContent(
      "?tab=all-opinions"
    );
    const otherPanels = [
      "重要論点パネルの内容",
      "その他の意見パネルの内容",
      "意見への反応パネルの内容",
    ].map((text) => screen.getByText(text));
    for (const panel of otherPanels) {
      expect(panel).toHaveAttribute("data-version", "0");
    }

    await user.click(screen.getByRole("button", { name: "意見パネルの内容" }));

    for (const panel of otherPanels) {
      expect(panel).toHaveAttribute("data-version", "1");
    }
  });

  test("重要論点タブを選ぶと、その内容を表示し、URL にタブを残す", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("tab", { name: "重要論点" }));

    // 検証: 重要論点の内容が見え、設定の内容は隠れる
    expect(screen.getByText("重要論点パネルの内容")).toBeVisible();
    expect(screen.getByLabelText(/タイトル/)).not.toBeVisible();
    // 検証: 再読み込みしても同じタブを開けるよう、URL に残る
    expect(screen.getByLabelText("現在のクエリ")).toHaveTextContent(
      "?tab=questions"
    );
  });

  test("URL の ?tab=pipeline で開くと、AIパイプラインタブを表示する", async () => {
    renderPage(`/themes/${theme._id}?tab=pipeline`);

    expect(
      await screen.findByRole("tab", { name: "AIパイプライン", selected: true })
    ).toBeInTheDocument();
    expect(screen.getByText("AIパイプラインパネルの内容")).toBeVisible();
    expect(screen.getByLabelText(/タイトル/)).not.toBeVisible();
  });

  test("URL の tab が知らない値のときは、設定タブを表示する", async () => {
    renderPage(`/themes/${theme._id}?tab=unknown`);

    expect(
      await screen.findByRole("tab", { name: "設定", selected: true })
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/タイトル/)).toBeVisible();
  });

  test("タブを切り替えて戻っても、設定タブで入力中の内容は残る", async () => {
    const user = userEvent.setup();
    renderPage();

    // 前提: 保存せずにタイトルを書き換える
    const titleInput = await screen.findByLabelText(/タイトル/);
    await user.clear(titleInput);
    await user.type(titleInput, "働き方と休み方の見直し");

    await user.click(screen.getByRole("tab", { name: "その他の意見" }));
    await user.click(screen.getByRole("tab", { name: "設定" }));

    // 検証: 書き換えたタイトルが残っている
    expect(screen.getByLabelText(/タイトル/)).toHaveValue(
      "働き方と休み方の見直し"
    );
  });

  test("ヘッダーに、チャットスレッド一覧と分析ツールへのリンクを置く", async () => {
    renderPage();

    // 検証: 各リンクが、このテーマのページを指している
    expect(
      await screen.findByRole("link", { name: "チャットスレッド一覧" })
    ).toHaveAttribute("href", `/themes/${theme._id}/threads`);
    expect(screen.getByRole("link", { name: "埋め込み生成" })).toHaveAttribute(
      "href",
      `/themes/${theme._id}/embeddings`
    );
    expect(screen.getByRole("link", { name: "ベクトル検索" })).toHaveAttribute(
      "href",
      `/themes/${theme._id}/vector-search`
    );
    expect(
      screen.getByRole("link", { name: "クラスタリング" })
    ).toHaveAttribute("href", `/themes/${theme._id}/clustering`);
  });
});

describe("確認待ちの意見の知らせ（Issue #512）", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("確認待ちがあれば、どのタブでも件数を知らせ、意見のタブを開ける", async () => {
    vi.mocked(apiClient.getPendingOpinionCount).mockResolvedValue(ok(3));
    const user = userEvent.setup();
    renderPage();

    expect(
      await screen.findByText(/確認待ちの意見が 3 件あります/)
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "意見を確かめる" }));

    expect(screen.getByText("意見パネルの内容")).toBeVisible();
  });

  test("確認待ちが無ければ、何も出さない", async () => {
    renderPage();

    await screen.findByRole("tab", { name: "設定" });
    expect(screen.queryByText(/確認待ちの意見が/)).not.toBeInTheDocument();
  });

  test("開いたままでも、増えた件数に気づける", async () => {
    vi.useFakeTimers();
    renderPage();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByText(/確認待ちの意見が/)).not.toBeInTheDocument();

    vi.mocked(apiClient.getPendingOpinionCount).mockResolvedValue(ok(2));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(screen.getByText(/確認待ちの意見が 2 件あります/)).toBeVisible();
  });
});
