/**
 * 他の人の意見への反応の補助関数のテスト（issue #177）
 *
 * 目的: - readPendingOpinionStart: コメント画面から論点ページへ移動するときに渡す「意見を起点に対話を始める」指示を、
 *         ページ遷移の状態（location.state）から正しく読み取ることを検証する。
 *         location.state はブラウザの履歴に残り、形が保証されないため、形が不正なら指示なし（null）として扱う。
 *       - formatOriginNotice: 対話の始めにチャットへ出す通知の文を、起点の種類に合わせて作ることを検証する。
 */
import { describe, expect, it } from "vitest";
import { formatOriginNotice, readPendingOpinionStart } from "./opinionReaction";

const validStart = {
  origin: {
    type: "problem",
    id: "650000000000000000000201",
    reaction: "agree",
  },
  opinionText: "通学路の歩道が狭い",
};

describe("readPendingOpinionStart", () => {
  it("正しい形の指示を読み取ること", () => {
    expect(readPendingOpinionStart({ opinionStart: validStart })).toEqual(
      validStart
    );
  });

  it("自分の意見を「この意見を直す・足す」で起点にする指示も読み取ること", () => {
    // コメント画面の自分の意見のカードから論点ページへ移動する場合（issue #186）
    const amendStart = {
      ...validStart,
      origin: { ...validStart.origin, reaction: "amend" },
    };
    expect(readPendingOpinionStart({ opinionStart: amendStart })).toEqual(
      amendStart
    );
  });

  it.each([
    ["状態がない", null],
    ["指示がない", { from: "comments" }],
    [
      "起点の種類が不明",
      {
        opinionStart: {
          ...validStart,
          origin: { ...validStart.origin, type: "comment" },
        },
      },
    ],
    [
      "反応の種類が不明",
      {
        opinionStart: {
          ...validStart,
          origin: { ...validStart.origin, reaction: "like" },
        },
      },
    ],
    ["意見の文がない", { opinionStart: { origin: validStart.origin } }],
  ])("%sの場合は null を返すこと", (_label, state) => {
    expect(readPendingOpinionStart(state)).toBeNull();
  });
});

describe("formatOriginNotice", () => {
  it.each([
    ["課題", "problem", "「通学路の歩道が狭い」という意見を起点に話します。"],
    [
      "解決策",
      "solution",
      "「通学路の歩道が狭い」という意見を起点に話します。",
    ],
    [
      "その他の意見",
      "otherOpinion",
      "「通学路の歩道が狭い」という意見を起点に話します。",
    ],
    [
      "重要論点",
      "question",
      "「通学路の歩道が狭い」という論点を起点に話します。",
    ],
  ] as const)(
    "%sを起点にしたときの通知の文を作ること",
    (_label, type, expected) => {
      expect(formatOriginNotice(type, "通学路の歩道が狭い")).toBe(expected);
    }
  );
});
