/**
 * MarkdownRenderer のテスト
 *
 * 目的: Markdown に混ざった生の HTML を、rehype-raw（内部で parse5 を使う）で解釈し、
 *       rehype-sanitize で危険な要素を取り除いて表示することを確かめる。
 * 注意:
 *   - parse5 のメジャー更新で HTML の解釈が変わったときに気づけるよう、
 *     表・入れ子のタグ・文字参照・script の除去を検証する。
 *   - frontend の本番イメージは frontend 単体の package-lock.json で npm ci してから
 *     tsc -b でテストも型検査するため、frontend の依存に無い @testing-library は使わず、
 *     ほかのテストと同じく react-dom/client で描画する。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MarkdownRenderer } from "./MarkdownRenderer";

describe("MarkdownRenderer", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    document.body.removeChild(container);
  });

  /** Markdown を描画する */
  const renderMarkdown = (markdown: string) => {
    act(() => {
      root.render(<MarkdownRenderer markdown={markdown} />);
    });
  };

  it("Markdown に混ざった生の HTML の表を、表として表示すること", () => {
    renderMarkdown(
      "## 避難所の状況\n\n<table><tr><th>地区</th><th>人数</th></tr><tr><td>北町</td><td>12</td></tr></table>"
    );

    // 前提: 生の HTML の表が、表の要素として解釈される
    const headers = [...container.querySelectorAll("table th")].map(
      (cell) => cell.textContent
    );
    const cells = [...container.querySelectorAll("table td")].map(
      (cell) => cell.textContent
    );
    expect(headers).toEqual(["地区", "人数"]);
    expect(cells).toEqual(["北町", "12"]);
  });

  it("入れ子のタグと文字参照を、そのままの意味で表示すること", () => {
    renderMarkdown(
      "<p>夜道が<strong>とても<em>暗い</em></strong>&amp;危ない&nbsp;です</p>"
    );

    expect(container.querySelector("strong em")?.textContent).toBe("暗い");
    expect(container.textContent).toContain(
      "夜道がとても暗い&危ない\u00a0です"
    );
  });

  it("script 要素とイベント属性を取り除くこと", () => {
    renderMarkdown(
      '<p onclick="alert(1)">商店街の意見</p><script>alert("x")</script>'
    );

    // 前提: 本文は残り、危険な要素と属性だけが取り除かれる
    expect(container.querySelector("p")?.textContent).toBe("商店街の意見");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("[onclick]")).toBeNull();
  });
});
