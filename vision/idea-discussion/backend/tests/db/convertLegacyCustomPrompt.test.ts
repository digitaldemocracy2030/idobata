/**
 * v1.0 の customPrompt を pipelineConfig に移す処理のテスト
 *
 * 目的: 移す前と後で、チャットで使われるプロンプトが変わらず、管理画面が読む pipelineConfig に入ることを、
 *       本物の MongoDB で確かめる。
 * 前提: globalSetup.ts が起動した mongod に、このファイル専用のデータベースで接続する。
 *       v1.0 のテーマには pipelineConfig の欄が無いので、コレクションに直接入れる。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getPipelineStageById } from "../../constants/pipelineStages.js";
import Theme from "../../models/Theme.js";
import {
  applyTemplateVariables,
  buildTemplateVariables,
  resolveStageConfig,
} from "../../services/pipelineConfigService.js";
import { migrateLegacyCustomPrompt } from "../../utils/convertLegacyCustomPrompt.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "./realMongo.js";

const OLD_PROMPT = "駅前の再開発について、$100 の使い道から聞いてください。";
const NEW_PROMPT = "駅前の広場について聞いてください。";
const TEST_MODEL = "test/chat-model";

beforeAll(async () => {
  await connectTestDb();
}, DB_STARTUP_TIMEOUT_MS);

afterAll(async () => {
  await disconnectTestDb();
});

beforeEach(async () => {
  await Theme.collection.deleteMany({});
});

/** テーマを 1 件、スキーマを通さずに入れ、ID を返す */
const insertTheme = async (
  fields: Record<string, unknown>
): Promise<string> => {
  const { insertedId } = await Theme.collection.insertOne({
    title: "駅前の再開発",
    status: "active",
    ...fields,
  });
  return insertedId.toString();
};

const readTheme = () => Theme.collection.findOne({ title: "駅前の再開発" });

describe("migrateLegacyCustomPrompt", () => {
  it.each([
    ["pipelineConfig の欄が無い（v1.0 で作った）", {}, { prompt: OLD_PROMPT }],
    ["pipelineConfig が空の", { pipelineConfig: {} }, { prompt: OLD_PROMPT }],
    [
      "チャットのモデルだけを選んだ",
      { pipelineConfig: { chat: { model: TEST_MODEL } } },
      { model: TEST_MODEL, prompt: OLD_PROMPT },
    ],
    [
      "チャットのプロンプトが空文字の",
      { pipelineConfig: { chat: { prompt: "" } } },
      { prompt: OLD_PROMPT },
    ],
  ])("%s テーマは、customPrompt を移す", async (_name, fields, expected) => {
    await insertTheme({ customPrompt: OLD_PROMPT, ...fields });

    expect(await migrateLegacyCustomPrompt(Theme.collection)).toEqual({
      moved: 1,
      removed: 0,
    });

    const stored = await readTheme();
    expect(stored?.pipelineConfig).toEqual({ chat: expected });
    expect(stored).not.toHaveProperty("customPrompt");
  });

  it("ほかのステージの設定は変えない", async () => {
    await insertTheme({
      customPrompt: OLD_PROMPT,
      pipelineConfig: {
        extraction: { prompt: "課題だけを抜き出してください。" },
      },
    });

    await migrateLegacyCustomPrompt(Theme.collection);

    expect((await readTheme())?.pipelineConfig).toEqual({
      extraction: { prompt: "課題だけを抜き出してください。" },
      chat: { prompt: OLD_PROMPT },
    });
  });

  it("チャットのプロンプトがあるテーマは、それを残して customPrompt を消す", async () => {
    await insertTheme({
      customPrompt: OLD_PROMPT,
      pipelineConfig: { chat: { prompt: NEW_PROMPT } },
    });

    expect(await migrateLegacyCustomPrompt(Theme.collection)).toEqual({
      moved: 0,
      removed: 1,
    });

    const stored = await readTheme();
    expect(stored?.pipelineConfig).toEqual({ chat: { prompt: NEW_PROMPT } });
    expect(stored).not.toHaveProperty("customPrompt");
  });

  it.each([
    ["空文字", { customPrompt: "" }],
    ["null", { customPrompt: null }],
    ["無い", {}],
  ])(
    "customPrompt が%sのテーマには、チャットの設定を作らない",
    async (_name, fields) => {
      await insertTheme(fields);

      expect((await migrateLegacyCustomPrompt(Theme.collection)).moved).toBe(0);

      const stored = await readTheme();
      expect(stored).not.toHaveProperty("pipelineConfig");
      expect(stored).not.toHaveProperty("customPrompt");
    }
  );

  it("チャットで使うプロンプトは変わらず、既定に戻した後は、もう一度起動しても既定のまま", async () => {
    const themeId = await insertTheme({
      customPrompt: OLD_PROMPT,
      pipelineConfig: { chat: { model: TEST_MODEL } },
    });
    const before = await resolveStageConfig(themeId, "chat");

    await migrateLegacyCustomPrompt(Theme.collection);
    expect(await resolveStageConfig(themeId, "chat")).toEqual(before);
    expect(before.prompt).toBe(OLD_PROMPT);

    // 管理画面で「デフォルトに戻す」を押して保存すると、既定と同じプロンプトは送られず、欄が無くなる
    await Theme.findByIdAndUpdate(themeId, {
      pipelineConfig: { chat: { model: TEST_MODEL } },
    });
    expect(await migrateLegacyCustomPrompt(Theme.collection)).toEqual({
      moved: 0,
      removed: 0,
    });
    const defaultPrompt = getPipelineStageById("chat")?.defaultPrompt ?? "";
    expect(defaultPrompt).not.toBe("");
    expect((await resolveStageConfig(themeId, "chat")).prompt).toBe(
      applyTemplateVariables(
        defaultPrompt,
        buildTemplateVariables({ title: "駅前の再開発" })
      )
    );
  });
});
