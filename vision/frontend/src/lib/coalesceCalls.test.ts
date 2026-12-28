/**
 * coalesceCalls のテスト（Issue #512）
 *
 * 目的: 続けて起きた呼び出しを1回にまとめ、後の呼び出しで待つ時間を延ばさないことを検証する。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coalesceCalls } from "./coalesceCalls";

describe("coalesceCalls", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("続けて呼んでも、最初の呼び出しから決めた時間の後に1回だけ呼ぶこと", () => {
    const callback = vi.fn();
    const { call } = coalesceCalls(callback, 500);

    call();
    vi.advanceTimersByTime(400);
    call();
    vi.advanceTimersByTime(100);
    expect(callback).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1000);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("まとめて呼んだ後の呼び出しは、もう一度呼ぶこと", () => {
    const callback = vi.fn();
    const { call } = coalesceCalls(callback, 500);

    call();
    vi.advanceTimersByTime(500);
    call();
    vi.advanceTimersByTime(500);

    expect(callback).toHaveBeenCalledTimes(2);
  });

  it("取り消したら呼ばないこと", () => {
    const callback = vi.fn();
    const { call, cancel } = coalesceCalls(callback, 500);

    call();
    cancel();
    vi.advanceTimersByTime(1000);

    expect(callback).not.toHaveBeenCalled();
  });
});
