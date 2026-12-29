/**
 * HowTo（使い方ページ）のテスト（issue #253）
 *
 * 目的: 「レポートを見る」の案内が、設問詳細ページのダウンロードボタンの実際の動きと一致していることを検証する。
 *       ダウンロードボタンはブラウザの印刷画面を開き、利用者が「PDFとして保存」を選んで保存する。
 *       画像としては保存できないため、画像として保存できるとは案内しない。
 * 前提: ページはルーターとモックモードの文脈の中で描画する（内部リンクと共通レイアウトがあるため）。
 *       jsdom には matchMedia がないため、画面幅の判定に使う部分を広い画面として固定する。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockProvider } from "../contexts/MockContext";
import HowTo from "./HowTo";

describe("HowTo の「レポートを見る」", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  it("レポートは印刷画面から PDF として保存できると案内し、画像として保存できるとは案内しないこと", () => {
    act(() => {
      root.render(
        <MemoryRouter>
          <MockProvider>
            <HowTo />
          </MockProvider>
        </MemoryRouter>
      );
    });

    const section = container.querySelector("#view-report");
    const text = section?.textContent ?? "";
    expect(text).toContain("PDFとして保存");
    expect(text).not.toContain("画像");
  });

  it("レポートは自動ではなく、主催者が作ると表示されると案内すること", () => {
    act(() => {
      root.render(
        <MemoryRouter>
          <MockProvider>
            <HowTo />
          </MockProvider>
        </MemoryRouter>
      );
    });

    const text = container.textContent ?? "";
    expect(text).toContain("レポートは、主催者が作ると");
    expect(text).not.toContain("レポートが自動生成");
    expect(text).not.toContain("自動でレポート");
  });
});
