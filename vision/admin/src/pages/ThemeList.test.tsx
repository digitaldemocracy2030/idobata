/**
 * ThemeList ページのテスト（エクスポートの失敗表示）
 *
 * 目的: テーマのエクスポートが拒否された（403）場合に、拒否された理由を表示することを検証する。
 *       それ以外の失敗では、従来どおりの文言を表示することも確かめる。
 *       「新規テーマ作成」では、管理者がタイトルを入力して確定したときだけテーマを作り、
 *       その編集画面の設定タブを開くことも検証する（何もせず戻ったときに空のテーマを残さないため。issue #241）。
 * 前提: apiClient と window.alert はモックする。
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../services/api/apiClient";
import { ApiError, ApiErrorType } from "../services/api/apiError";
import type { Theme } from "../services/api/types";
import ThemeList from "./ThemeList";

vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    getAllThemes: vi.fn(),
    exportTheme: vi.fn(),
    createTheme: vi.fn(),
  },
}));

const trainingTheme: Theme = {
  _id: "650000000000000000000001",
  title: "新人研修 2026 春",
  status: "active",
};

/** テーマ一覧からエクスポートを実行する */
const exportFirstTheme = async () => {
  render(
    <MemoryRouter>
      <ThemeList />
    </MemoryRouter>
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "エクスポート" })
  );
  const dialog = await screen.findByRole("dialog");
  const confirmButtons = Array.from(dialog.querySelectorAll("button")).filter(
    (button) => button.textContent?.includes("エクスポート")
  );
  await userEvent.click(confirmButtons[confirmButtons.length - 1]);
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.getAllThemes).mockResolvedValue(ok([trainingTheme]));
  vi.spyOn(window, "alert").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ThemeList のエクスポートの失敗表示", () => {
  test("拒否された場合は、拒否された理由を表示すること", async () => {
    const reason = "管理者の権限がないため、この操作はできません。";
    vi.mocked(apiClient.exportTheme).mockResolvedValue(
      err(new ApiError(ApiErrorType.FORBIDDEN, reason, 403))
    );

    await exportFirstTheme();

    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining(reason));
  });

  test("サーバーエラーの場合は、従来どおりの文言を表示すること", async () => {
    vi.mocked(apiClient.exportTheme).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "Internal error", 500))
    );

    await exportFirstTheme();

    expect(window.alert).toHaveBeenCalledWith(
      "テーマのエクスポートに失敗しました。"
    );
  });
});

describe("ThemeList の新規テーマ作成（issue #241）", () => {
  /** 画面の遷移先を検証するため、現在の URL（パスとクエリ）を表示する */
  const CurrentLocation = () => {
    const location = useLocation();
    return (
      <div data-testid="current-location">
        {location.pathname}
        {location.search}
      </div>
    );
  };

  const renderList = () =>
    render(
      <MemoryRouter initialEntries={["/themes"]}>
        <ThemeList />
        <CurrentLocation />
      </MemoryRouter>
    );

  /** 「新規テーマ作成」を押して、タイトルを入力するダイアログを開く */
  const openCreateDialog = async () => {
    await userEvent.click(
      await screen.findByRole("button", { name: "新規テーマ作成" })
    );
    return screen.findByRole("dialog", { name: "新規テーマ作成" });
  };

  /**
   * 一覧に留まっている（テーマの画面へ移っていない）ことを確かめる
   * 遷移は非同期の処理のあとで起きうるため、保留中の処理（Promise とタイマー）を一巡させてから判定する。
   */
  const expectStayingOnList = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByTestId("current-location")).toHaveTextContent("/themes");
    expect(screen.getByTestId("current-location")).not.toHaveTextContent(
      "/themes/"
    );
  };

  test("ボタンを押しただけではテーマを作らず、タイトルを入力するダイアログを開く", async () => {
    renderList();

    const dialog = await openCreateDialog();

    expect(within(dialog).getByLabelText("タイトル")).toBeInTheDocument();
    expect(apiClient.createTheme).not.toHaveBeenCalled();
  });

  test("タイトルを入力して「作成」を押すと、そのタイトルでテーマを1つ作り、編集画面の設定タブを開く", async () => {
    vi.mocked(apiClient.createTheme).mockResolvedValue(
      ok({
        _id: "650000000000000000000007",
        title: "在宅勤務の制度の見直し",
        status: "draft",
      })
    );
    renderList();
    const dialog = await openCreateDialog();

    // 前後の空白は取り除いて送る
    await userEvent.type(
      within(dialog).getByLabelText("タイトル"),
      "  在宅勤務の制度の見直し  "
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "作成" }));

    // 現在地の表示は遷移前から "/themes" として存在するため、要素を探すだけでは遷移を待てない。
    // テーマの作成が終わって編集画面に移るまで待ってから判定する
    await waitFor(() =>
      expect(screen.getByTestId("current-location")).toHaveTextContent(
        "/themes/650000000000000000000007?tab=settings"
      )
    );
    // 編集画面に移った時点で、作成の API は呼び終わっている
    expect(apiClient.createTheme).toHaveBeenCalledTimes(1);
    expect(apiClient.createTheme).toHaveBeenCalledWith({
      title: "在宅勤務の制度の見直し",
    });
  });

  test("タイトル欄で Enter を押しても作成できる", async () => {
    vi.mocked(apiClient.createTheme).mockResolvedValue(
      ok({
        _id: "650000000000000000000008",
        title: "通勤手当の見直し",
        status: "draft",
      })
    );
    renderList();
    const dialog = await openCreateDialog();

    await userEvent.type(
      within(dialog).getByLabelText("タイトル"),
      "通勤手当の見直し{Enter}"
    );

    // 「作成」ボタンと同じく、編集画面の設定タブに移るまで待ってから判定する
    await waitFor(() =>
      expect(screen.getByTestId("current-location")).toHaveTextContent(
        "/themes/650000000000000000000008?tab=settings"
      )
    );
    expect(apiClient.createTheme).toHaveBeenCalledWith({
      title: "通勤手当の見直し",
    });
  });

  test("タイトルが空白だけのあいだは「作成」を押せない", async () => {
    renderList();
    const dialog = await openCreateDialog();
    const createButton = within(dialog).getByRole("button", { name: "作成" });

    expect(createButton).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("タイトル"), "   ");
    expect(createButton).toBeDisabled();
  });

  test("「キャンセル」で閉じると、テーマを作らずに一覧に留まる", async () => {
    renderList();
    const dialog = await openCreateDialog();
    await userEvent.type(
      within(dialog).getByLabelText("タイトル"),
      "在宅勤務の制度の見直し"
    );

    await userEvent.click(
      within(dialog).getByRole("button", { name: "キャンセル" })
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(apiClient.createTheme).not.toHaveBeenCalled();
    await expectStayingOnList();
  });

  test("テーマを作れなかったときは、理由をダイアログに表示し、入力を残して一覧に留まる", async () => {
    vi.mocked(apiClient.createTheme).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "同じタイトルのテーマがあります。別のタイトルを入力してください。",
          409
        )
      )
    );
    renderList();
    const dialog = await openCreateDialog();
    await userEvent.type(
      within(dialog).getByLabelText("タイトル"),
      "在宅勤務の制度の見直し"
    );

    await userEvent.click(within(dialog).getByRole("button", { name: "作成" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "同じタイトルのテーマがあります。別のタイトルを入力してください。"
    );
    // 管理者がタイトルを直して作り直せるよう、入力は残す
    expect(within(dialog).getByLabelText("タイトル")).toHaveValue(
      "在宅勤務の制度の見直し"
    );
    await expectStayingOnList();

    // タイトルを直し始めたら、前のタイトルについての理由は消す
    await userEvent.type(
      within(dialog).getByLabelText("タイトル"),
      "（第2期）"
    );
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("ThemeList の確認待ちの件数（Issue #512）", () => {
  test("確認待ちの意見があるテーマにだけ、件数と、意見のタブへのリンクを出すこと", async () => {
    vi.mocked(apiClient.getAllThemes).mockResolvedValue(
      ok([
        { ...trainingTheme, pendingOpinionCount: 4 },
        {
          _id: "650000000000000000000002",
          title: "町内会",
          status: "active",
          pendingOpinionCount: 0,
        },
      ])
    );
    render(
      <MemoryRouter>
        <ThemeList />
      </MemoryRouter>
    );

    const links = await screen.findAllByRole("link", { name: /確認待ち/ });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("確認待ち 4 件");
    expect(links[0]).toHaveAttribute(
      "href",
      `/themes/${trainingTheme._id}?tab=all-opinions`
    );
  });
});
