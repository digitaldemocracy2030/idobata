/**
 * AI が抽出した意見（課題・解決策）を、いつ参加者に見せるか（Issue #512 の第 2 段階）
 *
 * 目的: テーマごとに選べる公開のしかたと、選んでいないテーマの既定値を1か所にまとめる。
 * 内容:
 *   - automatic: 抽出したらすぐに見せる
 *   - after_review: 管理者が確かめるまで「確認待ち」（constants/opinionVisibility.ts の pending）にする
 * 注意: 選んでいないテーマ（項目が無い既存のテーマ）は automatic として扱う。
 *       after_review に変えても、すでに公開した意見は公開のまま。automatic に戻しても、確認待ちの意見は公開しない。
 */

/** テーマで選べる公開のしかた */
export const OPINION_PUBLICATION_MODES = ["automatic", "after_review"] as const;

/** 公開のしかた */
export type OpinionPublicationMode = (typeof OPINION_PUBLICATION_MODES)[number];

/** 値が公開のしかたのいずれかかを判定する */
export const isOpinionPublicationMode = (
  value: unknown
): value is OpinionPublicationMode =>
  OPINION_PUBLICATION_MODES.some((mode) => mode === value);
