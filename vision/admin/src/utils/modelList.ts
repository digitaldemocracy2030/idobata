/**
 * 接続先のモデルの一覧（Issue #568）
 *
 * 目的: モデルの選択欄に出す候補を、接続先の種類に合わせて選び、検索する。
 * 注意: 単価・提供終了日・推奨があるのは OpenRouter だけである（バックエンドの openRouterModels.ts が作る）。
 *       Azure OpenAI の一覧はデプロイ名とは限らないため、候補にも「一覧に無い」の判定にも使わない。
 */
import type {
  LlmProviderKind,
  ProviderModelDetail,
  ProviderModels,
} from "../services/api/types";

/** モデルの一覧の取得の結果 */
export type ModelListResult =
  | { kind: "idle" }
  | { kind: "loading" }
  | ({ kind: "loaded" } & ProviderModels)
  | { kind: "failed"; message: string };

/** 一度に出す候補の上限。多すぎると探せないので、検索で絞ってもらう */
const MAX_SHOWN_MODELS = 50;

/** 埋め込みのモデルの名前によく含まれる語（一覧の API は、モデルの種類を返さない接続先が多いため名前で見分ける） */
const EMBEDDING_MODEL_NAME = /embed|voyage|bge-|gte-|\be5-|minilm/i;

/** 選んだモデルの情報。分からなければ undefined */
export const findModelDetail = (
  list: ModelListResult,
  modelId: string
): ProviderModelDetail | undefined =>
  // 入力中の「constructor」などで、オブジェクトが元から持つ値を返さないよう、一覧にあるかを先に確かめる
  list.kind === "loaded" && list.models.includes(modelId)
    ? list.details?.[modelId]
    : undefined;

/** 一覧のうち、LLM のモデルの候補 */
const llmCandidates = ({ models, details }: ProviderModels): string[] =>
  models.filter((model) =>
    details ? details[model]?.isCandidate : !EMBEDDING_MODEL_NAME.test(model)
  );

/** 一覧のうち、埋め込みのモデルの候補。名前で見分けられなければすべてを出す */
const embeddingCandidates = ({ models }: ProviderModels): string[] => {
  const matched = models.filter((model) => EMBEDDING_MODEL_NAME.test(model));
  return matched.length > 0 ? matched : models;
};

/** 選択欄に出す候補 */
export interface ModelSuggestions {
  recommended: { id: string; usage: string }[];
  others: string[];
  /** 出していない候補の数 */
  hiddenCount: number;
}

/**
 * 検索語に合う候補を選ぶ
 * 推奨があるとき（OpenRouter）は、検索語を入れるまで推奨だけを出す
 */
export const suggestModels = (
  list: ModelListResult,
  target: "llm" | "embedding",
  query: string
): ModelSuggestions => {
  if (list.kind !== "loaded") {
    return { recommended: [], others: [], hiddenCount: 0 };
  }
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (id: string): boolean => {
    const text = `${id} ${list.details?.[id]?.name ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const recommended = (target === "llm" ? (list.recommended ?? []) : []).filter(
    ({ id }) => matches(id)
  );
  const recommendedIds = new Set(recommended.map(({ id }) => id));
  const others = (
    target === "llm" ? llmCandidates(list) : embeddingCandidates(list)
  ).filter((id) => !recommendedIds.has(id) && matches(id));
  const shown =
    recommended.length > 0 && words.length === 0
      ? []
      : others.slice(0, MAX_SHOWN_MODELS);
  return {
    recommended,
    others: shown,
    hiddenCount: others.length - shown.length,
  };
};

/** 接続先の一覧に無いモデルか（一覧で確かめられないときは false） */
export const isMissingFromList = (
  list: ModelListResult,
  providerKind: LlmProviderKind | null,
  modelId: string
): boolean => {
  if (list.kind !== "loaded" || list.models.length === 0) return false;
  if (providerKind === null || providerKind === "azure-openai") return false;
  if (list.models.includes(modelId)) return false;
  // OpenRouter の派生版（:nitro など）は一覧に載らないものがあるので、元のモデルがあればよい
  return !(
    providerKind === "openrouter" &&
    list.models.includes(modelId.replace(/:[^:/]*$/, ""))
  );
};

/** 単価を表示用の文字列にする（例: 2 → "$2"、1.5 → "$1.50"、0.825 → "$0.825"） */
const formatUsd = (value: number): string => {
  if (Number.isInteger(value)) return `$${value}`;
  const twoDecimals = value.toFixed(2);
  return Number(twoDecimals) === value ? `$${twoDecimals}` : `$${value}`;
};

/** 単価の表示。分からなければ null */
export const formatPricing = (
  detail: ProviderModelDetail | undefined
): string | null =>
  detail &&
  detail.inputUsdPerMillionTokens !== null &&
  detail.outputUsdPerMillionTokens !== null
    ? `入力 ${formatUsd(detail.inputUsdPerMillionTokens)}・出力 ${formatUsd(detail.outputUsdPerMillionTokens)}（100万トークンあたり）`
    : null;
