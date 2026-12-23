/**
 * Changelog ページのユニットテスト
 *
 * 目的: 更新履歴を日付ごとにまとめ、種別と説明文を表示することを検証する。
 * 注意: 実データは追記のたびに変わるため、更新履歴データはテスト用の固定値に差し替える。
 */
import { render, screen, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import Changelog from "./Changelog";

vi.mock("../changelog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../changelog")>();
  return {
    ...actual,
    changelogEntries: [
      {
        date: "2026-12-09",
        category: "feature",
        description:
          "ダッシュボードで AI の利用状況を確認できるようになりました。",
      },
      {
        date: "2026-12-09",
        category: "fix",
        description:
          "タグ入力で、日本語の変換確定でタグが追加されないようにしました。",
      },
      {
        date: "2026-11-19",
        category: "improvement",
        description: "課題・解決策の登録通知を短くしました。",
      },
    ],
  };
});

describe("Changelog", () => {
  test("見出し「更新履歴」を表示すること", () => {
    render(<Changelog />);
    expect(
      screen.getByRole("heading", { level: 1, name: "更新履歴" })
    ).toBeTruthy();
  });

  test("日付ごとに見出しを分け、新しい日付から順に表示すること", () => {
    render(<Changelog />);
    const dateHeadings = screen.getAllByRole("heading", { level: 2 });
    expect(dateHeadings.map((heading) => heading.textContent)).toEqual([
      "2026年12月9日",
      "2026年11月19日",
    ]);
  });

  test("各日付の下に、その日の更新の種別と説明文を表示すること", () => {
    render(<Changelog />);
    const decemberSection = screen.getByRole("region", {
      name: "2026年12月9日",
    });
    const items = within(decemberSection).getAllByRole("listitem");

    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("新機能");
    expect(items[0].textContent).toContain(
      "ダッシュボードで AI の利用状況を確認できるようになりました。"
    );
    expect(items[1].textContent).toContain("修正");
    expect(items[1].textContent).toContain(
      "タグ入力で、日本語の変換確定でタグが追加されないようにしました。"
    );
  });

  test("種別「改善」のラベルを表示すること", () => {
    render(<Changelog />);
    const novemberSection = screen.getByRole("region", {
      name: "2026年11月19日",
    });
    expect(within(novemberSection).getByText("改善")).toBeTruthy();
  });
});
