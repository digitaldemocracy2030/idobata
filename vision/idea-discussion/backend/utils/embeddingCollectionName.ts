/**
 * Embeddingコレクション名導出ユーティリティ
 *
 * 目的: テーマIDとEmbeddingモデルIDから ChromaDB コレクション名を生成する。
 * 命名規則: {themeId}_{sanitizedModelId}
 *   例: 507f1f77bcf86cd799439011_openai_text-embedding-3-small
 * 注意: ChromaDB のコレクション名に使えるのは英数字・「.」「_」「-」だけなので、ほかの文字（'/' や ':'）は '_' に置換する。
 *       OpenRouter のモデル ID は '/' を含むだけなので、以前の版と同じ名前になる。
 */

/**
 * テーマIDとモデルIDから ChromaDB コレクション名を導出する。
 * @param themeId - テーマの MongoDB ObjectId 文字列
 * @param model - Embeddingモデルのフルパス（例: "openai/text-embedding-3-small"）
 * @returns ChromaDB コレクション名
 */
export function deriveCollectionName(themeId: string, model: string): string {
  const sanitizedModel = model.replace(/[^A-Za-z0-9._-]/g, "_");
  return `${themeId}_${sanitizedModel}`;
}
