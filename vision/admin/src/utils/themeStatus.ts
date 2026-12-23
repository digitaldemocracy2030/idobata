/**
 * テーマのステータスの表示名
 *
 * 管理画面でステータスを日本語で表示するときに使う。
 */
import type { ThemeStatus } from "../services/api/types";

export const THEME_STATUS_LABELS: Record<ThemeStatus, string> = {
  draft: "下書き",
  active: "公開中",
  closed: "終了",
  archived: "アーカイブ",
};
