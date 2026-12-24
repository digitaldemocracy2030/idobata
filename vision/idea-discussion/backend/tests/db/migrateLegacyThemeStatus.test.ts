/**
 * v1.0 までのテーマに status を補う処理のテスト（Issue #576）
 *
 * 目的: v1.0 で参加者に見えていたテーマが、移した後も見える状態（active・closed）になることを、
 *       本物の MongoDB で確かめる。
 * 前提: globalSetup.ts が起動した mongod に、このファイル専用のデータベースで接続する。
 *       v1.0 のテーマは今のスキーマに無い欄を持つので、コレクションに直接入れる。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import Theme from "../../models/Theme.js";
import { migrateLegacyThemeStatus } from "../../utils/migrateLegacyThemeStatus.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "./realMongo.js";

beforeAll(async () => {
  await connectTestDb();
}, DB_STARTUP_TIMEOUT_MS);

afterAll(async () => {
  await disconnectTestDb();
});

beforeEach(async () => {
  await Theme.collection.deleteMany({});
});

/** テーマを 1 件入れて移行し、移行後の status を返す */
const migrateOne = async (
  fields: Record<string, unknown>
): Promise<unknown> => {
  await Theme.collection.insertOne({ title: "駅前の再開発", ...fields });
  await migrateLegacyThemeStatus(Theme.collection);
  const stored = await Theme.collection.findOne({ title: "駅前の再開発" });
  return stored?.status;
};

describe("migrateLegacyThemeStatus", () => {
  it.each([
    [
      "有効で、disableNewComment の欄が無い（2025-05-22 より前に作った）テーマは、公開中にする",
      { isActive: true },
      "active",
    ],
    [
      "有効で、新規コメントを受け付けるテーマは、公開中にする",
      { isActive: true, disableNewComment: false },
      "active",
    ],
    [
      "有効で、新規コメントを無効にしたテーマは、終了にする",
      { isActive: true, disableNewComment: true },
      "closed",
    ],
    [
      "無効のテーマは、下書きにする",
      { isActive: false, disableNewComment: false },
      "draft",
    ],
    ["isActive の欄も無いテーマは、下書きにする", {}, "draft"],
  ])("%s", async (_name, fields, expected) => {
    expect(await migrateOne(fields)).toBe(expected);
  });

  it("すでに status があるテーマは変えない", async () => {
    // 前提: 移した後に管理者が終了にしたテーマに、v1.0 の欄が残っている
    expect(
      await migrateOne({
        status: "archived",
        isActive: true,
        disableNewComment: false,
      })
    ).toBe("archived");
  });

  it("status ごとの件数を返し、2 回目は何も変えない", async () => {
    await Theme.collection.insertMany([
      { title: "公園の使い方", isActive: true },
      { title: "図書館の開館時間", isActive: true, disableNewComment: false },
      { title: "バスの路線", isActive: true, disableNewComment: true },
      { title: "試しに作ったテーマ", isActive: false },
    ]);

    expect(await migrateLegacyThemeStatus(Theme.collection)).toEqual({
      active: 2,
      closed: 1,
      draft: 1,
    });
    expect(await migrateLegacyThemeStatus(Theme.collection)).toEqual({
      active: 0,
      closed: 0,
      draft: 0,
    });
  });
});
