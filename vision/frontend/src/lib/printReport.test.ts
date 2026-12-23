/**
 * printReport（生成されたレポートの印刷）のテスト（issue #253）
 *
 * 目的: レポートのダウンロードボタンから、指定したレポートだけをブラウザの印刷にかけられることを検証する。
 *       - 印刷中だけ body に印刷対象（data-print-target）を設定し、印刷後に外すこと
 *       - イラスト要約の iframe は、印刷中だけ高さを中身に合わせ、印刷後に元へ戻すこと
 *         （iframe の高さが固定のままだと、はみ出した部分が印刷されないため）
 *       - 中身の高さは、印刷用紙に収まる幅（640px）で測ること
 *         （画面の幅で測ると、用紙の幅で折り返しが増えたぶん末尾が切れるため）
 *       - 印刷中だけ、ページのタイトル（PDFの既定のファイル名になる）を「設問_レポート名」にすること
 *       - 印刷中だけ、イラスト要約の背景色も印刷させること
 *         （印刷画面で「背景のグラフィック」がオフだと、濃い背景に白い文字の見出しが読めなくなるため）
 *       - 印刷しないカードの iframe は調べないこと
 *         （iframe 内のリンクで別のサイトへ移ると文書を読めなくなり、ほかのレポートまで印刷できなくなるため）
 * 前提: jsdom には印刷も描画もないため、window.print をモックし、iframe の中身の高さは値を差し込む。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { printReport } from "./printReport";

/** 印刷するレポートの設問（PDFのファイル名に使う） */
const SUBJECT = "会議の時間";

describe("printReport", () => {
  let printSpy: ReturnType<typeof vi.fn>;
  let section: HTMLDivElement;

  beforeEach(() => {
    printSpy = vi.fn();
    vi.stubGlobal("print", printSpy);
    section = document.createElement("div");
    section.dataset.printSection = "illustration";
    document.body.appendChild(section);
  });

  afterEach(() => {
    document.title = "";
    section.remove();
    delete document.body.dataset.printTarget;
    vi.unstubAllGlobals();
  });

  /**
   * イラスト要約の欄に iframe を置く
   *
   * @param contentHeightAt iframe の幅（style.width）を受け取り、その幅で表示したときの中身の高さを返す。
   *                        jsdom には描画がないため、幅によって折り返しが変わる様子をこの関数で表す
   */
  function appendIframe(
    contentHeightAt: (width: string) => number
  ): HTMLIFrameElement {
    const iframe = document.createElement("iframe");
    iframe.style.width = "100%";
    iframe.style.height = "100%";
    section.appendChild(iframe);
    const contentDocument = iframe.contentDocument;
    if (!contentDocument) throw new Error("iframe の文書を取得できません");
    Object.defineProperty(contentDocument.documentElement, "scrollHeight", {
      get: () => contentHeightAt(iframe.style.width),
      configurable: true,
    });
    return iframe;
  }

  it("印刷中だけ、印刷対象のレポートを body に設定すること", () => {
    let targetWhilePrinting: string | undefined;
    printSpy.mockImplementation(() => {
      targetWhilePrinting = document.body.dataset.printTarget;
    });

    printReport("debate", SUBJECT);

    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(targetWhilePrinting).toBe("debate");
    // 印刷ダイアログを閉じるまでは設定を残す（印刷を待たずに戻るブラウザがあるため）
    expect(document.body.dataset.printTarget).toBe("debate");

    window.dispatchEvent(new Event("afterprint"));
    expect(document.body.dataset.printTarget).toBeUndefined();
  });

  it("印刷中だけ、ページのタイトルを「設問_レポート名」にすること", () => {
    // 前提: ページのタイトルはサイト名になっている
    document.title = "みんなの政策フォーラム";
    const titlesWhilePrinting: string[] = [];
    printSpy.mockImplementation(() => {
      titlesWhilePrinting.push(document.title);
    });

    printReport("debate", SUBJECT);
    window.dispatchEvent(new Event("afterprint"));
    expect(document.title).toBe("みんなの政策フォーラム");

    printReport("opinion", SUBJECT);
    window.dispatchEvent(new Event("afterprint"));
    printReport("illustration", SUBJECT);
    window.dispatchEvent(new Event("afterprint"));
    printReport("all", SUBJECT);
    window.dispatchEvent(new Event("afterprint"));

    expect(titlesWhilePrinting).toEqual([
      "会議の時間_論点まとめ",
      "会議の時間_意見まとめ",
      "会議の時間_イラスト要約",
      "会議の時間_生成されたレポート",
    ]);
    expect(document.title).toBe("みんなの政策フォーラム");
  });

  it("印刷中だけ、イラスト要約の iframe の高さを中身に合わせること", () => {
    // 前提: 画面の幅では 3000px、用紙に収まる 640px の幅では折り返しが増えて 4000px になる
    const iframe = appendIframe((width) => (width === "640px" ? 4000 : 3000));
    let sizeWhilePrinting = { width: "", height: "" };
    printSpy.mockImplementation(() => {
      sizeWhilePrinting = {
        width: iframe.style.width,
        height: iframe.style.height,
      };
    });

    printReport("illustration", SUBJECT);

    expect(sizeWhilePrinting).toEqual({ width: "640px", height: "4000px" });

    window.dispatchEvent(new Event("afterprint"));
    expect(iframe.style.width).toBe("100%");
    expect(iframe.style.height).toBe("100%");
  });

  it("印刷中だけ、イラスト要約の背景色も印刷させること", () => {
    const iframe = appendIframe(() => 3000);
    const contentDocument = iframe.contentDocument;
    if (!contentDocument) throw new Error("iframe の文書を取得できません");
    const printColorAdjustOf = (element: Element) =>
      getComputedStyle(element).getPropertyValue("print-color-adjust");
    const target = contentDocument.createElement("h1");
    target.textContent = "本音の対話を自然に生み出すには？";
    contentDocument.body.appendChild(target);
    let adjustWhilePrinting = "";
    printSpy.mockImplementation(() => {
      adjustWhilePrinting = printColorAdjustOf(target);
    });

    printReport("illustration", SUBJECT);

    expect(adjustWhilePrinting).toBe("exact");
    window.dispatchEvent(new Event("afterprint"));
    expect(printColorAdjustOf(target)).not.toBe("exact");
  });

  it("イラスト要約の html に背景がなければ、印刷中だけ html を白にして body の背景を印刷させること", () => {
    // 前提: 生成されたイラスト要約は、背景のグラデーションを body に指定している
    // （html に背景がないと、body の背景はページ全体の背景として扱われ、要素の背景として印刷されない）
    const iframe = appendIframe(() => 3000);
    const contentDocument = iframe.contentDocument;
    if (!contentDocument) throw new Error("iframe の文書を取得できません");
    contentDocument.body.style.background = "rgb(10, 36, 99)";
    const htmlBackground = () =>
      getComputedStyle(contentDocument.documentElement).backgroundColor;
    const originalBackground = htmlBackground();
    let backgroundWhilePrinting = "";
    printSpy.mockImplementation(() => {
      backgroundWhilePrinting = htmlBackground();
    });

    printReport("illustration", SUBJECT);

    expect(backgroundWhilePrinting).toBe("rgb(255, 255, 255)");
    window.dispatchEvent(new Event("afterprint"));
    expect(htmlBackground()).toBe(originalBackground);
  });

  it("イラスト要約の html に背景があれば、その背景を変えないこと", () => {
    const iframe = appendIframe(() => 3000);
    const contentDocument = iframe.contentDocument;
    if (!contentDocument) throw new Error("iframe の文書を取得できません");
    contentDocument.documentElement.style.backgroundColor = "rgb(0, 168, 232)";
    let backgroundWhilePrinting = "";
    printSpy.mockImplementation(() => {
      backgroundWhilePrinting = getComputedStyle(
        contentDocument.documentElement
      ).backgroundColor;
    });

    printReport("illustration", SUBJECT);
    window.dispatchEvent(new Event("afterprint"));

    expect(backgroundWhilePrinting).toBe("rgb(0, 168, 232)");
  });

  it("イラスト要約の文書を読めなくても、ほかのレポートは印刷できること", () => {
    // 前提: イラスト要約の iframe が別のサイトへ移り、文書を読めなくなっている
    const iframe = document.createElement("iframe");
    section.appendChild(iframe);
    Object.defineProperty(iframe, "contentDocument", { value: null });
    const debateSection = document.createElement("div");
    debateSection.dataset.printSection = "debate";
    document.body.appendChild(debateSection);

    printReport("debate", SUBJECT);
    window.dispatchEvent(new Event("afterprint"));
    debateSection.remove();

    expect(printSpy).toHaveBeenCalledTimes(1);
  });

  it("印刷するイラスト要約の文書を読めないときは、途中で切れた印刷を始めずにエラーにすること", () => {
    // 前提: イラスト要約の iframe が別のサイトへ移り、文書を読めなくなっている
    const iframe = document.createElement("iframe");
    section.appendChild(iframe);
    Object.defineProperty(iframe, "contentDocument", { value: null });

    expect(() => printReport("illustration", SUBJECT)).toThrow();
    expect(printSpy).not.toHaveBeenCalled();
  });

  it("印刷を2回続けても、印刷後の片付けが1回ずつ行われること", () => {
    printReport("opinion", SUBJECT);
    window.dispatchEvent(new Event("afterprint"));
    printReport("all", SUBJECT);

    expect(document.body.dataset.printTarget).toBe("all");
    window.dispatchEvent(new Event("afterprint"));
    expect(document.body.dataset.printTarget).toBeUndefined();
  });
});
