/**
 * validateDataset のテスト
 *
 * 目的: 検証用データセットの整合性チェックが、壊れたデータを見逃さないことを確かめる。
 *       あわせて、リポジトリに置いた実際のデータセットがチェックを通ることを確かめる。
 */
import { describe, expect, it } from "vitest";
import { transitDataset } from "./transitDataset.js";
import type { EvalDataset } from "./types.js";
import {
  MIN_GOLD_LINKS_PER_QUESTION,
  validateDataset,
} from "./validateDataset.js";

/** チェックを通る最小のデータセットを作る */
function buildValidDataset(): EvalDataset {
  return {
    id: "test",
    theme: {
      title: "架空の町のごみ出しを考える",
      description: "ごみ出しの負担について意見を集める",
    },
    chatThreads: [
      {
        id: "chat-1",
        messages: [
          { role: "user", content: "朝のごみ出しが間に合わない" },
          { role: "assistant", content: "何時ごろに出していますか？" },
          { role: "user", content: "8時半の回収に、夜勤明けで間に合わない" },
        ],
        expectedPoints: [
          { type: "problem", gist: "夜勤の人が朝の回収時刻に間に合わない" },
        ],
      },
    ],
    importedItems: [
      {
        id: "import-1",
        sourceType: "tweet",
        content: "前日の夜に出せる集積所があればいいのに",
        expectedPoints: [
          { type: "solution", gist: "前日の夜から出せる集積所を設ける" },
        ],
      },
    ],
    statements: [
      {
        id: "p-1",
        type: "problem",
        statement: "夜勤の住民は回収に間に合わない。",
      },
      {
        id: "p-2",
        type: "problem",
        statement: "高齢の住民は集積所まで運べない。",
      },
      {
        id: "s-1",
        type: "solution",
        statement: "夜間に出せる集積所を設ける。",
      },
    ],
    questions: [
      {
        id: "q-1",
        questionText: "誰もが無理なくごみを出せるようにするには？",
        tagLine: "ごみ出しの負担",
        tags: ["ごみ", "生活"],
      },
    ],
    goldLinks: [
      { questionId: "q-1", statementId: "p-1", linkType: "prompts_question" },
      { questionId: "q-1", statementId: "p-2", linkType: "prompts_question" },
      { questionId: "q-1", statementId: "s-1", linkType: "answers_question" },
    ],
  };
}

describe("validateDataset", () => {
  it("整ったデータセットではエラーを返さない", () => {
    expect(validateDataset(buildValidDataset())).toEqual([]);
  });

  it("別の種類の要素どうしでも、ID の重複をエラーにする", () => {
    const dataset = buildValidDataset();
    dataset.statements[0].id = "chat-1";

    expect(validateDataset(dataset)).toContain("ID が重複しています: chat-1");
  });

  it("チャットが参加者の発言から始まらない場合はエラーにする", () => {
    const dataset = buildValidDataset();
    dataset.chatThreads[0].messages.unshift({
      role: "assistant",
      content: "こんにちは",
    });

    expect(validateDataset(dataset)).toContain(
      "chat-1: チャットは参加者（user）の発言から始めてください"
    );
  });

  it("チャットで同じ話者の発言が続く場合はエラーにする", () => {
    const dataset = buildValidDataset();
    dataset.chatThreads[0].messages.push({
      role: "user",
      content: "それと、分別も難しい",
    });

    expect(validateDataset(dataset)).toContain(
      "chat-1: 3番目と4番目の発言の話者が同じです"
    );
  });

  it("正解の紐付けが存在しない論点・課題を指す場合はエラーにする", () => {
    const dataset = buildValidDataset();
    dataset.goldLinks.push({
      questionId: "q-404",
      statementId: "p-404",
      linkType: "prompts_question",
    });

    const errors = validateDataset(dataset);
    expect(errors).toContain("正解の紐付けの論点が存在しません: q-404");
    expect(errors).toContain("正解の紐付けの課題・解決策が存在しません: p-404");
  });

  it("課題に answers_question を付けた正解の紐付けはエラーにする", () => {
    const dataset = buildValidDataset();
    dataset.goldLinks[0].linkType = "answers_question";

    expect(validateDataset(dataset)).toContain(
      "q-1 と p-1 の紐付けの種類が違います（problem には prompts_question を使います）"
    );
  });

  it("同じ組み合わせの正解の紐付けが重複する場合はエラーにする", () => {
    const dataset = buildValidDataset();
    dataset.goldLinks.push({ ...dataset.goldLinks[0] });

    expect(validateDataset(dataset)).toContain(
      "正解の紐付けが重複しています: q-1 と p-1"
    );
  });

  it("課題か解決策の紐付けが足りない論点はエラーにする", () => {
    const dataset = buildValidDataset();
    // 解決策の紐付けを外すと、レポート系ステージに解決策を渡せなくなる
    dataset.goldLinks = dataset.goldLinks.filter(
      (link) => link.statementId !== "s-1"
    );

    expect(validateDataset(dataset)).toContain(
      "q-1: 解決策の正解の紐付けがありません"
    );
  });

  it(`紐付けが ${MIN_GOLD_LINKS_PER_QUESTION} 件に満たない論点はエラーにする`, () => {
    const dataset = buildValidDataset();
    dataset.goldLinks = dataset.goldLinks.filter(
      (link) => link.statementId !== "p-2"
    );

    expect(validateDataset(dataset)).toContain(
      `q-1: 正解の紐付けが ${MIN_GOLD_LINKS_PER_QUESTION} 件未満です（2件）`
    );
  });

  it("空の文面はエラーにする", () => {
    const dataset = buildValidDataset();
    dataset.statements[0].statement = "  ";
    dataset.importedItems[0].content = "";

    const errors = validateDataset(dataset);
    expect(errors).toContain("p-1: 文面が空です");
    expect(errors).toContain("import-1: 文面が空です");
  });
});

describe("transitDataset（公共交通テーマの検証用データセット）", () => {
  it("整合性チェックを通る", () => {
    expect(validateDataset(transitDataset)).toEqual([]);
  });

  it("誤抽出を確かめるための、要点を含まないインポートテキストがある", () => {
    expect(
      transitDataset.importedItems.some(
        (item) => item.expectedPoints.length === 0
      )
    ).toBe(true);
  });

  it("どの論点にも紐付かない課題・解決策がある（リンキングの誤判定を確かめるため）", () => {
    const linkedIds = new Set(
      transitDataset.goldLinks.map((link) => link.statementId)
    );
    expect(transitDataset.statements.some((s) => !linkedIds.has(s.id))).toBe(
      true
    );
  });
});
