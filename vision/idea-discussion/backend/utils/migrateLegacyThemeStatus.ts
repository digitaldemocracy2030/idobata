/**
 * v1.0 までのテーマの isActive・disableNewComment から、status を決めて書き込む
 *
 * 目的: v1.0 の DB を引き継いだとき、参加者に見えていたテーマが見えなくならないように、起動時に status を補う。
 * 仕様: status の無いテーマだけを対象にし、次のように決める（status があるテーマは変えない）。
 *       - isActive が true でない → draft
 *       - isActive が true で、disableNewComment が true → closed
 *       - isActive が true で、それ以外（disableNewComment の欄が無い場合を含む）→ active
 * 背景: disableNewComment は 2025-05-22（20157f1）に足された欄で、それより前に作り、保存し直していないテーマには無い。
 *       v1.0 は、欄が無いテーマを既定値の false（コメントできる）として扱っていた（Issue #576）。
 * 注意: isActive・disableNewComment は今のスキーマに無いので、mongoose のモデルを通さず、
 *       コレクションを直接更新する（モデルを通すと、スキーマに無い条件が落とされうるため）。
 */

/** この処理が使う、テーマのコレクションの操作だけを表す型 */
interface UpdatableCollection {
  updateMany(
    filter: Record<string, unknown>,
    update: { $set: { status: string } }
  ): Promise<{ modifiedCount: number }>;
}

/** status ごとの、書き込んだテーマの件数 */
export interface ThemeStatusMigrationCounts {
  active: number;
  closed: number;
  draft: number;
}

/**
 * status の無いテーマに status を書き込む
 *
 * @param collection テーマのコレクション（`Theme.collection`）
 * @returns status ごとの、書き込んだテーマの件数
 */
export const migrateLegacyThemeStatus = async (
  collection: UpdatableCollection
): Promise<ThemeStatusMigrationCounts> => {
  const closed = await collection.updateMany(
    { status: { $exists: false }, isActive: true, disableNewComment: true },
    { $set: { status: "closed" } }
  );
  const active = await collection.updateMany(
    {
      status: { $exists: false },
      isActive: true,
      disableNewComment: { $ne: true },
    },
    { $set: { status: "active" } }
  );
  const draft = await collection.updateMany(
    { status: { $exists: false }, isActive: { $ne: true } },
    { $set: { status: "draft" } }
  );
  return {
    active: active.modifiedCount,
    closed: closed.modifiedCount,
    draft: draft.modifiedCount,
  };
};
