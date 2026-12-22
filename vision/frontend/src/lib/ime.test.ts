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
