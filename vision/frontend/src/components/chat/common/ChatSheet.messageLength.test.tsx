/**
 * チャットの入力欄の、文字数の上限のテスト（issue #653）
 *
 * 目的: 上限を超えた文は、切り詰めずに残し、知らせを出して送らせないことを検証する。
 * 前提: PC とスマートフォンは描画が分かれているため、両方を確かめる。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatProvider } from "./ChatProvider";
import { ChatSheet } from "./ChatSheet";

const NOTICE = "1回に送れるのは2,000字までです";

describe.each([
  ["PC", true],
  ["スマートフォン", false],
])("チャットの入力欄の文字数の上限（%s）", (_name, isDesktop) => {
  let container: HTMLDivElement;
  let root: Root;
  const onSendMessage = vi.fn();

  beforeEach(async () => {
    Element.prototype.scrollIntoView = vi.fn();
    onSendMessage.mockReset().mockResolvedValue(true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <ChatProvider>
          <ChatSheet
            isOpen
            onClose={() => {}}
            isDesktop={isDesktop}
            onSendMessage={onSendMessage}
          />
        </ChatProvider>
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  // スマートフォン幅のシートは body の直下に描画されるため、document から探す
  const textarea = () =>
    document.querySelector("textarea") as HTMLTextAreaElement;
  const sendButton = () =>
    document.querySelector('button[aria-label="送信"]') as HTMLButtonElement;
  const input = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )?.set?.call(textarea(), value);
      textarea().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const pressEnter = () =>
    act(async () => {
      textarea().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      );
    });

  it("2,000 字ちょうどなら、知らせを出さずに送れる", async () => {
    await input("あ".repeat(2000));

    expect(document.body.textContent).not.toContain(NOTICE);
    expect(sendButton().disabled).toBe(false);
    await pressEnter();
    expect(onSendMessage).toHaveBeenCalledWith("あ".repeat(2000));
  });

  it("2,000 字を超えると、文を残したまま知らせを出し、ボタンでも Enter でも送らない", async () => {
    await input("あ".repeat(2001));

    expect(document.querySelector("output")?.textContent).toContain(NOTICE);
    expect(sendButton().disabled).toBe(true);
    await pressEnter();
    expect(onSendMessage).not.toHaveBeenCalled();
    expect(textarea().value).toHaveLength(2001);
  });
});
