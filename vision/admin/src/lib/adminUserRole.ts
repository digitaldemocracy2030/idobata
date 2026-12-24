/**
 * 管理者ユーザーの役割（admin / editor / viewer）の選択肢と表示名
 *
 * 目的: ユーザー追加・編集・一覧の各画面で、役割の値と表示名を1か所で定義する。
 * 注意: 値はバックエンドの AdminUser.role の enum と一致させる。
 */

/** 選べる役割。並び順はフォームの選択肢の順 */
export const ROLE_OPTIONS = [
  { value: "editor", label: "編集者（editor）" },
  { value: "admin", label: "管理者（admin）" },
  // 利用者画面をログイン必須にしたときに配る共有アカウント。管理画面には入れない
  { value: "viewer", label: "利用者画面の閲覧用（viewer）" },
] as const;

export type Role = (typeof ROLE_OPTIONS)[number]["value"];

/** 文字列が選べる役割かどうかを判定する */
export const isRole = (value: string): value is Role =>
  ROLE_OPTIONS.some((option) => option.value === value);

/**
 * 役割の表示名を返す。
 * API が想定外の値を返した場合は、値をそのまま表示して気づけるようにする。
 */
export const roleLabel = (role: string): string =>
  ROLE_OPTIONS.find((option) => option.value === role)?.label ?? role;
