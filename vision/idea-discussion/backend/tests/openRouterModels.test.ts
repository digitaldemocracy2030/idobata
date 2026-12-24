/**
 * OpenRouter のモデルの一覧の整形と、推奨の一覧のテスト（Issue #568）
 *
 * 目的: 500 件近い一覧から、いどばたの処理に使える候補と推奨を選び出せることを検証する。
 * 前提: 入力は OpenRouter の GET /models の応答の形（必要な欄だけ）。
 */
import { describe, expect, test } from "vitest";
import { PIPELINE_STAGES } from "../constants/pipelineStages.js";
import { RECOMMENDED_OPENROUTER_MODELS } from "../constants/recommendedModels.js";
import { describeOpenRouterModels } from "../services/openRouterModels.js";

/** 文章だけを出力し、JSON 形式の応答に対応するモデル */
const textModel = {
  id: "google/gemini-3.8-flash",
  name: "Google: Gemini 3.8 Flash",
  context_length: 1048576,
  architecture: { output_modalities: ["text"] },
  pricing: { prompt: "0.000000825", completion: "0.000004125" },
  supported_parameters: ["response_format", "temperature"],
  expiration_date: null,
};

describe("describeOpenRouterModels", () => {
  test("名前・100万トークンあたりの単価・コンテキスト長・終了日を取り出す", () => {
    const { details } = describeOpenRouterModels([
      { ...textModel, expiration_date: "2027-01-28" },
    ]);

    expect(details[textModel.id]).toEqual({
      name: "Google: Gemini 3.8 Flash",
      inputUsdPerMillionTokens: 0.825,
      outputUsdPerMillionTokens: 4.125,
      contextLength: 1048576,
      expirationDate: "2027-01-28",
      isCandidate: true,
    });
  });

  test.each([
    [
      "画像も出力する",
      { architecture: { output_modalities: ["text", "image"] } },
    ],
    ["JSON 形式の応答に対応しない", { supported_parameters: ["temperature"] }],
    ["派生版（:batch）", { id: "google/gemini-3.8-flash:batch" }],
    ["必要な欄が無い", { architecture: undefined }],
  ])("%s モデルは、候補にしない", (_name, override) => {
    const model = { ...textModel, ...override };
    expect(
      describeOpenRouterModels([model]).details[model.id].isCandidate
    ).toBe(false);
  });

  test("単価が決まっていない（負の値・数値でない）モデルは、単価を null にする", () => {
    const { details } = describeOpenRouterModels([
      { ...textModel, pricing: { prompt: "-1", completion: "不明" } },
    ]);
    expect(details[textModel.id]).toMatchObject({
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
    });
  });

  test("空の単価は無料（0）とみなさず、null にする。0 は無料として残す", () => {
    const { details } = describeOpenRouterModels([
      { ...textModel, pricing: { prompt: " ", completion: "0" } },
    ]);
    expect(details[textModel.id]).toMatchObject({
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: 0,
    });
  });

  test("推奨は、一覧に今あるモデルだけにする（提供が終わったモデルを薦めない）", () => {
    const { recommended } = describeOpenRouterModels([textModel]);
    expect(recommended.map(({ id }) => id)).toEqual([textModel.id]);
  });
});

describe("推奨と候補の条件", () => {
  test("候補の条件を満たさなくなったモデルは、推奨にも出さない", () => {
    const { recommended } = describeOpenRouterModels([
      { ...textModel, supported_parameters: ["temperature"] },
    ]);
    expect(recommended).toEqual([]);
  });
});

describe("推奨の一覧", () => {
  const recommendedIds: string[] = RECOMMENDED_OPENROUTER_MODELS.map(
    ({ id }) => id
  );

  test.each([...new Set(PIPELINE_STAGES.map((s) => s.defaultModel))])(
    "処理の既定のモデル %s を含む",
    (model) => {
      expect(recommendedIds).toContain(model);
    }
  );

  test("プレビュー版と重複を含まない", () => {
    expect(recommendedIds.filter((id) => /preview/i.test(id))).toEqual([]);
    expect(new Set(recommendedIds).size).toBe(recommendedIds.length);
  });
});
