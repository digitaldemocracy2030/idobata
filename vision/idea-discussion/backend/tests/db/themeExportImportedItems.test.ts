/**
 * 取り込みデータのあるテーマの、エクスポートとインポートのテスト
 *
 * 目的: 外から取り込んだデータ（ImportedItem）があるテーマを書き出せて、そのファイルを取り込めることを確かめる。
 * 背景: ImportedItem は updatedAt を保存しないのに、書き出しが updatedAt を使っていて 500 になっていた。
 *       モデルをモックしたテストでは見えないため、本物の MongoDB に保存したデータを使う。
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import ImportedItem from "../../models/ImportedItem.js";
import Problem from "../../models/Problem.js";
import Theme from "../../models/Theme.js";
import { buildExportData } from "../../services/themeExportService.js";
import { importThemeData } from "../../services/themeImportService.js";
import { validateExportData } from "../../types/themeExport.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "./realMongo.js";

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);

it("取り込みデータのあるテーマを書き出し、そのファイルを取り込めること", async () => {
  // 前提: 処理が済んだ取り込みデータと、処理を待っている取り込みデータが 1 件ずつある
  const theme = await Theme.create({
    title: "駅前の自転車置き場",
    status: "active",
  });
  const processedAt = new Date("2026-12-02T09:00:00.000Z");
  const completed = await ImportedItem.create({
    themeId: theme._id,
    sourceType: "tweet",
    content: "駅前の自転車置き場が朝はいつも満車です",
    status: "completed",
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    processedAt,
  });
  const pendingCreatedAt = new Date("2026-12-03T09:00:00.000Z");
  await ImportedItem.create({
    themeId: theme._id,
    sourceType: "tweet",
    content: "屋根のある置き場を増やしてほしい",
    status: "pending",
    createdAt: pendingCreatedAt,
  });
  await Problem.create({
    themeId: theme._id,
    statement: "通勤する人は、朝に自転車を置けず困っている。",
    sourceType: "tweet",
    sourceOriginId: completed._id,
  });

  const exported = (await buildExportData(String(theme._id)))._unsafeUnwrap();

  // 更新日時には、処理した日時（無ければ作成日時）が入る
  expect(
    Object.fromEntries(
      exported.importedItems.map((item) => [item.status, item.updatedAt])
    )
  ).toEqual({
    completed: processedAt.toISOString(),
    pending: pendingCreatedAt.toISOString(),
  });

  // 書き出したファイル（JSON）を、そのまま取り込める
  const file = validateExportData(
    JSON.parse(JSON.stringify(exported))
  )._unsafeUnwrap();
  const imported = (await importThemeData(file))._unsafeUnwrap();
  expect(imported.counts.importedItems).toBe(2);
  expect(imported.counts.problems).toBe(1);
});
