/**
 * metrics のテスト
 *
 * 目的: 候補モデルの出力を自動で採点する関数が、要件どおりに数えることを確かめる。
 */
import { describe, expect, it } from "vitest";
import type { EvalDataset } from "./dataset/types.js";
import type { LlmCallRecord } from "./llmCallRecorder.js";
import {
  checkGeneratedQuestions,
  countSentences,
  scoreLinking,
  summarizeCalls,
} from "./metrics.js";

/** 論点2件・課題2件・解決策1件の小さなデータセット */
const dataset: EvalDataset = {
  id: "metrics-test",
  theme: { title: "架空の町のごみ出し", description: "ごみ出しの負担" },
  chatThreads: [],
  importedItems: [],
  statements: [
    {
      id: "p-1",
      type: "problem",
      statement: "夜勤の住民は回収に間に合わない。",
    },
    { id: "p-2", type: "problem", statement: "駅前の駐輪場の料金が高い。" },
    { id: "s-1", type: "solution", statement: "夜間に出せる集積所を設ける。" },
  ],
  questions: [
    {
      id: "q-1",
      questionText: "誰もが無理なくごみを出せるようにするには？",
      tagLine: "ごみ出しの負担",
      tags: ["ごみ"],
    },
    {
      id: "q-2",
      questionText: "分別を分かりやすくするには？",
      tagLine: "分別",
      tags: ["分別"],
    },
  ],
  goldLinks: [
    { questionId: "q-1", statementId: "p-1", linkType: "prompts_question" },
    { questionId: "q-1", statementId: "s-1", linkType: "answers_question" },
  ],
};

describe("scoreLinking", () => {
  it("保存された紐付けと、関連度 0.8 以上で使われる紐付けの両方について、正解との一致を数える", () => {
    // 前提: p-1 は正しく紐付け（関連度 0.9）、s-1 は紐付けたが関連度 0.5、
    //       p-2 は正解にない誤った紐付け（関連度 0.85）
    const result = scoreLinking(dataset, [
      {
        questionId: "q-1",
        statementId: "p-1",
        linkType: "prompts_question",
        relevanceScore: 0.9,
      },
      {
        questionId: "q-1",
        statementId: "s-1",
        linkType: "answers_question",
        relevanceScore: 0.5,
      },
      {
        questionId: "q-2",
        statementId: "p-2",
        linkType: "prompts_question",
        relevanceScore: 0.85,
      },
    ]);

    // 保存された紐付け: 正解2件のうち2件を当て、誤りが1件
    expect(result.saved).toEqual(
      expect.objectContaining({
        truePositives: 2,
        falsePositives: 1,
        falseNegatives: 0,
        precision: 2 / 3,
        recall: 1,
      })
    );
    // 使われる紐付け: s-1 は関連度が足りず落ちる
    expect(result.used).toEqual(
      expect.objectContaining({
        truePositives: 1,
        falsePositives: 1,
        falseNegatives: 1,
        precision: 1 / 2,
        recall: 1 / 2,
      })
    );
    expect(result.used.f1).toBeCloseTo(0.5);
    expect(result.used.falsePositivePairs).toEqual(["q-2 × p-2"]);
    expect(result.used.falseNegativePairs).toEqual(["q-1 × s-1"]);
  });

  it("紐付けが1件もない場合は、適合率を null にする（0 で割らない）", () => {
    const result = scoreLinking(dataset, []);

    expect(result.saved.precision).toBeNull();
    expect(result.saved.recall).toBe(0);
    expect(result.saved.f1).toBeNull();
  });

  it("正解と組み合わせは合っているが、紐付けの種類が違うものを数える", () => {
    const result = scoreLinking(dataset, [
      {
        questionId: "q-1",
        statementId: "p-1",
        linkType: "answers_question",
        relevanceScore: 0.9,
      },
    ]);

    expect(result.saved.truePositives).toBe(1);
    expect(result.saved.linkTypeMismatches).toBe(1);
  });
});

describe("checkGeneratedQuestions", () => {
  /** 50〜100文字の、決まりを守った論点を作る */
  const validQuestion = {
    question:
      "夜勤の住民が朝の回収に間に合わず、ごみを出せないでいる今、誰もが自分の生活の時間に合わせて無理なくごみを出せるようにするには、どうすればよいだろうか？",
    tagLine: "誰もが無理なく出せるごみ出し",
    tags: ["ごみ出し", "夜勤"],
  };

  it.each([1, 6])(
    "%i件がすべて決まりを守っていれば、問題を返さない",
    (count) => {
      const result = checkGeneratedQuestions(Array(count).fill(validQuestion));

      expect(result).toEqual({ count, issues: [] });
    }
  );

  it.each([0, 7])("%i件なら、件数が範囲外だと挙げる", (count) => {
    const result = checkGeneratedQuestions(Array(count).fill(validQuestion));

    expect(result.issues).toEqual([
      `論点の件数が 1〜6 件の範囲外です（${count}件）`,
    ]);
  });

  it("文字数・タグの長さの決まりから外れたものを挙げる", () => {
    const result = checkGeneratedQuestions([
      validQuestion,
      { ...validQuestion, question: "短すぎる論点？" },
      { ...validQuestion, tags: ["ごみ", "とても長すぎるタグです"] },
    ]);

    expect(result.count).toBe(3);
    expect(result.issues).toEqual([
      "2件目: 論点の文字数が 50〜100 文字の範囲外です（7文字）",
      "3件目: タグの文字数が 2〜7 文字の範囲外です（とても長すぎるタグです）",
    ]);
  });
});

describe("countSentences", () => {
  it("「？！」のように続いた記号は、1つの文の終わりとして数える", () => {
    expect(
      countSentences(
        "本当ですか？！そうですね。確認します。ありがとうございます。"
      )
    ).toBe(4);
  });

  it("句点・感嘆符・疑問符で終わる文を数える", () => {
    expect(
      countSentences(
        "それは大変ですね。どのくらい待ちましたか？教えてください！"
      )
    ).toBe(3);
  });

  it("句点で終わらない最後の文も1文として数える", () => {
    expect(countSentences("ありがとうございます。続きを聞かせてください")).toBe(
      2
    );
  });

  it("空白や改行だけの部分は文として数えない", () => {
    expect(countSentences("大変ですね。\n\n  ")).toBe(1);
  });
});

describe("summarizeCalls", () => {
  /** 記録を1件作る（指定しない項目は成功した呼び出しの値） */
  function buildRecord(overrides: Partial<LlmCallRecord>): LlmCallRecord {
    return {
      label: "report/google-gemini-4-hydrogen/1",
      model: "google/gemini-4-hydrogen",
      status: "ok",
      httpStatus: null,
      promptTokens: 1000,
      completionTokens: 200,
      costUsd: 0.003,
      durationMs: 1500,
      ...overrides,
    };
  }

  it("対象モデルの呼び出しの件数・トークン数・費用を合計し、止めた呼び出しは別に数える", () => {
    const summary = summarizeCalls("google/gemini-4-hydrogen", [
      buildRecord({}),
      buildRecord({ promptTokens: 500, completionTokens: 100, costUsd: 0.001 }),
      buildRecord({
        status: "error",
        httpStatus: 429,
        promptTokens: null,
        completionTokens: null,
        costUsd: null,
      }),
      buildRecord({ model: "model-eval/blocked", status: "blocked" }),
    ]);

    expect(summary).toEqual({
      calls: 3,
      errors: 1,
      blocked: 1,
      unexpectedModelCalls: 0,
      promptTokens: 1500,
      completionTokens: 300,
      costUsd: 0.004,
      callsWithoutCost: 0,
    });
  });

  it("対象と違うモデルへの呼び出しを数える（設定の誤りに気づくため）", () => {
    const summary = summarizeCalls("google/gemini-4-hydrogen", [
      buildRecord({ model: "google/gemini-3.1-pro-preview" }),
    ]);

    expect(summary.unexpectedModelCalls).toBe(1);
  });

  it("成功したのに費用が分からない呼び出しを数える（費用の合計が小さく見えるのを防ぐ）", () => {
    const summary = summarizeCalls("google/gemini-4-hydrogen", [
      buildRecord({ costUsd: null }),
    ]);

    expect(summary.callsWithoutCost).toBe(1);
    expect(summary.costUsd).toBe(0);
  });
});
