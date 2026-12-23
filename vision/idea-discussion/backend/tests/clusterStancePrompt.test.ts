/**
 * 立場の判定（cluster_stance）と、クラスタごとの論点づくり（question_generation_cluster）の既定プロンプトのテスト
 *
 * 目的: issue #277 のうち、プロンプトとコードがずれないことを検証する。
 *       - 立場の判定のプロンプトが、出力の形（CLUSTER_STANCE_SCHEMA）と同じ立場の値をすべて説明していること
 *       - 論点づくりのプロンプトが、ワーカーが依頼文で指定する形の名前（争点提示型・方向型）をすべて説明していること
 *       - 論点づくりのプロンプトが、「〜は望ましいだろうか？」の形を許す指示を含まないこと
 *         （重要論点は賛否を集める道具ではなく、参加者に考えを広げてもらう入口であるため）
 * 前提: LLM の実際の判定と文は、このテストでは確かめない（LLM を呼ばない）。
 */
import { describe, expect, test } from "vitest";
import { getPipelineStageById } from "../constants/pipelineStages.js";
import {
  QUESTION_FORM_NAMES,
  STANCE_LABELS,
} from "../services/clusterStance.js";

const defaultPromptOf = (stageId: string): string => {
  const stage = getPipelineStageById(stageId);
  if (!stage) throw new Error(`ステージ ${stageId} が定義されていません`);
  return stage.defaultPrompt;
};

describe("立場の判定の既定プロンプト", () => {
  test.each(STANCE_LABELS)("立場の値 %s を説明していること", (label) => {
    expect(defaultPromptOf("cluster_stance")).toContain(`${label}:`);
  });

  test("立場の判定は、クラスタごとの論点づくりより前のステージとして並ぶこと", () => {
    const stance = getPipelineStageById("cluster_stance");
    const questions = getPipelineStageById("question_generation_cluster");

    expect(stance?.order).toBeLessThan(questions?.order ?? 0);
  });
});

describe("クラスタごとの論点づくりの既定プロンプト", () => {
  test.each(Object.values(QUESTION_FORM_NAMES))(
    "ワーカーが指定する形の名前「%s」を説明していること",
    (formName) => {
      expect(defaultPromptOf("question_generation_cluster")).toContain(
        `${formName}:`
      );
    }
  );

  test("「〜は望ましいだろうか？」の形を許す指示を含まないこと", () => {
    expect(defaultPromptOf("question_generation_cluster")).not.toContain(
      "という形にしてよい"
    );
  });
});
