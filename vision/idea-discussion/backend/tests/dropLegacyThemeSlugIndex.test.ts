/**
 * 廃止した slug の一意インデックス（slug_1）を、テーマのコレクションから消すこと のテスト
 *
 * 目的: slug を持っていた版のいどばたで作った DB を引き継いだとき、残った slug_1 を起動時に消すことを検証する。
 *       - slug_1 があれば消し、消したことを返す
 *       - slug_1 が無い・コレクションがまだ無い（新しい DB）ときは何もしない
 *       - それ以外のエラーは握りつぶさずに投げる
 * 背景: Theme から slug を削除したため、新しいテーマは slug を持たない。slug_1 が残ると、
 *       slug の無いテーマどうしが重複とみなされ、2 件目以降のテーマを作れない（409）。
 * 前提: MongoDB のコレクションは、indexes と dropIndex だけを持つ偽物で置き換える。
 */
import { describe, expect, it, vi } from "vitest";
import {
  LEGACY_THEME_SLUG_INDEX_NAME,
  dropLegacyThemeSlugIndex,
} from "../utils/dropLegacyThemeSlugIndex.js";

/** 指定した名前のインデックスを持つ、テーマのコレクションの偽物を作る */
const createFakeCollection = (indexNames: string[]) => ({
  indexes: vi.fn(async () => indexNames.map((name) => ({ name }))),
  dropIndex: vi.fn(async () => undefined),
});

/** MongoDB がコレクションの無いときに返すエラー（NamespaceNotFound）の形 */
const namespaceNotFoundError = () =>
  Object.assign(new Error("ns does not exist: idobata.themes"), {
    code: 26,
    codeName: "NamespaceNotFound",
  });

describe("dropLegacyThemeSlugIndex", () => {
  it("消すインデックスの名前は slug_1 であること", () => {
    expect(LEGACY_THEME_SLUG_INDEX_NAME).toBe("slug_1");
  });

  it("slug_1 があれば消し、消したことを返すこと", async () => {
    const collection = createFakeCollection(["_id_", "slug_1", "tags_1"]);

    const dropped = await dropLegacyThemeSlugIndex(collection);

    expect(dropped).toBe(true);
    expect(collection.dropIndex).toHaveBeenCalledTimes(1);
    expect(collection.dropIndex).toHaveBeenCalledWith("slug_1");
  });

  it("slug_1 が無ければ何も消さないこと", async () => {
    const collection = createFakeCollection(["_id_", "tags_1"]);

    const dropped = await dropLegacyThemeSlugIndex(collection);

    expect(dropped).toBe(false);
    expect(collection.dropIndex).not.toHaveBeenCalled();
  });

  it("テーマのコレクションがまだ無い新しい DB では、何もしないこと", async () => {
    const collection = createFakeCollection([]);
    collection.indexes.mockRejectedValueOnce(namespaceNotFoundError());

    const dropped = await dropLegacyThemeSlugIndex(collection);

    expect(dropped).toBe(false);
    expect(collection.dropIndex).not.toHaveBeenCalled();
  });

  it("インデックスの一覧を読めない他のエラーは、そのまま投げること", async () => {
    const collection = createFakeCollection([]);
    collection.indexes.mockRejectedValueOnce(new Error("接続が切れました"));

    await expect(dropLegacyThemeSlugIndex(collection)).rejects.toThrow(
      "接続が切れました"
    );
  });

  it("slug_1 を消せなかったときは、そのエラーを投げること", async () => {
    const collection = createFakeCollection(["_id_", "slug_1"]);
    collection.dropIndex.mockRejectedValueOnce(new Error("権限がありません"));

    await expect(dropLegacyThemeSlugIndex(collection)).rejects.toThrow(
      "権限がありません"
    );
  });
});
