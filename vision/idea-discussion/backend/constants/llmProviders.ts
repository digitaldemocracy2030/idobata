/**
 * LLM・埋め込みの接続先の種類と、モデルの段（Issue #552）
 *
 * 目的: 管理画面で選べる接続先の種類と、ステージが使うモデルの段を一か所で定義する。
 * 注意: 値は DB（SystemConfig）と API にそのまま入るので、変えるときは保存済みの値の移行が要る。
 */

/**
 * 接続先の種類
 * - openrouter: OpenRouter（既定。利用状況・上限の表示はこの種類のときだけ）
 * - openai-compatible: OpenAI の API、LiteLLM・組織の LLM ゲートウェイ、vLLM・Ollama など
 * - azure-openai: Azure OpenAI の v1 API（リソースの URL から /openai/v1 を作る。モデル名にはデプロイ名を入れる）
 */
export const LLM_PROVIDER_KINDS = [
  "openrouter",
  "openai-compatible",
  "azure-openai",
] as const;

/** 接続先の種類 */
export type LlmProviderKind = (typeof LLM_PROVIDER_KINDS)[number];

/**
 * モデルの段（v1.0 の LLM_MODEL・LLM_PRO_MODEL・LLM_VISUAL_MODEL に当たる）
 * - standard: 対話・論点の生成など、多くのステージ
 * - pro: 抽出・紐付けの判定など、精度が要るステージ
 * - visual: ビジュアルレポート（HTML の生成）
 */
export const LLM_MODEL_TIERS = ["standard", "pro", "visual"] as const;

/** モデルの段 */
export type LlmModelTier = (typeof LLM_MODEL_TIERS)[number];

/** 値が接続先の種類のどれかか */
export const isLlmProviderKind = (value: unknown): value is LlmProviderKind =>
  typeof value === "string" &&
  (LLM_PROVIDER_KINDS as readonly string[]).includes(value);
