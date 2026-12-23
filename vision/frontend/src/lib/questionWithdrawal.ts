/**
 * 重要論点の取り下げ（issue #272）の表示に使う共通の処理
 *
 * 目的: テーマ詳細の「管理者が取り下げた論点」と、取り下げた論点のページで、同じ形の日付を出す。
 * 注意: 参加者の端末のタイムゾーンによらず、日本時間の日付で表示する（テーマの運営が日本時間のため）。
 */

/**
 * 取り下げた日時を「2026年12月1日」の形の日付にする
 *
 * @param withdrawnAt - 取り下げた日時（ISO 8601 形式）
 * @returns 日本時間の日付
 */
export const formatWithdrawalDate = (withdrawnAt: string): string =>
  new Date(withdrawnAt).toLocaleDateString("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Tokyo",
  });
