/**
 * 重要論点の状態（下書き・公開中・取り下げ）に関する定数と判定
 *
 * 目的: 生成した重要論点を管理者が確認して公開し、公開後は削除せずに取り下げる仕組み（issue #272）の
 *       規則を1か所にまとめる。操作は services/questionSetService.ts にある（issue #293, #593）。
 * 仕様:
 *   - draft: 生成したばかりの論点。参加者には見せず、管理者は1件ずつ、またはまとめて公開・破棄できる
 *   - published: 公開中の論点。参加者が会話・「気になる」でき、削除はできない。
 *                管理者は、理由を書いて取り下げられる
 *   - withdrawn: 管理者が取り下げた論点。新しい会話・「気になる」・レポート類の生成・集計の対象から外す。
 *                論点と、ひもづくデータ・取り下げの記録（理由・日時・管理者）は残す。
 *                参加者には、理由・日付とともに読むだけの形で必ず見せる。選んだことが見えるようにするため（Issue #593）
 *   - 状態を持たない既存の論点（この仕組みより前に生成したもの）は、公開中として扱う
 * 注意: DB に依存しない判定だけを置く（ルーター・ミドルウェアから、モデルを読み込まずに使えるようにする）。
 */
import type { IQuestionWithdrawal, ISharpQuestion } from "../types/index.js";

/** 重要論点の状態の一覧 */
export const QUESTION_STATUSES = ["draft", "published", "withdrawn"] as const;

/** 重要論点の状態 */
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

/** 取り下げの理由の最大文字数 */
export const MAX_WITHDRAWAL_REASON_LENGTH = 500;

/** 参加者が新しく関われない状態（下書き・取り下げ） */
const INACTIVE_QUESTION_STATUSES: readonly QuestionStatus[] = [
  "draft",
  "withdrawn",
];

/**
 * 受け付け中（公開中）の重要論点の検索条件
 *
 * 注意: 状態を持たない既存の論点も含めるため、「下書き・取り下げのどちらでもない」ことを条件にする。
 *       参加者向けの検索・集計では、テーマ ID などの条件にこの条件を足して使う。
 */
export const activeQuestionCondition = {
  status: { $nin: INACTIVE_QUESTION_STATUSES },
} as const;

/**
 * 受け付け中（公開中）の重要論点かを判定する
 *
 * @param question - 判定する論点（状態だけを持てばよい）
 * @returns 下書きでも取り下げでもなければ true（状態を持たない既存の論点も true）
 */
export const isActiveQuestion = (
  question: Pick<ISharpQuestion, "status">
): boolean =>
  question.status === undefined ||
  !INACTIVE_QUESTION_STATUSES.includes(question.status);

/**
 * 論点を、参加者向けの個別の API（論点の詳細・イラストまとめ）で返してよいかを判定する
 *
 * @param question - 判定する論点（状態だけを持てばよい）
 * @returns 下書きでなければ true（取り下げた論点は、読むだけの形で必ず見せる。Issue #593）
 */
export const isQuestionShownToParticipants = (
  question: Pick<ISharpQuestion, "status">
): boolean => question.status !== "draft";

/**
 * 取り下げの記録のうち、参加者に見せてよい部分（理由・日時）だけを取り出す
 *
 * 注意: 取り下げた管理者（withdrawnBy）は参加者に見せない。
 */
export const toParticipantWithdrawal = (
  withdrawal: IQuestionWithdrawal
): Pick<IQuestionWithdrawal, "reason" | "withdrawnAt"> => ({
  reason: withdrawal.reason,
  withdrawnAt: withdrawal.withdrawnAt,
});

/**
 * 論点の状態を、状態を持たない既存の論点も含めて確定する
 *
 * 目的: エクスポート・インポートでファイルに書く・読む状態を、必ずいずれかに決める。
 * @param status - 論点が持つ状態（既存の論点では undefined）
 * @returns 状態があればその状態、無ければ公開中
 */
export const resolveQuestionStatus = (
  status: QuestionStatus | undefined
): QuestionStatus => status ?? "published";
