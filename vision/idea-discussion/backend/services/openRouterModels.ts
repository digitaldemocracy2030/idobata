/**
 * OpenRouter のモデルの一覧の整形（Issue #568）
 *
 * 目的: GET /models の応答から、管理画面の選択欄に出す情報（名前・単価・終了日・候補にするか・推奨）を作る。
 * 注意: 応答の形は外部のサービスが決めるので、欄が無い・型が違うときは「分からない（null）」として扱い、
 *       一覧の表示は止めない。
 */
import {
  RECOMMENDED_OPENROUTER_MODELS,
  type RecommendedModel,
} from "../constants/recommendedModels.js";

/** 単価の表示の単位（OpenRouter は1トークンあたりの米ドルを返す） */
const TOKENS_PER_PRICE_UNIT = 1_000_000;

/** 浮動小数点の誤差（0.000000825 × 100万 など）を落とす小数の桁数 */
const PRICE_DECIMALS = 6;

/** 選択欄に出すモデルの情報 */
export interface ProviderModelDetail {
  name: string;
  /** 100万トークンあたりの単価（米ドル）。分からなければ null */
  inputUsdPerMillionTokens: number | null;
  outputUsdPerMillionTokens: number | null;
  contextLength: number | null;
  /** 提供終了の予定日（YYYY-MM-DD）。決まっていなければ null */
  expirationDate: string | null;
  /** 選択欄の候補に出すか。出さないモデルも、ID を手で入力すれば使える */
  isCandidate: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** 1トークンあたりの単価の文字列を、100万トークンあたりの数にする。負の値は「決まっていない」の印 */
const toUsdPerMillionTokens = (value: unknown): number | null => {
  const perToken =
    typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(perToken) || perToken < 0) return null;
  return Number((perToken * TOKENS_PER_PRICE_UNIT).toFixed(PRICE_DECIMALS));
};

/**
 * 候補にするか: 出力が文章だけで、JSON 形式の応答（多くの処理が使う response_format）に対応し、
 * 派生版（:batch・:free など）でないもの
 */
const isCandidate = (id: string, model: Record<string, unknown>): boolean => {
  const outputs = isRecord(model.architecture)
    ? model.architecture.output_modalities
    : undefined;
  return (
    !id.includes(":") &&
    Array.isArray(outputs) &&
    outputs.length === 1 &&
    outputs[0] === "text" &&
    Array.isArray(model.supported_parameters) &&
    model.supported_parameters.includes("response_format")
  );
};

/**
 * 一覧のモデルの情報と、一覧に今あって候補の条件を満たす推奨のモデルを返す
 * @param models - OpenRouter の GET /models の data
 */
export const describeOpenRouterModels = (
  models: readonly unknown[]
): {
  details: Record<string, ProviderModelDetail>;
  recommended: RecommendedModel[];
} => {
  const details = Object.fromEntries(
    models.flatMap((model): [string, ProviderModelDetail][] => {
      if (!isRecord(model) || typeof model.id !== "string") return [];
      const pricing = isRecord(model.pricing) ? model.pricing : {};
      return [
        [
          model.id,
          {
            name: typeof model.name === "string" ? model.name : model.id,
            inputUsdPerMillionTokens: toUsdPerMillionTokens(pricing.prompt),
            outputUsdPerMillionTokens: toUsdPerMillionTokens(
              pricing.completion
            ),
            contextLength:
              typeof model.context_length === "number"
                ? model.context_length
                : null,
            expirationDate:
              typeof model.expiration_date === "string"
                ? model.expiration_date
                : null,
            isCandidate: isCandidate(model.id, model),
          },
        ],
      ];
    })
  );
  return {
    details,
    recommended: RECOMMENDED_OPENROUTER_MODELS.filter(
      ({ id }) => Object.hasOwn(details, id) && details[id].isCandidate
    ),
  };
};
