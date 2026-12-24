/**
 * 埋め込みのコレクション名（deriveCollectionName）のテスト
 *
 * 目的: テーマ ID と埋め込みモデルから、ChromaDB が受け付けるコレクション名を作ることを確かめる。
 * 前提: ChromaDB のコレクション名に使えるのは英数字・「.」「_」「-」だけ。
 *       OpenAI 互換の接続先（Issue #552）では、Ollama の「nomic-embed-text:latest」のように、
 *       ほかの文字を含むモデル名も入る。
 */
import { describe, expect, it } from "vitest";
import { deriveCollectionName } from "../utils/embeddingCollectionName.js";

const THEME_ID = "6507f1f77bcf86cd79943901";

describe("deriveCollectionName", () => {
  it("OpenRouter のモデル ID の「/」を「_」にする（以前の版と同じ名前）", () => {
    expect(
      deriveCollectionName(THEME_ID, "openai/text-embedding-3-small")
    ).toBe(`${THEME_ID}_openai_text-embedding-3-small`);
  });

  it("ChromaDB が受け付けない文字（「:」など）も「_」にする", () => {
    expect(deriveCollectionName(THEME_ID, "nomic-embed-text:latest")).toBe(
      `${THEME_ID}_nomic-embed-text_latest`
    );
  });

  it("Azure OpenAI のデプロイ名（英数字と「-」「_」）はそのまま使う", () => {
    expect(deriveCollectionName(THEME_ID, "embedding_deploy-01")).toBe(
      `${THEME_ID}_embedding_deploy-01`
    );
  });
});
