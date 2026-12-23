/**
 * 重要論点の状態（下書き・公開中・取り下げ）に関する定数と判定
 *
 * 目的: 生成した重要論点を管理者が確認して公開し、公開後は削除せずに取り下げる仕組み（issue #272）の
 *       規則を1か所にまとめる。論点は1件ずつではなくセットとして操作する（issue #293、services/questionSetService.ts）。
 * 仕様:
 *   - draft: 生成したばかりの論点（下書きのセット）。参加者には見せず、管理者はまとめて公開・破棄できる
 *   - published: 公開中の論点（公開中のセット）。参加者が会話・「気になる」でき、削除はできない。
 *                下書きのセットをまとめて公開するときに、理由を書いてまとめて取り下げられる
 *   - withdrawn: 管理者が取り下げた論点。新しい会話・「気になる」・レポート類の生成・集計の対象から外す。
 *                論点と、ひもづくデータ・取り下げの記録（理由・日時・管理者）は残す。
 *                テーマの設定（showWithdrawnQuestions）が有効なら、参加者に読むだけの形で見せる
 *   - 状態を持たない既存の論点（この仕組みより前に生成したもの）は、公開中として扱う
 * 注意: DB に依存しない判定だけを置く（ルーター・ミドルウェアから、モデルを読み込まずに使えるようにする）。
 */
import type {
  IQuestionWithdrawal,
  ISharpQuestion,
  ITheme,
} from "../types/index.js";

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
 * 取り下げた論点を、テーマの設定に従って参加者に（読むだけの形で）見せるかを判定する
 *
 * @param question - 判定する論点（状態だけを持てばよい）
 * @param theme - 論点が属するテーマ（設定だけを持てばよい）。設定を持たない既存のテーマは見せる
 * @returns 取り下げた論点で、テーマが見せる設定なら true
 */
export const isShownWithdrawnQuestion = (
  question: Pick<ISharpQuestion, "status">,
  theme: Partial<Pick<ITheme, "showWithdrawnQuestions">>
): boolean =>
  question.status === "withdrawn" && theme.showWithdrawnQuestions !== false;

/**
 * 論点を、参加者向けの個別の API（論点の詳細・イラストまとめ）で返してよいかを判定する
 *
 * @param question - 判定する論点（状態だけを持てばよい）
 * @param theme - 論点が属するテーマ（設定だけを持てばよい）
 * @returns 受け付け中の論点か、テーマが見せる設定の取り下げた論点なら true（下書きは false）
 */
export const isQuestionShownToParticipants = (
  question: Pick<ISharpQuestion, "status">,
  theme: Partial<Pick<ITheme, "showWithdrawnQuestions">>
): boolean =>
  isActiveQuestion(question) || isShownWithdrawnQuestion(question, theme);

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
