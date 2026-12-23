/**
 * いいね（Like）の対象の種類の一覧
 *
 * 目的: Like スキーマの enum・ILike の型・いいねの API とミドルウェアの入力検証で、同じ一覧を使うために1か所にまとめる。
 * 種類の意味:
 *   - question: 重要論点
 *   - problem: 課題
 *   - solution: 解決策
 */
export const LIKE_TARGET_TYPES = ["question", "problem", "solution"] as const;

/** いいねの対象の種類 */
export type LikeTargetType = (typeof LIKE_TARGET_TYPES)[number];

/**
 * 値をいいねの対象の種類として読み取る
 *
 * @param value - URL のパスなどから受け取った値
 * @returns LIKE_TARGET_TYPES のいずれかと一致すれば、その一覧の定数。一致しなければ undefined
 * 注意: 受け取った値そのものではなく一覧の定数を返す。DB のクエリにリクエストの値を直接渡さないようにするため。
 */
export const parseLikeTargetType = (
  value: unknown
): LikeTargetType | undefined =>
  LIKE_TARGET_TYPES.find((targetType) => targetType === value);
