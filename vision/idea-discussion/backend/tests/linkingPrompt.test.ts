/**
 * リンキング判定（課題・解決策と重要論点の関連づけ）の既定プロンプトのテスト
 *
 * 目的: issue #263 のうち、次の指示がプロンプトにあることを検証する。
 *       - 同じテーマについての意見というだけでは、関連ありとしない
 *       - 関連なしとする例を示す
 *       - 関連度（relevanceScore）が、紐付けを使う基準（MIN_QUESTION_LINK_RELEVANCE_SCORE）未満なら、
 *         関連なし（is_relevant: false）とする。基準の値は定数と同じであること
 *       - 例の質問に、今は作らない「〜は望ましいだろうか？」型を使わない
 * 前提: LLM の実際の判定は、このテストでは確かめない（LLM を呼ばない）。
 *       実際の判定は、PR に記した手順で、架空の組み合わせを使って確かめる。
 */
import { describe, expect, test } from "vitest";
import { getPipelineStageById } from "../constants/pipelineStages.js";
import { MIN_QUESTION_LINK_RELEVANCE_SCORE } from "../constants/questionLinkRelevance.js";

const linkingPrompt = (): string => {
  const stage = getPipelineStageById("linking");
  if (!stage) throw new Error("リンキング判定のステージが定義されていません");
  return stage.defaultPrompt;
};

describe("リンキング判定の既定プロンプト", () => {
  test("同じテーマについての意見というだけでは、関連ありとしないよう指示すること", () => {
    expect(linkingPrompt()).toContain(
      "質問と同じテーマ・分野についての意見だが、質問の問いには答えていない"
    );
  });

  test("関連なしとする例を示すこと", () => {
    expect(linkingPrompt()).toContain("関連なしの例");
  });

  test("関連度が紐付けを使う基準未満なら、is_relevant を false にするよう指示すること", () => {
    expect(linkingPrompt()).toContain(
      `relevanceScore が ${MIN_QUESTION_LINK_RELEVANCE_SCORE} 未満の場合は、is_relevant を false にする`
    );
  });

  test("例の質問に、今は作らない「〜は望ましいだろうか？」型を使わないこと", () => {
    // 前提: 例は判定のしかたを示すもので、論点の型を示すものではない。作らなくなった型を例に残さない
    expect(linkingPrompt()).not.toContain("望ましいだろうか");
  });
});
