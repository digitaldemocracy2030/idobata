/**
 * システム設定からのモデルの変更が、テーマの変更履歴に残ることの結合テスト
 *
 * 目的: 公開済みのテーマで使うモデルが、システム設定の保存で変わったときに、透明性ページの変更履歴から
 *       分かることを、本物の Express（app.ts）と MongoDB で確かめる。
 */
import type { Express } from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PIPELINE_STAGES } from "../../constants/pipelineStages.js";
import PipelineConfigChangeLog from "../../models/PipelineConfigChangeLog.js";
import SystemConfig from "../../models/SystemConfig.js";
import Theme from "../../models/Theme.js";
import { invalidateLlmSettingsCache } from "../../services/llmConnectionService.js";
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
process.env.SYSTEM_CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
  "base64"
);
const { default: app } = (await import("../../app.js")) as { default: Express };

const NEW_MODEL = "新しい標準モデル";
/** 標準の用途のモデルに従う処理 */
const STANDARD_STAGES = PIPELINE_STAGES.filter((s) => s.tier === "standard");

let auth: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  invalidateLlmSettingsCache();
  auth = await loginAsFirstAdmin(app);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const saveSettings = async (body: object, status = 200) =>
  (await api(app))
    .put("/api/system-config")
    .set("Authorization", auth)
    .send(body)
    .expect(status);

const createThemeWithStatus = async (
  status: string,
  fields: Record<string, unknown> = {}
) => {
  const themeId = await createTheme(app, auth, fields);
  await Theme.updateOne({ _id: themeId }, { $set: { status } });
  return themeId;
};

const readChangeLogs = async (themeId: string) =>
  (
    await (
      await api(app)
    )
      .get(`/api/themes/${themeId}/transparency`)
      .expect(200)
  ).body.changeLogs;

describe("システム設定からのモデルの変更履歴", () => {
  it("使うモデルが変わった処理だけを、前後のモデルとともに残し、変更者は公開しない", async () => {
    // 前提: チャットだけテーマでモデルを選んでいる
    const themeId = await createThemeWithStatus("active", {
      pipelineConfig: { chat: { model: "テーマで選んだモデル" } },
    });

    await saveSettings({ models: { standard: NEW_MODEL } });

    const logs = await readChangeLogs(themeId);
    const expected = STANDARD_STAGES.filter((s) => s.id !== "chat");
    expect(expected.length).toBeGreaterThan(0);
    expect(logs).toHaveLength(expected.length);
    for (const stage of expected) {
      expect(logs).toContainEqual(
        expect.objectContaining({
          stageId: stage.id,
          origin: "system",
          previousModel: stage.defaultModel,
          newModel: NEW_MODEL,
        })
      );
    }
    expect(logs[0]).not.toHaveProperty("changedBy");
    const saved = await PipelineConfigChangeLog.findOne({ themeId }).lean();
    expect(saved?.changedBy).toBeDefined();
  });

  it("使うモデルが変わらない保存では、履歴を残さない", async () => {
    await createThemeWithStatus("active");
    await saveSettings({ models: { standard: NEW_MODEL } });
    const count = await PipelineConfigChangeLog.countDocuments();

    await saveSettings({ models: { standard: NEW_MODEL } });

    expect(await PipelineConfigChangeLog.countDocuments()).toBe(count);
  });

  it("下書きのテーマには残さず、終了・アーカイブのテーマには残す", async () => {
    const draft = await createThemeWithStatus("draft");
    const closed = await createThemeWithStatus("closed");
    const archived = await createThemeWithStatus("archived");

    await saveSettings({ models: { standard: NEW_MODEL } });

    const count = (themeId: string) =>
      PipelineConfigChangeLog.countDocuments({ themeId });
    expect(await count(draft)).toBe(0);
    expect(await count(closed)).toBe(STANDARD_STAGES.length);
    expect(await count(archived)).toBe(STANDARD_STAGES.length);
  });

  it("接続先を変えてモデルが未登録になったときは、変更後のモデルを持たない履歴を残す", async () => {
    const themeId = await createThemeWithStatus("active");

    await saveSettings({
      llm: {
        kind: "openai-compatible",
        baseUrl: "https://llm.example.com",
        apiKey: "sk-integration-test-key",
      },
    });

    const logs = await readChangeLogs(themeId);
    expect(logs).toHaveLength(PIPELINE_STAGES.length);
    expect(logs[0].previousModel).toBeDefined();
    expect(logs[0].newModel).toBeUndefined();
  });

  it("断った保存では、履歴を残さない", async () => {
    await createThemeWithStatus("active");
    await saveSettings({ models: { standard: 1 } }, 400);
    expect(await PipelineConfigChangeLog.countDocuments()).toBe(0);
  });

  it("履歴を残せなければ、設定は保存したことを添えて 500 で知らせる", async () => {
    await createThemeWithStatus("active");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(PipelineConfigChangeLog, "insertMany").mockRejectedValue(
      new Error("書き込みの失敗")
    );

    const res = await saveSettings({ models: { standard: NEW_MODEL } }, 500);

    expect(res.body.message).toContain("設定は保存しましたが");
    expect((await SystemConfig.findOne().lean())?.llmModelStandard).toBe(
      NEW_MODEL
    );
  });
});
