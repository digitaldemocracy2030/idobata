/**
 * OtherOpinionsSection のテスト
 *
 * 目的: テーマ詳細ページで、重要論点に拾われなかった意見の要約（「その他の意見」）を
 *       表示する部品の内容を検証する（issue #147）。
 *       - 要約が1件以上あるとき、見出し「その他の意見」と各要約を表示すること
 *       - 要約が0件のとき（未生成、または k を満たすまとまりが無いとき）は何も表示しないこと
 *       あわせて、onReact を渡すと要約ごとに「私もそう思う」「自分の場合は少し違う」のボタンを出し、
 *       押された要約（グループ）と反応を渡すことを検証する（issue #177）。
 */

import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OtherOpinionsSection from "./OtherOpinionsSection";

/** 最新の版の「その他の意見」のグループ */
const groups = [
  {
    id: "650000000000000000000311",
    summary:
      "会議の資料が直前に届き、準備の時間が足りないという意見があります。",
  },
  {
    id: "650000000000000000000312",
    summary: "社内の問い合わせ窓口が分かりにくいという意見があります。",
  },
];

describe("OtherOpinionsSection", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("要約が2件あるとき、見出しと2件の要約を表示すること", () => {
    act(() => {
      root.render(<OtherOpinionsSection groups={groups} />);
    });

    expect(container.textContent).toContain("その他の意見（2件）");
    // 各要約が、一覧の項目として表示されること
    const items = Array.from(container.querySelectorAll("li")).map(
      (li) => li.textContent
    );
    expect(items).toEqual([
      "会議の資料が直前に届き、準備の時間が足りないという意見があります。",
      "社内の問い合わせ窓口が分かりにくいという意見があります。",
    ]);
  });

  it("要約が0件のとき、何も表示しないこと", () => {
    act(() => {
      root.render(<OtherOpinionsSection groups={[]} />);
    });

    expect(container.textContent).toBe("");
  });

  it("onReact を渡すと要約ごとに反応ボタンを出し、押された要約と反応を渡すこと", () => {
    const onReact = vi.fn();
    act(() => {
      root.render(<OtherOpinionsSection groups={groups} onReact={onReact} />);
    });

    // 2件目の要約の「自分の場合は少し違う」を押す
    const secondItem = container.querySelectorAll("li")[1];
    const differButton = Array.from(secondItem.querySelectorAll("button")).find(
      (button) => button.textContent === "自分の場合は少し違う"
    );
    if (!differButton) throw new Error("反応ボタンが描画されていません");
    act(() => {
      differButton.click();
    });

    expect(onReact).toHaveBeenCalledWith(groups[1], "differ");
  });

  it("reactionDisabled のときは、反応ボタンを押せないこと", () => {
    act(() => {
      root.render(
        <OtherOpinionsSection
          groups={groups}
          onReact={vi.fn()}
          reactionDisabled
        />
      );
    });

    const buttons = Array.from(container.querySelectorAll("button"));
    expect(buttons).toHaveLength(4);
    expect(buttons.every((button) => button.disabled)).toBe(true);
  });
});
