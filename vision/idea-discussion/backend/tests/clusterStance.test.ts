/**
 * クラスタごとの立場の判定（services/clusterStance.ts）のテスト（issue #277）
 *
 * 目的: 次のことを確かめる。
 *       - LLM の応答（争点になる案と、意見ごとの立場）を検証し、不正な応答を受け付けないこと
 *       - 分類した件数から、論点の形（争点提示型・方向型）を決まった規則で決めること
 *         - 争点になる案が無ければ方向型
 *         - 推進・慎重のどちらも2件以上で、少ない側が25%以上なら争点提示型
 * 前提: 意見は架空のもの（駅前の再開発の話題）を使う。DB や LLM は使わない。
 */
import { describe, expect, test } from "vitest";
import {
  MIN_MINORITY_SHARE,
  MIN_STANCE_OPINIONS,
  type StanceItem,
  type StanceLabel,
  decideQuestionForm,
  parseStanceClassification,
} from "../services/clusterStance.js";

/** 架空の意見を n 件作る。id は「意見-1」から振る */
const buildItems = (n: number): StanceItem[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `意見-${i + 1}`,
    type: i % 2 === 0 ? "problem" : "solution",
    text: `駅前の再開発についての意見${i + 1}`,
  }));

describe("parseStanceClassification", () => {
  test("争点になる案と、意見の順に並べた立場を返す", () => {
    const result = parseStanceClassification(
      {
        proposal: "  駅前への大型店の誘致  ",
        labels: [
          { index: 2, stance: "concern" },
          { index: 1, stance: "support" },
          { index: 3, stance: "neutral" },
        ],
      },
      3
    );

    expect(result).toEqual({
      proposal: "駅前への大型店の誘致",
      stances: ["support", "concern", "neutral"],
    });
  });

  test("争点になる案が空の文字列なら、案は無い（null）として扱う", () => {
    const result = parseStanceClassification(
      { proposal: " ", labels: [{ index: 1, stance: "neutral" }] },
      1
    );

    expect(result.proposal).toBeNull();
  });

  test("立場が付いていない意見があれば、例外を投げる", () => {
    expect(() =>
      parseStanceClassification(
        {
          proposal: "駅前への大型店の誘致",
          labels: [{ index: 1, stance: "support" }],
        },
        2
      )
    ).toThrow();
  });

  test("同じ意見に立場が2つあれば、例外を投げる", () => {
    expect(() =>
      parseStanceClassification(
        {
          proposal: "駅前への大型店の誘致",
          labels: [
            { index: 1, stance: "support" },
            { index: 1, stance: "concern" },
          ],
        },
        1
      )
    ).toThrow();
  });

  test("意見の番号の範囲外の番号があれば、例外を投げる", () => {
    expect(() =>
      parseStanceClassification(
        { proposal: "", labels: [{ index: 2, stance: "support" }] },
        1
      )
    ).toThrow();
  });

  test("決められた立場以外の値があれば、例外を投げる", () => {
    expect(() =>
      parseStanceClassification(
        { proposal: "", labels: [{ index: 1, stance: "賛成" }] },
        1
      )
    ).toThrow();
  });

  test("labels が配列でなければ、例外を投げる", () => {
    expect(() =>
      parseStanceClassification({ proposal: "駅前への大型店の誘致" }, 1)
    ).toThrow();
  });
});

describe("decideQuestionForm", () => {
  test("推進・慎重がどちらも2件以上で、少ない側が25%以上なら、争点提示型にする", () => {
    const items = buildItems(6);
    const stances: StanceLabel[] = [
      "support",
      "support",
      "support",
      "concern",
      "concern",
      "neutral",
    ];

    const result = decideQuestionForm({
      items,
      classification: { proposal: "駅前への大型店の誘致", stances },
    });

    expect(result).toEqual({
      form: "contested",
      proposal: "駅前への大型店の誘致",
      supportIds: ["意見-1", "意見-2", "意見-3"],
      concernIds: ["意見-4", "意見-5"],
    });
  });

  test("争点になる案が無ければ、立場が分かれていても方向型にする", () => {
    const items = buildItems(4);

    const result = decideQuestionForm({
      items,
      classification: {
        proposal: null,
        stances: ["support", "support", "concern", "concern"],
      },
    });

    expect(result.form).toBe("directional");
  });

  test(`少ない側が ${MIN_STANCE_OPINIONS} 件に届かなければ、方向型にする`, () => {
    const items = buildItems(4);

    const result = decideQuestionForm({
      items,
      classification: {
        proposal: "駅前への大型店の誘致",
        stances: ["support", "support", "support", "concern"],
      },
    });

    expect(result.form).toBe("directional");
  });

  test(`少ない側の割合が ${MIN_MINORITY_SHARE * 100}% に届かなければ、方向型にする`, () => {
    // 推進 7 件・慎重 2 件（慎重は 2/9 ≒ 22%）
    const items = buildItems(9);
    const stances: StanceLabel[] = [
      ...Array<StanceLabel>(7).fill("support"),
      "concern",
      "concern",
    ];

    const result = decideQuestionForm({
      items,
      classification: { proposal: "駅前への大型店の誘致", stances },
    });

    expect(result.form).toBe("directional");
  });

  test(`少ない側の割合がちょうど ${MIN_MINORITY_SHARE * 100}% なら、争点提示型にする`, () => {
    // 推進 6 件・慎重 2 件（慎重は 2/8 = 25%）。neutral は割合に数えない
    const items = buildItems(10);
    const stances: StanceLabel[] = [
      ...Array<StanceLabel>(6).fill("support"),
      "concern",
      "concern",
      "neutral",
      "neutral",
    ];

    const result = decideQuestionForm({
      items,
      classification: { proposal: "駅前への大型店の誘致", stances },
    });

    expect(result.form).toBe("contested");
  });

  test("意見の件数と立場の件数が合わなければ、例外を投げる", () => {
    expect(() =>
      decideQuestionForm({
        items: buildItems(2),
        classification: {
          proposal: "駅前への大型店の誘致",
          stances: ["support"],
        },
      })
    ).toThrow();
  });
});
