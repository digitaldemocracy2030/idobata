/**
 * ChatMarkdown のテスト（issue #203）
 *
 * 目的: AI の発言の Markdown が整形されることと、Markdown のつもりで書かれていない文が
 *       今までどおり読めることを検証する。
 *       - 表・箇条書き・太字が、それぞれの要素になること
 *       - 1つだけの改行、範囲の「~」、「[資料N-段落M]: 」で始まる行、HTML が、消えたり変わったりしないこと
 *       - AI が書いた URL が、画像やリンクにならないこと
 *       - 資料名と引用のラベルが、表や箇条書きの中でもボタンになること
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatMarkdown, type ResolveReference } from "./ChatMarkdown";

describe("ChatMarkdown", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = (
    content: string,
    resolveReference: ResolveReference = () => null
  ) => {
    act(() => {
      root.render(
        <ChatMarkdown content={content} resolveReference={resolveReference} />
      );
    });
  };

  it("表・箇条書き・太字を整形すること", () => {
    render(
      "**比較**です。\n\n| 案 | 費用 |\n|---|---|\n| バス | 高い |\n\n- 朝の便\n- 夜の便"
    );

    expect(container.querySelector("strong")?.textContent).toBe("比較");
    expect(container.querySelector("th")?.textContent).toBe("案");
    expect(container.querySelectorAll("td")).toHaveLength(2);
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(container.textContent).not.toMatch(/[*|]/);
  });

  it("見出しは、ページの見出しにせず太字の段落にすること", () => {
    render("## まとめ");

    expect(container.querySelector("h2")).toBeNull();
    expect(container.querySelector("p.font-bold")?.textContent).toBe("まとめ");
  });

  it("1つだけの改行を、改行として表示すること", () => {
    render("一行目\n二行目\n**三行目**\n四行目");

    expect(container.querySelectorAll("p")).toHaveLength(1);
    expect(container.querySelectorAll("br")).toHaveLength(3);
  });

  it.each([
    ["範囲の「~」", "10~20人が、5~6月に参加しました"],
    ["引用のラベルで始まる行", "[資料1-段落2]: 市内在住の方"],
    ["HTML", "<b>強調</b>と<script>alert(1)</script>"],
    ["行頭の空白4つ", "    字下げした文"],
  ])("%s を、文字のまま表示すること", (_, content) => {
    render(content);

    expect(container.textContent).toBe(content.trim());
    expect(container.querySelector("del, b, script, code")).toBeNull();
  });

  it("文の次の行の「---」で、文を見出しにしないこと", () => {
    render("ここまでのまとめです\n---\n次の話題です");

    expect(container.querySelector("p.font-bold")).toBeNull();
    expect(container.querySelector("hr")).not.toBeNull();
  });

  it("URL を、画像にもリンクにもせず文字で表示すること", () => {
    render(
      "![図](https://example.com/a.png)\n[市のページ](https://example.com/b)\nhttps://example.com/c"
    );

    expect(container.querySelector("img, a")).toBeNull();
    expect(container.textContent).toBe(
      "図 (https://example.com/a.png)\n市のページ (https://example.com/b)\nhttps://example.com/c"
    );
  });

  it("表や箇条書きの中の資料名と引用のラベルを、ボタンにすること", () => {
    const onClick = vi.fn();
    const resolveReference = vi.fn<ResolveReference>((mention) =>
      mention.type === "citation" || mention.name === "制度_要領_v2.pdf"
        ? { onClick: () => onClick(mention), ariaLabel: "開く" }
        : null
    );
    render(
      "- 『制度_要領_v2.pdf』によると「対象」は市内の方です\n\n| 根拠 |\n|---|\n| [資料1-段落2] |",
      resolveReference
    );

    const buttons = Array.from(container.querySelectorAll("button"));
    expect(buttons.map((button) => button.textContent)).toEqual([
      "『制度_要領_v2.pdf』",
      "[資料1-段落2]",
    ]);
    act(() => buttons[0].click());
    act(() => buttons[1].click());
    expect(onClick.mock.calls).toEqual([
      [{ type: "document", name: "制度_要領_v2.pdf" }],
      [{ type: "citation", label: "資料1-段落2" }],
    ]);
  });
});
