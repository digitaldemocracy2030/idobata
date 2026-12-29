/**
 * 公開中のテーマの緊急修正が、変更履歴を残せない入力を、何も変えずに断ること の結合テスト
 *
 * 目的: プロンプトが変わったなら、参加者に見せる変更履歴に必ず残ることを確かめる。
 * 背景: 理由は「空でないこと」だけを確かめていたので、配列やオブジェクトの理由を送ると、
 *       テーマのプロンプトを書き換えた後に、変更履歴の保存だけが失敗していた
 *       （応答は 500。プロンプトは変わり、履歴は 1 件も残らない）。
 */
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

import PipelineConfigChangeLog from "../../models/PipelineConfigChangeLog.js";
import Theme from "../../models/Theme.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  api,
  clearDb,
  createTheme,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

const NEW_PROMPT = "参加者の発言を、まず一文で言い直してから質問してください。";
let auth: string;
let themeId: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);
});

/** 緊急修正を送る */
const emergencyUpdate = async (body: Record<string, unknown>) =>
  (await api(app))
    .post(`/api/themes/${themeId}/pipeline-config/emergency-update`)
    .set("Authorization", auth)
    .send(body);

/** テーマに保存されている、ステージごとのプロンプトとモデル */
const savedPipelineConfig = async () =>
  JSON.stringify(
    (await Theme.findById(themeId).orFail().lean()).pipelineConfig
  );

it.each([
  ["配列", ["急ぎの修正"]],
  ["オブジェクト", { text: "急ぎの修正" }],
  ["数値", 1],
  ["空白だけの文字列", "  "],
])(
  "理由が%sの緊急修正は、プロンプトを変えずに 400 で断ること",
  async (_label, reason) => {
    const res = await emergencyUpdate({
      stageId: "chat",
      prompt: NEW_PROMPT,
      reason,
    });

    expect(res.status).toBe(400);
    expect(await savedPipelineConfig()).not.toContain(NEW_PROMPT);
    expect(await PipelineConfigChangeLog.countDocuments({ themeId })).toBe(0);
  }
);

it.each([
  ["prompt が配列", { prompt: [NEW_PROMPT] }],
  ["model がオブジェクト", { model: { id: "モデル" } }],
])("%sの緊急修正は、何も変えずに 400 で断ること", async (_label, change) => {
  const before = await savedPipelineConfig();

  const res = await emergencyUpdate({
    stageId: "chat",
    reason: "急ぎの修正",
    ...change,
  });

  expect(res.status).toBe(400);
  expect(await savedPipelineConfig()).toBe(before);
  expect(await PipelineConfigChangeLog.countDocuments({ themeId })).toBe(0);
});

it("文字列の理由を付けた緊急修正は、プロンプトを変えて、履歴を 1 件残すこと（対照）", async () => {
  const res = await emergencyUpdate({
    stageId: "chat",
    prompt: NEW_PROMPT,
    reason: "急ぎの修正",
  });

  expect(res.status).toBe(200);
  expect(await savedPipelineConfig()).toContain(NEW_PROMPT);
  const logs = await PipelineConfigChangeLog.find({ themeId }).lean();
  expect(logs.map((log) => log.reason)).toEqual(["急ぎの修正"]);
});
