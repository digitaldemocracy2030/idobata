/**
 * ChatSheet（チャットの入力欄）の、送れなかったときのテスト
 *
 * 目的: 送れなかった文を入力欄に戻し、参加者が打ち直さずに送れることを検証する。
 *       待っている間に次の文を打ち始めていたら、それを消さないことも確かめる。
 * 前提: 送信の結果（onSendMessage の戻り値）は、テストから決める。PC の表示で確かめる
 *       （スマートフォンの表示も、同じ送信の処理と入力欄を使う）。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatProvider } from "./ChatProvider";
import { ChatSheet } from "./ChatSheet";

const MESSAGE = "会議が長引いて結論が出ません";

describe("ChatSheet で送れなかったとき", () => {
  let container: HTMLDivElement;
  let root: Root;
  /** 送信の結果を決める。true は送れた、false は送れなかった */
  let finishSending: (isSent: boolean) => void;

  function textarea(): HTMLTextAreaElement {
    const element = container.querySelector("textarea");
    if (!element) throw new Error("入力欄が描画されていません");
    return element;
  }

  /** 入力欄に文を打つ（React が変更に気づくよう、本来の setter を通す） */
  function type(text: string): void {
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )?.set?.call(textarea(), text);
      textarea().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function send(): void {
    act(() => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="送信"]')
        ?.click();
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    // jsdom には scrollIntoView が無い
    Element.prototype.scrollIntoView = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const onSendMessage = () =>
      new Promise<boolean>((resolve) => {
        finishSending = resolve;
      });
    act(() => {
      root.render(
        <ChatProvider>
          <ChatSheet
            isOpen
            isDesktop
            onClose={() => {}}
            onSendMessage={onSendMessage}
          />
        </ChatProvider>
      );
    });
    type(MESSAGE);
    send();
    // 前提: 送ると入力欄は空になる
    expect(textarea().value).toBe("");
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("送れなかった文を入力欄に戻すこと", async () => {
    await act(async () => finishSending(false));

    expect(textarea().value).toBe(MESSAGE);
  });

  it("送れたときは、入力欄を空のままにすること", async () => {
    await act(async () => finishSending(true));

    expect(textarea().value).toBe("");
  });

  it("待っている間に次の文を打ち始めていたら、それを残すこと", async () => {
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    type("資料も当日配布です");

    await act(async () => finishSending(false));

    expect(textarea().value).toBe("資料も当日配布です");
  });
});
