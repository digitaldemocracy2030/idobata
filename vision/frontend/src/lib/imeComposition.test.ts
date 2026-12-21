import { describe, expect, it } from "vitest";
import { isImeComposing } from "./imeComposition";

describe("isImeComposing", () => {
  it("通常の Enter は変換中ではない", () => {
    expect(
      isImeComposing({
        isComposing: false,
        keyCode: 13,
        nativeEvent: { isComposing: false, keyCode: 13 },
      })
    ).toBe(false);
  });

  it("isComposing が true なら変換中", () => {
    expect(isImeComposing({ isComposing: true })).toBe(true);
    expect(isImeComposing({ nativeEvent: { isComposing: true } })).toBe(true);
  });

  it("Safari で compositionend 後に届く確定 Enter（keyCode 229）は変換中として扱う", () => {
    expect(
      isImeComposing({
        isComposing: false,
        keyCode: 229,
        nativeEvent: { isComposing: false, keyCode: 229 },
      })
    ).toBe(true);
    expect(
      isImeComposing({
        isComposing: false,
        nativeEvent: { isComposing: false, keyCode: 229 },
      })
    ).toBe(true);
  });
});
