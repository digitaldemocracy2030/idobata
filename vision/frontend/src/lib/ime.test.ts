/**
 * IME の変換に使われた keydown かを見分ける関数のテスト（本家 PR #544 の積み直し）
 *
 * 前提: Mac の Safari では、変換を確定する Enter の keydown で isComposing が false になり、
 *       keyCode だけが 229（IME の処理中）になる。
 * 検証: 変換中・変換の確定の Enter を IME の入力と判定し、普通の Enter はそう判定しないこと。
 */
import { describe, expect, it } from "vitest";
import { isImeKeyDown } from "./ime";

describe("isImeKeyDown", () => {
  it.each([
    ["変換していないときの Enter", false, 13, false],
    ["変換中の Enter（Chrome など）", true, 229, true],
    ["変換を確定する Enter（Mac の Safari）", false, 229, true],
  ])("%s", (_name, isComposing, keyCode, expected) => {
    expect(isImeKeyDown({ isComposing, keyCode })).toBe(expected);
  });
});
