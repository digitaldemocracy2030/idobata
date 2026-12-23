/**
 * チャット送信失敗時に利用者へ表示する文言を決める
 *
 * 目的: バックエンドが AI の利用上限到達（エラーコード AI_CREDIT_LIMIT_EXCEEDED）を返したときは、
 *       利用者に管理者への問い合わせを案内する。それ以外の失敗では汎用の文言を表示する。
 * 注意: エラーコードの値はバックエンドの idea-discussion/backend/services/llmErrors.ts と揃える。
 */
import { ApiError } from "../api/apiError";

/** バックエンドが AI の利用上限到達を伝えるときのエラーコード */
const AI_CREDIT_LIMIT_EXCEEDED_CODE = "AI_CREDIT_LIMIT_EXCEEDED";

/** AI の利用上限に到達したときに表示する文言 */
const AI_UNAVAILABLE_MESSAGE =
  "現在AI機能を利用できません。管理者にお問い合わせください。";

/** 送信に失敗したときに表示する汎用の文言 */
const GENERIC_SEND_ERROR_MESSAGE = "メッセージの送信中にエラーが発生しました。";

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
 * チャット送信の失敗理由に応じて、利用者に表示する文言を返す
 * @param error - 送信 API が返した、または投げたエラー
 * @returns 利用上限到達なら管理者への問い合わせの案内、それ以外は汎用のエラー文言
 */
export function getChatSendErrorMessage(error: unknown): string {
  return isAiCreditLimitError(error)
    ? AI_UNAVAILABLE_MESSAGE
    : GENERIC_SEND_ERROR_MESSAGE;
}
