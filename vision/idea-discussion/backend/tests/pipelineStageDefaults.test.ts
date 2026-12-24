/**
 * パイプラインの既定モデルのテスト
 *
 * 目的: 既定モデルに、提供が終わりうるプレビュー版を使わないことを確かめる（issue #268）。
 *       ステージを個別に設定していないテーマは既定モデルを使うため、
 *       プレビュー版の提供が終わると、そのテーマの AI 処理がすべて失敗する。
 */
import { describe, expect, it } from "vitest";
import { LLM_MODEL_TIERS } from "../constants/llmProviders.js";
import { PIPELINE_STAGES } from "../constants/pipelineStages.js";
import { THEME_DRAFT_MODEL } from "../constants/themeDraft.js";

/** OpenRouter のプレビュー版のモデル ID の末尾 */
const PREVIEW_SUFFIX = "-preview";

/**
 * モデル ID がプレビュー版かを判定する
 *
 * OpenRouter のモデル ID には「:nitro」などの接尾辞を付けられるため、外してから判定する。
 */
function isPreviewModel(modelId: string): boolean {
  const [baseModelId] = modelId.split(":");
  return baseModelId.endsWith(PREVIEW_SUFFIX);
}

describe("パイプラインの既定モデル", () => {
  it.each(PIPELINE_STAGES.map((stage) => [stage.id, stage.defaultModel]))(
    "%s の既定モデル（%s）はプレビュー版ではない",
    (_stageId, defaultModel) => {
      expect(isPreviewModel(defaultModel)).toBe(false);
    }
  );

  it("接尾辞の付いたプレビュー版もプレビュー版と判定する（判定そのものの確認）", () => {
    expect(isPreviewModel("google/gemini-3.1-pro-preview:nitro")).toBe(true);
    expect(isPreviewModel("google/gemini-3.8-flash:nitro")).toBe(false);
  });

  it("テーマの下書きを作るモデルはプレビュー版ではない", () => {
    expect(isPreviewModel(THEME_DRAFT_MODEL)).toBe(false);
  });

  it.each(PIPELINE_STAGES.map((stage) => [stage.id, stage.tier]))(
    "%s はモデルの段（%s）を持つ（OpenRouter 以外の接続先で、段に登録したモデルを使うため。Issue #552）",
    (_stageId, tier) => {
      expect(LLM_MODEL_TIERS).toContain(tier);
    }
  );

  it("精度が要る抽出と紐付けは上位の段、ビジュアルレポートは図表の段、ほかは標準の段を使う", () => {
    // v1.0 の LLM_PRO_MODEL・LLM_VISUAL_MODEL と同じ分け方
    const tierOf = Object.fromEntries(
      PIPELINE_STAGES.map((stage) => [stage.id, stage.tier])
    );
    expect(tierOf).toMatchObject({
      extraction_chat: "pro",
      extraction_import: "pro",
      linking: "pro",
      visual_report: "visual",
      chat: "standard",
      question_generation: "standard",
      report: "standard",
    });
  });
});
