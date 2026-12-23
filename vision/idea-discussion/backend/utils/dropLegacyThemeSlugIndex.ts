/**
 * 廃止した slug の一意インデックス（slug_1）を、テーマのコレクションから消す
 *
 * 目的: slug を持っていた版のいどばたで作った DB を引き継いだとき、起動時に slug_1 を消す。
 * 背景: Theme から slug を削除したため、新しいテーマは slug を持たない。slug_1 が残ると、
 *       slug の無いテーマどうしが重複とみなされ、2 件目以降のテーマを作れない（409）。
 * 注意: 新しい DB ではテーマのコレクションがまだ無く、インデックスの一覧の取得が NamespaceNotFound で失敗する。
 *       そのときは消すものが無いので何もしない。それ以外のエラーは握りつぶさずに投げる。
 */

/** 消す対象のインデックスの名前（旧スキーマの `slug: { unique: true }` から作られたもの） */
export const LEGACY_THEME_SLUG_INDEX_NAME = "slug_1";

/** MongoDB がコレクションの無いときに返すエラーコード（NamespaceNotFound） */
const NAMESPACE_NOT_FOUND_CODE = 26;

/**
 * この処理が使う、テーマのコレクションの操作だけを表す型
 *
 * mongodb ドライバの Collection はこの形を満たす。テストでは偽物に置き換える。
 */
export interface IndexedCollection {
  indexes(): Promise<Array<{ name?: string }>>;
  dropIndex(indexName: string): Promise<unknown>;
}

/** コレクションが無いことを示すエラーか（MongoServerError の code で判定する） */
const isNamespaceNotFound = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === NAMESPACE_NOT_FOUND_CODE;

/**
 * テーマのコレクションに slug_1 が残っていれば消す
 *
 * @param collection テーマのコレクション（`Theme.collection`）
 * @returns slug_1 を消したら true、もともと無かったら false
 * @throws インデックスの一覧の取得（コレクションが無い場合を除く）や削除に失敗したとき
 */
export const dropLegacyThemeSlugIndex = async (
  collection: IndexedCollection
): Promise<boolean> => {
  let indexes: Array<{ name?: string }>;
  try {
    indexes = await collection.indexes();
  } catch (error) {
    if (isNamespaceNotFound(error)) {
      return false;
    }
    throw error;
  }

  const hasLegacyIndex = indexes.some(
    (index) => index.name === LEGACY_THEME_SLUG_INDEX_NAME
  );
  if (!hasLegacyIndex) {
    return false;
  }

  await collection.dropIndex(LEGACY_THEME_SLUG_INDEX_NAME);
  return true;
};
