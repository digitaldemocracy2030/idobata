/**
 * ChatSheet（チャットの入力欄）の、公開の範囲の案内のテスト（Issue #512）
 *
 * 目的: 抜き出された意見がほかの人にも見えることを、書く前に、PC とスマートフォンの両方で知らせることを検証する。
 *       書き込めないときは、入力欄と一緒に案内も出さない。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatProvider } from "./ChatProvider";
import { ChatSheet } from "./ChatSheet";

const NOTICE = "このサイトを見る人に表示されます";

describe("ChatSheet の公開の範囲の案内", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    // jsdom には scrollIntoView が無い
    Element.prototype.scrollIntoView = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function renderSheet(props: {
    isDesktop: boolean;
    disabled?: boolean;
    isReviewedBeforePublication?: boolean;
  }) {
    act(() => {
      root.render(
        <ChatProvider>
          <ChatSheet isOpen onClose={() => {}} {...props} />
        </ChatProvider>
      );
    });
  }

  it.each([
    ["PC", true],
    ["スマートフォン", false],
  ])("%s の入力欄の説明として、案内を出すこと", (_name, isDesktop) => {
    renderSheet({ isDesktop });

    // スマートフォンのシートは container の外（body の直下）に描画される
    const noticeId = document
      .querySelector("textarea")
      ?.getAttribute("aria-describedby");
    const notice = noticeId ? document.getElementById(noticeId) : null;
    expect(notice?.textContent).toContain(NOTICE);
  });

  it("管理者が確かめてから載せるテーマでは、確かめてから表示されると知らせること", () => {
    renderSheet({ isDesktop: true, isReviewedBeforePublication: true });

    expect(document.body.textContent).toContain(
      "管理者が確かめてから、このサイトを見る人に表示されます。名前や連絡先は書かないでください。"
    );
  });

  it("書き込めないときは、案内を出さないこと", () => {
    renderSheet({ isDesktop: true, disabled: true });

    expect(document.body.textContent).not.toContain(NOTICE);
  });
});
