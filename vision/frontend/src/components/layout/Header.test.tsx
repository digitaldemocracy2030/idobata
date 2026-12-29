/**
 * Header のテスト
 *
 * 目的: スマホ用のメニューのボタンとシートに、読み上げソフトが読む名前が付いていることを検証する（issue #339）。
 * 前提: サイト設定（useSiteConfig）はモックする。ログインしていないので、ログアウトボタンは出ない。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Header from "./Header";

vi.mock("../../contexts/SiteConfigContext", () => ({
  DEFAULT_TITLE: "いどばたビジョン",
  useSiteConfig: () => ({ siteConfig: null, loading: false, error: null }),
}));

describe("Header のスマホ用メニュー", () => {
  let container: HTMLDivElement;
  let root: Root;

  const findOpenButton = () =>
    container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="dialog"]'
    );

  const openMenu = async () => {
    await act(async () => {
      findOpenButton()?.click();
    });
    // シートは container の外（body の直下）に描画される
    return document.querySelector('[role="dialog"]');
  };

  beforeEach(async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    await act(async () => {
      root = createRoot(container);
      root.render(
        <MemoryRouter>
          <Header />
        </MemoryRouter>
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
  });

  it("アイコンだけの開くボタンと閉じるボタンに名前が付いていること", async () => {
    expect(findOpenButton()?.getAttribute("aria-label")).toBe("メニューを開く");

    const dialog = await openMenu();

    expect(dialog?.querySelector("button")?.getAttribute("aria-label")).toBe(
      "メニューを閉じる"
    );
  });

  it("開いたシートの名前が「メニュー」の 1 つだけであること", async () => {
    const dialog = await openMenu();

    // 見出しが 2 つあると同じ id が重複するので、id の一致する要素をすべて数える
    const titleId = dialog?.getAttribute("aria-labelledby");
    const titles = document.querySelectorAll(`[id="${titleId}"]`);
    expect(Array.from(titles, (title) => title.textContent)).toEqual([
      "メニュー",
    ]);
  });
});
