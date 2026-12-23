/**
 * .env の LLM・埋め込みの設定の扱い（Issue #552）
 *
 * 目的: 以前の版（v1.0）は、LLM と埋め込みの接続先・キー・モデルを .env で決めていた。
 *       この版では管理画面のシステム設定（DB）で決めるので、.env に残った設定の名前を管理画面に知らせる。
 * 注意: 値（URL やキー）は返さない。名前だけを返す。
 */

/** 以前の版が LLM・埋め込みの設定に使っていた環境変数の名前 */
export const LLM_ENV_NAMES = [
  "OPENROUTER_API_KEY",
  "LLM_BASE_URL",
  "LLM_API_KEY",
  "LLM_MODEL",
  "LLM_PRO_MODEL",
  "LLM_VISUAL_MODEL",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "EMBEDDING_MODEL",
] as const;

/**
 * 値が入っている LLM・埋め込みの環境変数の名前を返す
 * この版は、起動時に1回だけ取り込んだあとはこれらを読まないので、管理画面は「.env から消してよい」と案内する。
 * @param env - 環境変数（テストで差し替えるために受け取る）
 */
export function listSetLlmEnvNames(
  env: NodeJS.ProcessEnv = process.env
): string[] {
  return LLM_ENV_NAMES.filter((name) => Boolean(env[name]?.trim()));
}
