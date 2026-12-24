/**
 * OpenRouter で使える埋め込みのモデル
 *
 * 目的: 「システム設定」と「埋め込み生成」の画面で、同じ選択肢を出す。
 * 注意: バックエンドの constants/pipelineStages.ts の ALLOWED_EMBEDDING_MODELS・DEFAULT_EMBEDDING_MODEL と揃える。
 */

/** テーマでもシステム設定でも選ばないときのモデル */
export const DEFAULT_EMBEDDING_MODEL = "openai/text-embedding-3-small";

/** OpenRouter 経由で利用可能な Embedding モデル一覧 */
export const AVAILABLE_EMBEDDING_MODELS: {
  group: string;
  models: { value: string; label: string }[];
}[] = [
  {
    group: "OpenAI",
    models: [
      {
        value: "openai/text-embedding-3-small",
        label: "Text Embedding 3 Small ($0.02/M)",
      },
      {
        value: "openai/text-embedding-3-large",
        label: "Text Embedding 3 Large ($0.13/M)",
      },
    ],
  },
  {
    group: "Google",
    models: [
      {
        value: "google/gemini-embedding-001",
        label: "Gemini Embedding 001 ($0.15/M)",
      },
    ],
  },
  {
    group: "Qwen",
    models: [
      {
        value: "qwen/qwen3-embedding-8b",
        label: "Qwen3 Embedding 8B ($0.01/M)",
      },
    ],
  },
];

/** OpenRouter で使える埋め込みのモデルか */
export const isAvailableEmbeddingModel = (model: string): boolean =>
  AVAILABLE_EMBEDDING_MODELS.some((group) =>
    group.models.some(({ value }) => value === model)
  );
