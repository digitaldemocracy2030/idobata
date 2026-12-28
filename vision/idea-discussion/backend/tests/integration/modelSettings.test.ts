/**
 * 使われるモデルの表示と、テーマでのモデルの選択の結合テスト（Issue #568）
 *
 * 目的: 管理画面と透明性ページに出すモデルが、実際の呼び出しに使うモデルと同じになることを、
 *       本物の Express（app.ts）と MongoDB で、接続先の種類ごとに確かめる。
 * 内容:
 *   - GET /api/themes/:themeId/model-settings は、処理ごとと埋め込みのモデルと、決まった場所を返す（管理者だけ）
 *   - 透明性ページにも、コードの既定ではなく、実際に使うモデルを出す
 *   - API キーを復号できなくても、モデルの表示は止まらない
 *   - 緊急修正と埋め込みのモデルは、テーマの選択を消して既定の決め方に戻せる
 * 注意: 「実際に使うモデル」は、LLM・埋め込みを呼ぶ処理が使う resolveStageConfig・resolveEmbeddingModel の結果とする。
 */
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { LlmProviderKind } from "../../constants/llmProviders.js";
import { PIPELINE_STAGES } from "../../constants/pipelineStages.js";
import AdminUser from "../../models/AdminUser.js";
import PipelineConfigChangeLog from "../../models/PipelineConfigChangeLog.js";
import SystemConfig from "../../models/SystemConfig.js";
import Theme from "../../models/Theme.js";
import {
  invalidateLlmSettingsCache,
  resolveEmbeddingModel,
  updateLlmSettings,
} from "../../services/llmConnectionService.js";
import { resolveStageConfig } from "../../services/pipelineConfigService.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  api,
  clearDb,
  createTheme,
  login,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
process.env.SYSTEM_CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
  "base64"
);
const { default: app } = (await import("../../app.js")) as { default: Express };

const PROVIDER_KINDS: LlmProviderKind[] = [
  "openrouter",
  "openai-compatible",
  "azure-openai",
];
/** OpenRouter 以外の接続先 */
const OTHER_PROVIDER_KINDS = PROVIDER_KINDS.filter((k) => k !== "openrouter");

/** 用途ごとのモデルの登録 */
const TIER_MODELS = {
  standard: "社内-標準モデル",
  pro: "社内-上位モデル",
  visual: "社内-図表モデル",
};
const THEME_EMBEDDING_MODEL = "openai/text-embedding-3-large";

/** システム設定を保存する */
const saveProvider = (
  kind: LlmProviderKind,
  options: {
    models?: typeof TIER_MODELS;
    embeddingModel?: string;
  } = {}
) =>
  updateLlmSettings({
    llm: {
      kind,
      baseUrl: kind === "openrouter" ? null : "https://llm.example.com",
      apiKey: "sk-integration-test-key",
    },
    models: options.models,
    embedding: { useLlmConnection: true, model: options.embeddingModel },
  });

interface ResolvedModel {
  model: string | null;
  source: string;
}
interface ModelSettings {
  stages: (ResolvedModel & { id: string; inherited: ResolvedModel })[];
  embedding: ResolvedModel & {
    selectableInTheme: boolean;
    inherited: ResolvedModel;
  };
}

let auth: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  invalidateLlmSettingsCache();
  auth = await loginAsFirstAdmin(app);
});

const readModelSettings = async (themeId: string): Promise<ModelSettings> => {
  const res = await (await api(app))
    .get(`/api/themes/${themeId}/model-settings`)
    .set("Authorization", auth)
    .expect(200);
  return res.body;
};

const readTransparencyModels = async (
  themeId: string
): Promise<Record<string, string | null>> => {
  const res = await (await api(app))
    .get(`/api/themes/${themeId}/transparency`)
    .expect(200);
  return Object.fromEntries(
    res.body.stages.map((s: { id: string; model: string | null }) => [
      s.id,
      s.model,
    ])
  );
};

const findStage = (settings: ModelSettings, id: string) =>
  settings.stages.find((stage) => stage.id === id);

describe("使われるモデルの表示", () => {
  it.each(PROVIDER_KINDS)(
    "%s: 管理画面と透明性ページに出すモデルが、すべての処理で実際に使うモデルと同じ",
    async (kind) => {
      // 前提: 用途ごとのモデルを登録し、テーマでは「レポート生成」だけモデルを選んでいる
      await saveProvider(kind, {
        models: TIER_MODELS,
        embeddingModel: "社内-埋め込みモデル",
      });
      const themeId = await createTheme(app, auth, {
        embeddingModel: THEME_EMBEDDING_MODEL,
        pipelineConfig: { report: { model: "テーマで選んだモデル" } },
      });

      const settings = await readModelSettings(themeId);
      const publicModels = await readTransparencyModels(themeId);

      expect(settings.stages).toHaveLength(PIPELINE_STAGES.length);
      for (const { id, model } of settings.stages) {
        const actual = (await resolveStageConfig(themeId, id)).model;
        expect(model).toBe(actual);
        expect(publicModels[id]).toBe(actual);
      }
      expect(settings.embedding.model).toBe(
        await resolveEmbeddingModel(THEME_EMBEDDING_MODEL)
      );
      expect(findStage(settings, "report")).toEqual({
        id: "report",
        model: "テーマで選んだモデル",
        source: "theme",
        inherited: { model: TIER_MODELS.standard, source: "system" },
      });
      expect(findStage(settings, "linking")).toMatchObject({
        model: TIER_MODELS.pro,
        source: "system",
      });
    }
  );

  it("OpenRouter で何も登録していなければ、処理ごとの既定のモデルを出す", async () => {
    const themeId = await createTheme(app, auth);

    const settings = await readModelSettings(themeId);

    for (const stage of PIPELINE_STAGES) {
      expect(findStage(settings, stage.id)).toMatchObject({
        model: stage.defaultModel,
        source: "default",
      });
    }
    expect(settings.embedding).toEqual({
      model: "openai/text-embedding-3-small",
      source: "default",
      selectableInTheme: true,
      inherited: { model: "openai/text-embedding-3-small", source: "default" },
      searchableModels: [],
      needsRebuild: false,
    });
  });

  it.each(OTHER_PROVIDER_KINDS)(
    "%s でモデルが未登録なら、OpenRouter の既定を出さず、未登録と伝える",
    async (kind) => {
      await saveProvider(kind);
      const themeId = await createTheme(app, auth, {
        embeddingModel: THEME_EMBEDDING_MODEL,
      });

      const settings = await readModelSettings(themeId);

      expect(findStage(settings, "chat")).toMatchObject({
        model: null,
        source: "unset",
      });
      expect(settings.embedding).toMatchObject({
        model: null,
        source: "unset",
        selectableInTheme: false,
      });
      expect((await readTransparencyModels(themeId)).chat).toBeNull();
    }
  );

  it("埋め込みだけ別の接続先を使うときは、埋め込みの接続先で決める", async () => {
    // 前提: LLM は OpenRouter、埋め込みは社内の窓口
    await updateLlmSettings({
      llm: { kind: "openrouter", apiKey: "sk-integration-test-key" },
      embedding: {
        useLlmConnection: false,
        kind: "openai-compatible",
        baseUrl: "https://embedding.example.com/v1",
        apiKey: "sk-integration-test-key",
        model: "社内-埋め込みモデル",
      },
    });
    const themeId = await createTheme(app, auth);

    expect((await readModelSettings(themeId)).embedding).toMatchObject({
      model: "社内-埋め込みモデル",
      source: "system",
      selectableInTheme: false,
    });
  });

  it("保存済みの API キーを復号できなくても、使われるモデルと透明性ページを出せる", async () => {
    await saveProvider("openai-compatible", { models: TIER_MODELS });
    await SystemConfig.updateOne({}, { openrouterApiKeyTag: "00" });
    invalidateLlmSettingsCache();
    const themeId = await createTheme(app, auth);

    expect(findStage(await readModelSettings(themeId), "chat")).toMatchObject({
      model: TIER_MODELS.standard,
    });
    expect((await readTransparencyModels(themeId)).chat).toBe(
      TIER_MODELS.standard
    );
  });

  it("管理者でない人には断り、無いテーマは 404 を返す", async () => {
    const themeId = await createTheme(app, auth);
    const client = await api(app);
    await client.get(`/api/themes/${themeId}/model-settings`).expect(401);

    const editor = {
      name: "編集 太郎",
      email: "editor@example.com",
      password: "another horse battery staple",
    };
    await new AdminUser({ ...editor, role: "editor" }).save();
    const editorAuth = await login(app, editor.email, editor.password);
    await client
      .get(`/api/themes/${themeId}/model-settings`)
      .set("Authorization", editorAuth)
      .expect(403);

    await client
      .get("/api/themes/650000000000000000000099/model-settings")
      .set("Authorization", auth)
      .expect(404);
    await client
      .get("/api/themes/invalid-id/model-settings")
      .set("Authorization", auth)
      .expect(400);
  });
});

describe("テーマの選択を消す", () => {
  it("空のモデルは緊急修正でも断る", async () => {
    const themeId = await createTheme(app, auth);
    await (await api(app))
      .post(`/api/themes/${themeId}/pipeline-config/emergency-update`)
      .set("Authorization", auth)
      .send({ stageId: "chat", model: " ", reason: "確認" })
      .expect(400);
  });

  it("以前に保存された空のモデルは、実行がエラーになるので、使われるモデルを出さない", async () => {
    await saveProvider("openai-compatible", { models: TIER_MODELS });
    const themeId = await createTheme(app, auth);
    await Theme.updateOne(
      { _id: themeId },
      { $set: { "pipelineConfig.chat": { model: "" } } }
    );

    const shown = findStage(await readModelSettings(themeId), "chat");
    expect(shown).toMatchObject({ model: null, source: "unset" });
    await expect(resolveStageConfig(themeId, "chat")).rejects.toThrow();
  });

  it("緊急修正で model に null を送ると、システム設定に従う状態に戻し、プロンプトは残す", async () => {
    await saveProvider("openai-compatible", { models: TIER_MODELS });
    const themeId = await createTheme(app, auth, {
      pipelineConfig: {
        chat: { model: "前のモデル", prompt: "テーマのプロンプト" },
      },
    });

    await (await api(app))
      .post(`/api/themes/${themeId}/pipeline-config/emergency-update`)
      .set("Authorization", auth)
      .send({ stageId: "chat", model: null, reason: "プロバイダーを変えた" })
      .expect(200);

    expect(await resolveStageConfig(themeId, "chat")).toMatchObject({
      model: TIER_MODELS.standard,
      prompt: "テーマのプロンプト",
    });
    const log = await PipelineConfigChangeLog.findOne({ themeId }).lean();
    expect(log?.previousModel).toBe("前のモデル");
    expect(log?.newModel).toBeUndefined();
  });

  it("モデルを選んでいない処理の緊急修正で null を送ると、変更なしとして断る", async () => {
    const themeId = await createTheme(app, auth);
    await (await api(app))
      .post(`/api/themes/${themeId}/pipeline-config/emergency-update`)
      .set("Authorization", auth)
      .send({ stageId: "chat", model: null, reason: "確認" })
      .expect(400);
  });

  it("埋め込みのモデルだけを保存でき、null を送ると選択を消す", async () => {
    const themeId = await createTheme(app, auth);
    const save = async (embeddingModel: string | null) =>
      (await api(app))
        .put(`/api/themes/${themeId}`)
        .set("Authorization", auth)
        .send({ embeddingModel })
        .expect(200);

    await save(THEME_EMBEDDING_MODEL);
    expect((await readModelSettings(themeId)).embedding).toMatchObject({
      model: THEME_EMBEDDING_MODEL,
      source: "theme",
    });

    await save(null);
    const theme = await Theme.findById(themeId).lean();
    expect(theme).not.toHaveProperty("embeddingModel");
    expect(theme?.description).toBe("結合テスト用のテーマ");
  });
});
