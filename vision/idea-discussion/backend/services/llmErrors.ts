/**
 * LLM 呼び出しのエラー定義
 *
 * 目的: LLM（OpenRouter）呼び出しの失敗のうち、呼び出し元が分岐に使う種類をエラークラスとして定義する。
 * 注意: llmService.ts をモックするテストでも参照できるよう、llmService.ts とは別のモジュールに置く。
 */

/** OpenRouter が「APIキーの利用上限に到達」を表すときに返す HTTP ステータス */
const OPENROUTER_CREDIT_LIMIT_STATUS = 402;

/**
 * API の応答で、LLM の利用上限に到達したことを画面側に伝えるエラーコード
 * フロントエンドはこの値で「管理者にお問い合わせください」の案内に切り替える。
 */
export const AI_CREDIT_LIMIT_EXCEEDED_CODE = "AI_CREDIT_LIMIT_EXCEEDED";

/**
 * OpenRouter の APIキーの利用上限（Credit Limit）に到達したことを表すエラー
 * 上限は OpenRouter の管理画面で設定され、リセットされるまで LLM を呼び出せない。
 */
export class LlmCreditLimitExceededError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("OpenRouter の APIキーの利用上限に達しました。", options);
    this.name = "LlmCreditLimitExceededError";
  }
}

/**
 * OpenAI SDK が投げたエラーが、OpenRouter の利用上限到達（HTTP 402）かを判定する
 * @param error - OpenAI SDK の呼び出しで捕まえたエラー
 * @returns HTTP ステータスが 402 なら true
 */
export function isCreditLimitError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === OPENROUTER_CREDIT_LIMIT_STATUS
  );
}
