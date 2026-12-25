/**
 * 文字列のコピーとファイルとしての保存（issue #217）のテスト
 *
 * 目的: navigator.clipboard が使えない環境（HTTP で動かしている場合など）でもコピーでき、
 *       できなかったときは false を返すこと、ファイル名に使えない文字を取り除くことを検証する。
 * 前提: jsdom には execCommand も createObjectURL も無いため、差し替える。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyText, saveMarkdownFile, toSafeFileName } from "./saveText";

const setClipboard = (value: unknown) =>
  Object.defineProperty(navigator, "clipboard", { value, configurable: true });

describe("copyText", () => {
  let copiedBySelection: string | undefined;
  const execCommand = vi.fn();

  beforeEach(() => {
    copiedBySelection = undefined;
    execCommand.mockReset().mockImplementation(() => {
      const active = document.activeElement;
      copiedBySelection =
        active instanceof HTMLTextAreaElement ? active.value : undefined;
      return true;
    });
    Object.defineProperty(document, "execCommand", {
      value: execCommand,
      configurable: true,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "clipboard");
    Reflect.deleteProperty(document, "execCommand");
  });

  it("navigator.clipboard が使えれば、それでコピーすること", async () => {
    const writeText = vi.fn(async () => undefined);
    setClipboard({ writeText });

    expect(await copyText("# 論点")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("# 論点");
    expect(execCommand).not.toHaveBeenCalled();
  });

  it.each([
    ["無い", undefined],
    ["断られる", { writeText: () => Promise.reject(new Error("denied")) }],
  ])(
    "navigator.clipboard が%sときは、選択範囲でコピーし、後を残さないこと",
    async (_label, clipboard) => {
      setClipboard(clipboard);

      expect(await copyText("1行目\n2行目")).toBe(true);
      expect(copiedBySelection).toBe("1行目\n2行目");
      expect(document.querySelector("textarea")).toBeNull();
    }
  );

  it("どちらの方法でもコピーできなければ、false を返すこと", async () => {
    setClipboard(undefined);
    execCommand.mockReturnValue(false);
    expect(await copyText("x")).toBe(false);

    execCommand.mockImplementation(() => {
      throw new Error("使えない");
    });
    expect(await copyText("x")).toBe(false);
    expect(document.querySelector("textarea")).toBeNull();
  });
});

describe("toSafeFileName", () => {
  it("ファイル名に使えない文字を置き換えること", () => {
    expect(toSafeFileName('A/B: "会議"は\n必要?')).toBe("A_B_ _会議_は_必要_");
  });

  it("長い名前を、文字の途中で切らずに切り詰めること", () => {
    expect(toSafeFileName("𠮷".repeat(100))).toBe("𠮷".repeat(70));
  });
});

describe("saveMarkdownFile", () => {
  it("名前に .md を付けて、中身をそのまま保存すること", async () => {
    vi.useFakeTimers();
    let saved: Blob | undefined;
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: (blob: Blob) => {
          saved = blob;
          return "blob:report";
        },
        revokeObjectURL,
      })
    );
    let fileName: string | undefined;
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        fileName = this.download;
      });

    saveMarkdownFile("会議の時間_論点まとめ", "# 論点\n");

    expect(fileName).toBe("会議の時間_論点まとめ.md");
    expect(saved?.type).toBe("text/markdown;charset=utf-8");
    expect(saved?.size).toBe(new TextEncoder().encode("# 論点\n").length);
    expect(document.querySelector("a")).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:report");

    click.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});
