/**
 * 生成されたレポートの印刷（issue #253）
 *
 * 設問詳細ページの「生成されたレポート」にあるダウンロードボタンから、指定したレポートだけをブラウザの印刷にかける。
 * 利用者は印刷画面で「PDFとして保存」を選び、レポートをPDFとして保存する。
 *
 * 仕組み:
 * - 印刷中だけ body に data-print-target を設定する。印刷用CSS（src/index.css の @media print）が
 *   この値を見て、対象のレポートのカード（data-print-section）以外を隠し、折りたたんだ本文を全文表示する。
 * - イラスト要約は iframe で表示しており、iframe は高さを中身に合わせないと、はみ出した部分が印刷されない。
 *   そのため、印刷中だけ iframe の幅を用紙に収まる幅に固定し、その幅での中身の高さに合わせる。
 *   画面の幅で高さを測ると、用紙の幅で折り返しが増えたぶん中身が高くなり、末尾が切れるためである。
 * - 印刷中だけ、iframe の文書に print-color-adjust: exact を加え、背景色も印刷させる。親の文書の CSS は
 *   iframe の中に届かないため、印刷画面で「背景のグラフィック」がオフだと、濃い背景に白い文字の見出しが読めなくなる。
 *   あわせて、html に背景がなければ html を白にする。html に背景がないと、body の背景（生成されたイラスト要約は
 *   ここにグラデーションを置く）はページ全体の背景として扱われ、print-color-adjust を付けても印刷されないため。
 * - 高さを合わせるのは、印刷するカードの iframe だけにする。iframe 内のリンクで別のサイトへ移ると
 *   文書を読めなくなるため、印刷しないカードまで調べると、ほかのレポートまで印刷できなくなる。
 * - 印刷中だけ、ページのタイトルを「設問_レポート名」にする。ブラウザは「PDFとして保存」の既定のファイル名に
 *   ページのタイトルを使うため、サイト名のままだと、どの設問のどのレポートか分からないファイル名になる。
 * - 印刷画面を閉じたとき（afterprint）に、body の設定・ページのタイトル・iframe の幅と高さを元へ戻す。
 *   window.print() が印刷画面を閉じるまで戻らないとは限らないため、戻す処理は afterprint で行う。
 */

/** 印刷するレポート。"all" は生成されたレポートすべてを表す */
export type PrintTarget = "debate" | "opinion" | "illustration" | "all";

/** 1枚のカードが表すレポート（"all" を除く） */
export type PrintSection = Exclude<PrintTarget, "all">;

/** 印刷するレポートの名前。PDFの既定のファイル名に使う */
const PRINT_TARGET_LABELS: Record<PrintTarget, string> = {
  debate: "論点まとめ",
  opinion: "意見まとめ",
  illustration: "イラスト要約",
  all: "生成されたレポート",
};

/**
 * 印刷中のイラスト要約の iframe の幅（px）
 *
 * A4縦・レター縦の印刷幅（既定の余白で約718px）から、カードの内側の余白と枠（約40px）を引いた幅に収まる値。
 * これより広いと、印刷したときに iframe の右側が用紙からはみ出す。
 */
const PRINT_IFRAME_WIDTH_PX = 640;

/** 印刷中に iframe の文書へ加える CSS。背景色も印刷させる */
const PRINT_COLOR_ADJUST_CSS =
  "* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }";

/** 印刷中に、背景のない html へ加える CSS。body の背景を body 自身の背景として印刷させる */
const PRINT_HTML_BACKGROUND_CSS = "html { background-color: #fff; }";

/** 背景色が指定されていないときの計算値 */
const TRANSPARENT_COLOR = "rgba(0, 0, 0, 0)";

/**
 * 文書の html 要素に背景（色または画像）が指定されていないかを調べる
 *
 * @throws 文書のウィンドウを取得できない場合
 */
function hasNoHtmlBackground(contentDocument: Document): boolean {
  const view = contentDocument.defaultView;
  if (!view) {
    throw new Error("イラスト要約の iframe のウィンドウを取得できません");
  }
  const style = view.getComputedStyle(contentDocument.documentElement);
  const hasNoImage = !style.backgroundImage || style.backgroundImage === "none";
  return style.backgroundColor === TRANSPARENT_COLOR && hasNoImage;
}

/**
 * 指定したレポートだけを、ブラウザの印刷にかける
 *
 * @param target 印刷するレポート
 * @param subject レポートの設問（重要論点の見出しなど）。PDFの既定のファイル名「設問_レポート名」に使う
 * @throws イラスト要約の iframe の文書を読めない場合（中身の高さが分からず、印刷が途中で切れるため）
 */
export function printReport(target: PrintTarget, subject: string): void {
  const restoreIframeSizes = fitIframesToContent(target);
  const originalTitle = document.title;
  document.title = `${subject}_${PRINT_TARGET_LABELS[target]}`;
  document.body.dataset.printTarget = target;

  window.addEventListener(
    "afterprint",
    () => {
      delete document.body.dataset.printTarget;
      document.title = originalTitle;
      restoreIframeSizes();
    },
    { once: true }
  );

  window.print();
}

/**
 * 印刷するカードの中にある iframe を、用紙に収まる幅と、その幅での中身の高さに合わせ、背景色も印刷させる
 *
 * @param target 印刷するレポート。"all" のときは、未生成ではないカードすべてを対象にする
 * @returns 幅・高さと、iframe の文書に加えた CSS を元へ戻す関数
 * @throws 対象の iframe の文書を読めない場合
 */
function fitIframesToContent(target: PrintTarget): () => void {
  const sectionSelector =
    target === "all"
      ? "[data-print-section]:not([data-print-empty])"
      : `[data-print-section="${target}"]`;
  const iframes = Array.from(
    document.querySelectorAll<HTMLIFrameElement>(`${sectionSelector} iframe`)
  );
  // 文書を読めない iframe があれば、大きさを変える前に止める（元へ戻す必要を作らないため）
  const contentDocuments = iframes.map((iframe) => {
    const contentDocument = iframe.contentDocument;
    if (!contentDocument) {
      throw new Error(
        "イラスト要約の iframe の文書を読めないため、印刷する高さを決められません"
      );
    }
    return contentDocument;
  });
  const originalSizes = iframes.map((iframe) => ({
    width: iframe.style.width,
    height: iframe.style.height,
  }));

  const colorAdjustStyles = contentDocuments.map((contentDocument) => {
    const style = contentDocument.createElement("style");
    style.textContent = hasNoHtmlBackground(contentDocument)
      ? `${PRINT_COLOR_ADJUST_CSS} ${PRINT_HTML_BACKGROUND_CSS}`
      : PRINT_COLOR_ADJUST_CSS;
    contentDocument.head.appendChild(style);
    return style;
  });

  iframes.forEach((iframe, index) => {
    // 幅を先に変える。scrollHeight を読むと、その幅で中身が組み直される
    iframe.style.width = `${PRINT_IFRAME_WIDTH_PX}px`;
    iframe.style.height = `${contentDocuments[index].documentElement.scrollHeight}px`;
  });

  return () => {
    iframes.forEach((iframe, index) => {
      iframe.style.width = originalSizes[index].width;
      iframe.style.height = originalSizes[index].height;
      colorAdjustStyles[index].remove();
    });
  };
}
