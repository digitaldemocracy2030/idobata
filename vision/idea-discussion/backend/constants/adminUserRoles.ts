/**
 * 管理者ユーザー（AdminUser）の役割の一覧
 *
 * 目的: AdminUser スキーマの enum・IAdminUser の型・ユーザー作成/更新 API の入力検証で
 *       同じ一覧を使うために1か所にまとめる。
 * 役割の意味:
 *   - admin: 管理画面のすべての操作ができる
 *   - editor: 管理画面にログインできる（管理系 API の多くは admin 必須のため、現状できることは少ない）
 *   - viewer: 利用者画面の閲覧用の共有アカウント。サイト設定でログイン必須にした利用者画面に入るためだけに使い、
 *             管理画面には入れない
 */
export const ADMIN_USER_ROLES = ["admin", "editor", "viewer"] as const;

/** 管理者ユーザーの役割 */
export type AdminUserRole = (typeof ADMIN_USER_ROLES)[number];

/**
 * 値を管理者ユーザーの役割として読み取る
 *
 * @param value - リクエストの本文などから受け取った値
 * @returns ADMIN_USER_ROLES のいずれかと一致すれば、その一覧の定数。一致しなければ undefined
 * 注意: 受け取った値そのものではなく一覧の定数を返す。DB のクエリにリクエストの値を
 *       直接渡さないようにするため（CodeQL の js/sql-injection 対策）。
 */
export const parseAdminUserRole = (value: unknown): AdminUserRole | undefined =>
  ADMIN_USER_ROLES.find((role) => role === value);
