/**
 * ReportCard・IllustrationReportCard（生成されたレポートのカード）のテスト（issue #253）
 *
 * 目的: カードのダウンロードボタンで、そのカードのレポートだけを印刷にかけられることを検証する。
 *       - ボタンを押すと、カードに対応する印刷対象と設問（ファイル名に使う）で printReport を呼ぶこと
 *       - レポートが未生成（空の状態）のときは、ボタンを押せないこと
 *       - 論点まとめ・意見まとめは、Markdown でコピー・保存でき、コピーの結果を知らせること（issue #217）
 *       - 印刷用CSSがカードを見分けられるよう、印刷対象と空の状態を属性で示すこと
 *       - 見出しの下に、レポートを作った日時を日本時間で出すこと（issue #215）
 * 前提: printReport はモックする（jsdom には印刷がないため）。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  printReport: vi.fn(),
  copyText: vi.fn(),
  saveMarkdownFile: vi.fn(),
}));

vi.mock("../../lib/printReport", () => ({ printReport: mocks.printReport }));
vi.mock("../../lib/saveText", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/saveText")>()),
  copyText: mocks.copyText,
  saveMarkdownFile: mocks.saveMarkdownFile,
}));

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
    mocks.copyText.mockReset();
    mocks.saveMarkdownFile.mockReset();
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
          markdown={undefined}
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
          markdown={undefined}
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

  describe.each([
    ["論点まとめ", "debate", ReportCard],
    ["イラスト要約", "illustration", IllustrationReportCard],
  ] as const)("%s を作った日時", (title, printSection, Card) => {
    const renderCard = (createdAt?: string | null, isEmpty = false) => {
      act(() => {
        root.render(
          <Card
            title={title}
            downloadButtonText="PDFダウンロード"
            printSection={printSection}
            printSubject="会議の時間"
            markdown={undefined}
            createdAt={createdAt}
            isEmpty={isEmpty}
          >
            本文
          </Card>
        );
      });
      return container.querySelector("time");
    };

    it.each([
      ["2026-12-25T05:30:00.000Z", "2026年12月25日 14:30 に作成"],
      // 日本時間では翌日の午前0時台
      ["2026-12-31T15:05:00.000Z", "2027年1月1日 00:05 に作成"],
    ])("%s を日本時間で出すこと", (createdAt, expected) => {
      const time = renderCard(createdAt);

      expect(time?.textContent).toBe(expected);
      expect(time?.getAttribute("datetime")).toBe(createdAt);
    });

    it("作ったが中身が空のときも、日時を出すこと", () => {
      expect(renderCard("2026-12-25T05:30:00.000Z", true)).not.toBeNull();
    });

    it.each([undefined, null, "", "日時ではない文字列"])(
      "日時が %j なら、日時を出さずにカードを出すこと",
      (createdAt) => {
        expect(renderCard(createdAt)).toBeNull();
        expect(container.querySelector("h3")?.textContent).toBe(title);
      }
    );
  });

  describe("Markdown のコピーと保存", () => {
    const findButton = (label: string): HTMLButtonElement => {
      const button = Array.from(container.querySelectorAll("button")).find(
        (element) => element.textContent === label
      );
      if (!button) throw new Error(`「${label}」が描画されていません`);
      return button;
    };

    const renderCard = (markdown: string | undefined) => {
      act(() => {
        root.render(
          <ReportCard
            title="論点まとめ"
            downloadButtonText="PDFダウンロード"
            printSection="debate"
            printSubject="会議/時間"
            markdown={markdown}
            isEmpty={markdown === undefined}
          >
            本文
          </ReportCard>
        );
      });
    };

    it.each([
      [true, "コピーしました"],
      [false, "コピーできませんでした。「Markdownで保存」を使ってください"],
    ])("コピーの結果（%s）を知らせること", async (succeeded, message) => {
      mocks.copyText.mockResolvedValue(succeeded);
      renderCard("# 論点");

      await act(async () => {
        findButton("Markdownをコピー").click();
      });

      expect(mocks.copyText).toHaveBeenCalledWith("# 論点");
      expect(container.querySelector("output")?.textContent).toBe(message);
    });

    it("保存すると、設問とレポート名をファイル名にすること", () => {
      renderCard("# 論点");

      act(() => {
        findButton("Markdownで保存").click();
      });

      expect(mocks.saveMarkdownFile).toHaveBeenCalledWith(
        "会議_時間_論点まとめ",
        "# 論点"
      );
    });

    it("レポートが未生成のときは、どちらも押せないこと", () => {
      renderCard(undefined);

      expect(findButton("Markdownをコピー").disabled).toBe(true);
      expect(findButton("Markdownで保存").disabled).toBe(true);
    });
  });
});
