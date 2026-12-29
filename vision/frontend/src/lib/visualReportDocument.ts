/**
 * イラスト要約（LLM が作った HTML、または取り込んだファイルの値）を、安全に表示できる形にする
 *
 * 目的: イラスト要約の中身は信頼できない。iframe の sandbox はスクリプトを止めるが、
 *       画像・CSS・フォントの読み込みと、押されたリンクによる枠の中の遷移は止めない。
 *       そのままだと、論点のページを開いた人のブラウザが、中身に書かれた外部のサーバーへ要求を出す
 *       （開いた人の IP アドレスや開いた時刻が、第三者に渡る）。
 *       ここで、枠の中の文書に CSP を掛け、リンクを押せなくし、画像として出す値を限る。
 */

/**
 * 枠の中の文書に掛ける CSP
 *
 * 外部への読み込みは、既定のプロンプトが指示している Google Fonts だけを許す。
 * 画像は data: だけ。`'unsafe-inline'` は、中身の `<style>`・`style` 属性と、
 * 印刷のときに足す `<style>`（printReport）のために要る。
 */
export const VISUAL_REPORT_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src data:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const GOOGLE_FONTS_STYLESHEET_ORIGIN = "https://fonts.googleapis.com";
const MATHML_NAMESPACE = "http://www.w3.org/1998/Math/MathML";
/** 相対の URL を解釈するためだけに使う、実在しないオリジン */
const PLACEHOLDER_ORIGIN = "http://same-origin.invalid";

/**
 * 値が HTML の文書の形かどうかを返す
 *
 * LLM は `<!doctype html>` や `<HTML>` のように書くこともあるので、大文字と小文字を区別しない。
 */
export function isHtmlDocument(value: string): boolean {
  return /<!doctype\s+html|<html[\s>]/i.test(value);
}

/** Google Fonts の CSS を読む `<link rel="stylesheet">` かどうかを返す */
function isGoogleFontsStylesheet(link: Element): boolean {
  if ((link.getAttribute("rel") ?? "").trim().toLowerCase() !== "stylesheet") {
    return false;
  }
  try {
    return (
      new URL(link.getAttribute("href") ?? "").origin ===
      GOOGLE_FONTS_STYLESHEET_ORIGIN
    );
  } catch {
    return false;
  }
}

/**
 * イラスト要約の HTML を、iframe の srcDoc に渡す文書に直す
 *
 * - `<head>` の先頭に CSP の meta を入れる（meta の CSP は、それより前の要素には効かないため）
 * - リファラーを送らない meta を入れ、中身が持ち込んだリファラーの指定を外す
 * - リンクの `href` を外す（sandbox も meta の CSP も、押されたリンクによる枠の中の遷移を止めないため）
 * - CSP が止めない読み込み（`<link rel="preconnect">` など）と、中身が持ち込んだ `<meta http-equiv>`・`<base>` を外す
 *
 * @param html イラスト要約の HTML（信頼できない値）
 * @returns srcDoc に渡す HTML
 */
export function buildVisualReportSrcDoc(html: string): string {
  const parsed = new DOMParser().parseFromString(html, "text/html");

  // <template shadowrootmode> は、DOMParser では中身が木に入らないが、iframe では表示される。
  // スクリプトの無い文書では <template> の使い道が無いので、要素ごと外す
  for (const element of parsed.querySelectorAll("template, base")) {
    element.remove();
  }
  for (const meta of parsed.querySelectorAll("meta")) {
    const isReferrer =
      (meta.getAttribute("name") ?? "").trim().toLowerCase() === "referrer";
    if (meta.hasAttribute("http-equiv") || isReferrer) {
      meta.remove();
    }
  }
  for (const link of parsed.querySelectorAll("link")) {
    if (!isGoogleFontsStylesheet(link)) {
      link.remove();
    }
  }
  for (const element of parsed.querySelectorAll("*")) {
    // 要素ごとの指定は、文書のリファラーの指定より優先される
    element.removeAttribute("referrerpolicy");
    const isLink =
      element.localName === "a" ||
      element.localName === "area" ||
      element.namespaceURI === MATHML_NAMESPACE;
    if (isLink) {
      // SVG の a は xlink:href でもリンクになる
      for (const attribute of Array.from(element.attributes)) {
        if (attribute.localName === "href") {
          element.removeAttributeNode(attribute);
        }
      }
    }
  }

  const csp = parsed.createElement("meta");
  csp.setAttribute("http-equiv", "Content-Security-Policy");
  csp.setAttribute("content", VISUAL_REPORT_CSP);
  const referrer = parsed.createElement("meta");
  referrer.setAttribute("name", "referrer");
  referrer.setAttribute("content", "no-referrer");
  parsed.head.prepend(csp, referrer);

  // 元の文書が標準モードなら、標準モードのまま表示する
  const doctype = parsed.compatMode === "CSS1Compat" ? "<!DOCTYPE html>" : "";
  return `${doctype}${parsed.documentElement.outerHTML}`;
}

/**
 * HTML の形でないイラスト要約の値を、画像として表示してよいかを返す
 *
 * 表示してよいのは、`data:image/` で始まる値と、同じオリジンの `/uploads/` の下のパスだけ。
 * 外部の URL を `img` の `src` に入れると、ページを開いただけで、その URL へ要求が出る。
 */
export function isDisplayableImageSource(value: string): boolean {
  if (/^data:image\//i.test(value)) {
    return true;
  }
  if (!value.startsWith("/uploads/")) {
    return false;
  }
  // `/uploads/../api/...` のように、`/uploads/` の外を指す値を断る
  try {
    const url = new URL(value, PLACEHOLDER_ORIGIN);
    return (
      url.origin === PLACEHOLDER_ORIGIN && url.pathname.startsWith("/uploads/")
    );
  } catch {
    return false;
  }
}
