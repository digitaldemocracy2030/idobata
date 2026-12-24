/**
 * システム設定からのモデルの変更履歴の、エクスポートとインポートのテスト
 *
 * 目的: 書き出して取り込んだテーマでも、緊急修正と、システム設定からの変更を見分けられることを確かめる。
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import PipelineConfigChangeLog from "../../models/PipelineConfigChangeLog.js";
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

it("変更履歴の origin が、書き出しと取り込みの後も残ること", async () => {
  const theme = await Theme.create({ title: "公園の使い方", status: "active" });
  const log = { themeId: theme._id, stageId: "chat", newModel: "新しいモデル" };
  await PipelineConfigChangeLog.create([
    { ...log, origin: "system", reason: "システム設定の変更" },
    { ...log, reason: "緊急修正" },
  ]);

  const exported = (await buildExportData(String(theme._id)))._unsafeUnwrap();
  const file = validateExportData(
    JSON.parse(JSON.stringify(exported))
  )._unsafeUnwrap();
  (await importThemeData(file))._unsafeUnwrap();

  const imported = await PipelineConfigChangeLog.find({
    themeId: { $ne: theme._id },
  }).lean();
  expect(
    Object.fromEntries(imported.map((item) => [item.reason, item.origin]))
  ).toEqual({ システム設定の変更: "system", 緊急修正: undefined });
});
