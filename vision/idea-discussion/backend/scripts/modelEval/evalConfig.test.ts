/**
 * evalConfig のテスト
 *
 * 目的: ステージごとの候補モデルが、現在の既定モデルを先頭に並ぶことを確かめる。
 */
import { describe, expect, it } from "vitest";
import { getPipelineStageById } from "../../constants/pipelineStages.js";
import {
  EVAL_STAGE_IDS,
  getCandidateModels,
  isEvalStageId,
} from "./evalConfig.js";

describe("getCandidateModels", () => {
  it.each(EVAL_STAGE_IDS)(
    "%s の候補は、現在の既定モデルを先頭にし、重複を含まない",
    (stageId) => {
      const candidates = getCandidateModels(stageId);

      expect(candidates[0]).toBe(getPipelineStageById(stageId)?.defaultModel);
      expect(new Set(candidates).size).toBe(candidates.length);
      // 既定モデルのほかに、比べる相手が少なくとも1つある
      expect(candidates.length).toBeGreaterThan(1);
    }
  );

  it("軽量ステージでは、さらに安いモデル（Haiku 5.5 / GPT-6 Luna）を候補に含める", () => {
    expect(getCandidateModels("linking")).toEqual(
      expect.arrayContaining([
        "anthropic/claude-haiku-5.5",
        "openai/gpt-6-luna",
      ])
    );
  });
});

describe("isEvalStageId", () => {
  it("検証するステージの ID だけを受け付ける", () => {
    expect(isEvalStageId("report")).toBe(true);
    // 参考資料がないため、ソースガイド生成は対象外
    expect(isEvalStageId("source_guide")).toBe(false);
    expect(isEvalStageId("reprot")).toBe(false);
  });
});
