/**
 * チャット送信失敗時に利用者へ表示する文言を決める
 *
 * 目的: バックエンドが AI の利用上限到達（エラーコード AI_CREDIT_LIMIT_EXCEEDED）を返したときは、
 *       利用者に管理者への問い合わせを案内する。回数制限（429）で断られたときは、待てば送れることを
 *       伝える（本家 PR #534 の積み直し）。待ちきれなかったときは、届いていることがあると伝える。それ以外の失敗では汎用の文言を表示する。
 * 注意: エラーコードの値はバックエンドの idea-discussion/backend/services/llmErrors.ts と揃える。
 */
import { ApiError, ApiErrorType } from "../api/apiError";

/** バックエンドが AI の利用上限到達を伝えるときのエラーコード */
const AI_CREDIT_LIMIT_EXCEEDED_CODE = "AI_CREDIT_LIMIT_EXCEEDED";

/** AI の利用上限に到達したときに表示する文言 */
const AI_UNAVAILABLE_MESSAGE =
  "現在AI機能を利用できません。管理者にお問い合わせください。";

/** 回数制限の HTTP ステータス */
const HTTP_STATUS_TOO_MANY_REQUESTS = 429;

/** 回数制限で断られ、サーバーが文言を返さなかったときの文言 */
const RATE_LIMITED_FALLBACK_MESSAGE =
  "送信が多すぎます。少し待ってから送ってください。";

/** 送信に失敗したときに表示する汎用の文言 */
const GENERIC_SEND_ERROR_MESSAGE = "メッセージの送信中にエラーが発生しました。";

/** AI の返事を待ちきれなかったときの文言。発言はサーバーに届いていて、後から返事が保存されることがある */
const TIMEOUT_MESSAGE =
  "AIの返事が時間内に届きませんでした。発言は届いていることがあるので、少し待ってからページを読み込み直して確かめてください。";

/**
 * 発言がサーバーに保存されていない失敗か（同じ文を送り直してよいか）
 * 注意: 待ちきれなかったときは、サーバーが処理を続けて発言と返事を保存することがある。送り直すと二重になる。
 * @param error - 送信 API が返したエラー
 */
export function isSafeToResend(error: unknown): boolean {
  return !(
    error instanceof ApiError && error.type === ApiErrorType.TIMEOUT_ERROR
  );
}

/**
 * API エラーの応答本文が、AI の利用上限到達のエラーコードを持つかを判定する
 * @param error - 送信 API が返した、または投げたエラー
 */
function isAiCreditLimitError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  const { data } = error;
  return (
    typeof data === "object" &&
    data !== null &&
    "code" in data &&
    data.code === AI_CREDIT_LIMIT_EXCEEDED_CODE
  );
}

/**
 * 回数制限で断られたときの文言を返す。回数制限でなければ undefined
 * バックエンドの回数制限は、本文の message に参加者向けの日本語の文言を入れて返す
 * （idea-discussion/backend/middleware/rateLimiters.ts）。
 * @param error - 送信 API が返した、または投げたエラー
 */
function rateLimitedMessage(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (error.statusCode !== HTTP_STATUS_TOO_MANY_REQUESTS) return undefined;
  const { data } = error;
  if (
    typeof data === "object" &&
    data !== null &&
    "message" in data &&
    typeof data.message === "string"
  ) {
    return data.message;
  }
  return RATE_LIMITED_FALLBACK_MESSAGE;
}

/**
 * チャット送信の失敗理由に応じて、利用者に表示する文言を返す
 * @param error - 送信 API が返した、または投げたエラー
 * @returns 利用上限到達なら管理者への問い合わせの案内、回数制限なら待つよう促す文言、
 *          待ちきれなかったときは読み込み直しの案内、それ以外は汎用のエラー文言
 */
export function getChatSendErrorMessage(error: unknown): string {
  if (isAiCreditLimitError(error)) return AI_UNAVAILABLE_MESSAGE;
  if (!isSafeToResend(error)) return TIMEOUT_MESSAGE;
  return rateLimitedMessage(error) ?? GENERIC_SEND_ERROR_MESSAGE;
}
