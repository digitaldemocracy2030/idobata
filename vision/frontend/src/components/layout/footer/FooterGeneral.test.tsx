/**
 * @vitest-environment jsdom
 *
 * FooterGeneral（フッターの一番下の行）のテスト
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FooterGeneral from "./FooterGeneral";

const mocks = vi.hoisted(() => ({ isDesktop: false }));

vi.mock("../../../hooks/useMediaQuery", () => ({
  useMediaQuery: () => mocks.isDesktop,
}));

describe("FooterGeneral", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it.each([
    ["スマートフォン", false],
    ["PC", true],
  ])("%s の幅で、同じボタンの文字を出すこと", (_name, isDesktop) => {
    mocks.isDesktop = isDesktop;
    act(() => root.render(<FooterGeneral />));

    const labels = Array.from(container.querySelectorAll("button")).map(
      (button) => button.textContent
    );
    expect(labels).toEqual(["利用規約", "免責"]);
  });
});
