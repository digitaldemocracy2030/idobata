/**
 * ReportCard・IllustrationReportCard（生成されたレポートのカード）のテスト（issue #253）
 *
 * 目的: カードのダウンロードボタンで、そのカードのレポートだけを印刷にかけられることを検証する。
 *       - ボタンを押すと、カードに対応する印刷対象と設問（ファイル名に使う）で printReport を呼ぶこと
 *       - レポートが未生成（空の状態）のときは、ボタンを押せないこと
 *       - 印刷用CSSがカードを見分けられるよう、印刷対象と空の状態を属性で示すこと
 * 前提: printReport はモックする（jsdom には印刷がないため）。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ printReport: vi.fn() }));

vi.mock("../../lib/printReport", () => ({ printReport: mocks.printReport }));

import IllustrationReportCard from "./IllustrationReportCard";
import ReportCard from "./ReportCard";

describe("生成されたレポートのカード", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.printReport.mockReset();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  /** ダウンロードボタン（文言で探す）を返す */
  function findDownloadButton(): HTMLButtonElement {
    const button = Array.from(container.querySelectorAll("button")).find(
      (element) => element.textContent?.includes("PDFダウンロード")
    );
    if (!button) throw new Error("ダウンロードボタンが描画されていません");
    return button;
  }

  it("論点まとめのボタンを押すと、論点まとめだけを印刷にかけること", () => {
    act(() => {
      root.render(
        <ReportCard
          title="論点まとめ"
          downloadButtonText="PDFダウンロード"
          printSection="debate"
          printSubject="会議の時間"
        >
          会議の時間を短くしたい人と、議論を尽くしたい人がいる
        </ReportCard>
      );
    });

    act(() => {
      findDownloadButton().click();
    });

    expect(mocks.printReport).toHaveBeenCalledWith("debate", "会議の時間");
    const card = container.querySelector("[data-print-section]");
    expect(card?.getAttribute("data-print-section")).toBe("debate");
    expect(card?.hasAttribute("data-print-empty")).toBe(false);
  });

  it("レポートが未生成のときは、ボタンを押せないこと", () => {
    act(() => {
      root.render(
        <ReportCard
          title="意見まとめ"
          downloadButtonText="PDFダウンロード"
          printSection="opinion"
          printSubject="会議の時間"
          isEmpty
        >
          表示されない内容
        </ReportCard>
      );
    });

    const button = findDownloadButton();
    expect(button.disabled).toBe(true);
    act(() => {
      button.click();
    });
    expect(mocks.printReport).not.toHaveBeenCalled();
    const card = container.querySelector("[data-print-section]");
    expect(card?.hasAttribute("data-print-empty")).toBe(true);
  });

  it("イラスト要約のボタンを押すと、イラスト要約だけを印刷にかけること", () => {
    act(() => {
      root.render(
        <IllustrationReportCard
          title="イラスト要約"
          downloadButtonText="PDFダウンロード"
          printSection="illustration"
          printSubject="会議の時間"
        >
          イラスト要約の中身
        </IllustrationReportCard>
      );
    });

    act(() => {
      findDownloadButton().click();
    });

    expect(mocks.printReport).toHaveBeenCalledWith(
      "illustration",
      "会議の時間"
    );
  });

  it("イラスト要約が未生成のときは、ボタンを押せないこと", () => {
    act(() => {
      root.render(
        <IllustrationReportCard
          title="イラスト要約"
          downloadButtonText="PDFダウンロード"
          printSection="illustration"
          printSubject="会議の時間"
          isEmpty
        >
          表示されない内容
        </IllustrationReportCard>
      );
    });

    expect(findDownloadButton().disabled).toBe(true);
  });
});
