/**
 * 管理画面のモデルの選択欄で上に出す、OpenRouter の推奨のモデル（Issue #568）
 *
 * 目的: OpenRouter のモデルは 500 件近くあるため、いどばたの処理に向くものを先に見せる。
 * 注意: 名前・単価・提供終了日は変わるので書かない（OpenRouter の一覧から取る）。一覧から消えたモデルは画面に出ない。
 *       処理ごとの既定のモデル（pipelineStages.ts の defaultModel）は、必ず含める（テストで確かめている）。
 *       いつ無くなるか分からないプレビュー版は入れない。
 */

/** 推奨のモデル */
export interface RecommendedModel {
  /** OpenRouter のモデル ID */
  id: string;
  /** 向いている用途（画面に出す） */
  usage: string;
}

export const RECOMMENDED_OPENROUTER_MODELS: readonly RecommendedModel[] = [
  {
    id: "google/gemini-3.1-flash-lite",
    usage: "費用を抑えたいとき",
  },
  {
    id: "openai/gpt-6-luna",
    usage: "費用を抑えたいとき",
  },
  { id: "anthropic/claude-haiku-5.5", usage: "費用を抑えたいとき" },
  {
    id: "google/gemini-3.8-flash",
    usage: "費用と質のバランス",
  },
  { id: "openai/gpt-6.1-terra", usage: "費用と質のバランス" },
  { id: "google/gemini-4-hydrogen", usage: "費用と質のバランス" },
  { id: "anthropic/claude-sonnet-5.5", usage: "質を優先したいとき" },
  { id: "openai/gpt-6.2-sol", usage: "質を優先したいとき" },
  { id: "anthropic/claude-opus-5.5", usage: "質を優先したいとき" },
];
