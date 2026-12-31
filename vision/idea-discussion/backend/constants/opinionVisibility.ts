/**
 * 意見（課題・解決策）を参加者に見せるかどうかの定数と判定（Issue #512）
 *
 * 目的: 個人情報や中傷が入った意見を、管理者が1件ずつ非公開にし、元に戻せるようにする規則を1か所にまとめる。
 *       操作は services/opinionHidingService.ts にある。
 * 仕様:
 *   - public: 参加者に見せる。visibility を持たない既存の意見も public として扱う
 *   - hidden: 管理者が非公開にした意見。文は DB に残し、管理者だけが見られ、元に戻せる。
 *             参加者には、テーマのページで件数と理由の区分だけを見せる。文・ID・日時・管理者は見せない。
 *             AI への入力（重要論点・レポート類・チャットの参考意見など）にも使わない
 *   - pending: 管理者の確認を待つ意見。公開のしかた（constants/opinionPublicationModes.ts）が after_review の
 *             テーマで抽出した意見がなる。参加者に見せず、AI への入力にも使わない（操作は services/opinionReviewService.ts）
 *   - 非公開の意見を材料にした生成物は、作り直すまで参加者に見せない（services/opinionOutputs.ts）
 * 注意: 参加者に返す・AI に渡す意見を読む箇所では、必ずこのファイルの条件か判定を使う。
 *       「hidden でない」ではなく「参加者に見せる」を条件にする。状態を足したときに、漏れる側に倒れないようにするため。
 */

/** 意見の公開の状態の一覧 */
export const OPINION_VISIBILITIES = ["public", "hidden", "pending"] as const;

/** 意見の公開の状態 */
export type OpinionVisibility = (typeof OPINION_VISIBILITIES)[number];

/**
 * 非公開にする理由の区分の一覧
 *
 * 個人情報 / 中傷 / 本人の希望 / その他。自由記述は受け付けない（参加者に件数とともに見せるため）
 */
export const OPINION_HIDING_REASONS = [
  "personal_info",
  "defamation",
  "author_request",
  "other",
] as const;

/** 非公開にする理由の区分 */
export type OpinionHidingReason = (typeof OPINION_HIDING_REASONS)[number];

/** 値が、非公開にする理由の区分として正しいかを判定する */
export const isOpinionHidingReason = (
  value: unknown
): value is OpinionHidingReason =>
  OPINION_HIDING_REASONS.some((reason) => reason === value);

/** 参加者に見せる状態。null は、visibility を持たない既存の意見に当たる */
const SHOWN_VISIBILITIES = ["public", null] as const;

/** 参加者に見せる意見の検索条件。テーマ ID などの条件に足して使う */
export const shownOpinionCondition = {
  visibility: { $in: [...SHOWN_VISIBILITIES] },
};

/** 参加者に見せない意見の検索条件（shownOpinionCondition の逆） */
export const notShownOpinionCondition = {
  visibility: { $nin: [...SHOWN_VISIBILITIES] },
};

/**
 * 取得済みの意見を、参加者に見せてよいかを判定する
 *
 * @param opinion - 判定する意見（公開の状態だけを持てばよい）
 */
export const isOpinionShownToParticipants = (opinion: {
  visibility?: OpinionVisibility | null;
}): boolean =>
  SHOWN_VISIBILITIES.some((shown) => shown === (opinion.visibility ?? null));

/** 意見の公開の状態を、状態を持たない既存の意見も含めて確定する */
export const resolveOpinionVisibility = (
  visibility: OpinionVisibility | null | undefined
): OpinionVisibility => visibility ?? "public";
