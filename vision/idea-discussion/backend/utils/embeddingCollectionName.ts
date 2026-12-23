/**
 * Embeddingコレクション名導出ユーティリティ
 *
 * 目的: テーマIDとEmbeddingモデルIDから ChromaDB コレクション名を生成する。
 * 命名規則:
 *   - OpenRouter: {themeId}_{sanitizedModelId}
 *     例: 507f1f77bcf86cd799439011_openai_text-embedding-3-small（以前の版と同じ名前）
 *   - それ以外の接続先: {themeId}_{モデル名の先頭20文字}_{接続先とモデル名のハッシュ12桁}
 *     同じモデル名でも接続先が違えば別の名前にし、ChromaDB に使えない文字だけが違うモデル名も区別する（Issue #552）。
 * 注意: ChromaDB のコレクション名は 3〜63 文字で、使えるのは英数字・「.」「_」「-」だけなので、ほかの文字は '_' に置換する。
 */
import { createHash } from "node:crypto";

/** 接続先を区別するハッシュの桁数 */
const DESTINATION_HASH_LENGTH = 12;

/** コレクション名に読みやすさのために残すモデル名の長さ（名前全体を 63 文字に収める） */
const READABLE_MODEL_LENGTH = 20;

/**
 * テーマIDとモデルIDから ChromaDB コレクション名を導出する。
 * @param themeId - テーマの MongoDB ObjectId 文字列
 * @param model - Embeddingモデルのフルパス（例: "openai/text-embedding-3-small"）
 * @param destination - OpenRouter 以外の接続先（種類と URL）。OpenRouter では省略する
 * @returns ChromaDB コレクション名
 */
export function deriveCollectionName(
  themeId: string,
  model: string,
  destination?: { kind: string; baseUrl: string }
): string {
  if (!destination) {
    const sanitizedModel = model.replace(/[^A-Za-z0-9._-]/g, "_");
    return `${themeId}_${sanitizedModel}`;
  }
  const digest = createHash("sha256")
    .update(`${destination.kind}\n${destination.baseUrl}\n${model}`)
    .digest("hex")
    .slice(0, DESTINATION_HASH_LENGTH);
  // 「.」は連続すると ChromaDB が断るので、読みやすさのための部分からは除く
  const readableModel = model
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, READABLE_MODEL_LENGTH);
  return `${themeId}_${readableModel}_${digest}`;
}
