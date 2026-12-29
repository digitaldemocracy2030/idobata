/**
 * 取り込んだテーマの「透明性」（プロンプトとモデルを参加者に見せるか）の結合テスト
 *
 * 目的: 本物の Express（app.ts）と MongoDB を通して、取り込むファイルの theme.showTransparency が
 *       サイト設定を上書きしないことを確かめる。取り込んだテーマは、取り込む側のサイト設定に従う。
 * 注意: テーマごとの値を見る・変える画面は無い。ファイルの値を保存すると、運営がサイト設定で OFF に
 *       していてもプロンプトが参加者に読め、しかも画面から戻せない。
 */
import type { Express } from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn(async () => undefined),
}));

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

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(clearDb);

const FILE_PROMPT = "取り込んだファイルに書いてあったプロンプト";
const ADMIN_PROMPT = "取り込んだ後に運営が書き足した内輪のプロンプト";
const LOG_REASON = "ファイルに入っていた変更の理由";
const NOW = "2026-12-01T00:00:00.000Z";

/** 取り込むファイル。意見などは空で、テーマの設定とプロンプトの変更履歴だけを持つ */
const importFile = (showTransparency: unknown) => ({
  version: "1.0.0",
  exportedAt: NOW,
  theme: {
    title: "ほかの主催者からもらったテーマ",
    description: null,
    status: "active",
    tags: [],
    customPrompt: null,
    pipelineConfig: { chat: { prompt: FILE_PROMPT } },
    embeddingModel: null,
    showTransparency,
    createdAt: NOW,
    updatedAt: NOW,
  },
  chatThreads: [],
  importedItems: [],
  problems: [],
  solutions: [],
  sharpQuestions: [],
  pipelineConfigChangeLogs: [
    {
      _exportId: "pcl_001",
      _originalId: "000000000000000000000001",
      stageId: "chat",
      previousPrompt: null,
      newPrompt: FILE_PROMPT,
      reason: LOG_REASON,
      changedBy: null,
      changedAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ],
  policyDrafts: [],
  digestDrafts: [],
  debateAnalyses: [],
  questionVisualReports: [],
  questionLinks: [],
  reportExamples: [],
});

let adminAuth: string;

/** 管理者として、サイト設定の公開の ON／OFF を切り替える */
const setSiteTransparency = async (showTransparency: boolean) => {
  await (await api(app))
    .put("/api/site-config")
    .set("Authorization", adminAuth)
    .send({ title: "みんなの意見交換の場", aboutMessage: "", showTransparency })
    .expect(200);
};

/** 管理者としてファイルを取り込む。新しいテーマの ID を返す */
const importAsAdmin = async (file: unknown): Promise<string> => {
  const imported = await (await api(app))
    .post("/api/themes/import")
    .set("Authorization", adminAuth)
    .send(file as object)
    .expect(201);
  return String(imported.body.themeId);
};

/** ファイルを取り込み、運営がプロンプトを書き足してから公開する（管理画面と同じ API） */
const importAndPublish = async (showTransparency: unknown) => {
  const themeId = await importAsAdmin(importFile(showTransparency));
  await (await api(app))
    .put(`/api/themes/${themeId}`)
    .set("Authorization", adminAuth)
    .send({ pipelineConfig: { chat: { prompt: ADMIN_PROMPT } } })
    .expect(200);
  await (await api(app))
    .put(`/api/themes/${themeId}`)
    .set("Authorization", adminAuth)
    .send({ status: "active" })
    .expect(200);
  return themeId;
};

/** 参加者（ログインなし）として読んだ応答の本文 */
const readAsParticipant = async (themeId: string): Promise<string> => {
  const response = await (await api(app))
    .get(`/api/themes/${themeId}/transparency`)
    .expect(200);
  return JSON.stringify(response.body);
};

const storedValue = async (themeId: string) =>
  (await Theme.findById(themeId).lean())?.showTransparency;

beforeEach(async () => {
  adminAuth = await loginAsFirstAdmin(app);
});

describe("サイト設定で透明性を OFF にしているとき", () => {
  beforeEach(async () => {
    await setSiteTransparency(false);
  });

  it.each([
    ["true", true],
    ['真偽値でない "yes"', "yes"],
    ["false", false],
    ["null", null],
  ])(
    "showTransparency が %s のファイルを取り込んでも、プロンプトと変更の理由は参加者に読めない",
    async (_label, fileValue) => {
      const themeId = await importAndPublish(fileValue);

      const body = await readAsParticipant(themeId);

      expect(await storedValue(themeId)).toBeNull();
      expect(body).toContain('"showTransparency":false');
      expect(body).not.toContain(ADMIN_PROMPT);
      expect(body).not.toContain(FILE_PROMPT);
      expect(body).not.toContain(LOG_REASON);
    }
  );

  it("取り込んだテーマは、サイト設定を ON に切り替えると読めるようになる", async () => {
    const themeId = await importAndPublish(true);

    await setSiteTransparency(true);

    const body = await readAsParticipant(themeId);
    expect(body).toContain('"showTransparency":true');
    expect(body).toContain(ADMIN_PROMPT);
    expect(body).toContain(LOG_REASON);
  });
});

describe("サイト設定で透明性を ON にしているとき", () => {
  beforeEach(async () => {
    await setSiteTransparency(true);
  });

  it("showTransparency が false のファイルを取り込んでも、そのテーマのプロンプトは参加者に見える", async () => {
    const themeId = await importAndPublish(false);

    const body = await readAsParticipant(themeId);

    expect(await storedValue(themeId)).toBeNull();
    expect(body).toContain('"showTransparency":true');
    expect(body).toContain(ADMIN_PROMPT);
    expect(body).toContain(LOG_REASON);
  });

  it("取り込んだテーマは、サイト設定を OFF に切り替えると読めなくなる", async () => {
    const themeId = await importAndPublish(true);

    await setSiteTransparency(false);

    const body = await readAsParticipant(themeId);
    expect(body).toContain('"showTransparency":false');
    expect(body).not.toContain(ADMIN_PROMPT);
    expect(body).not.toContain(LOG_REASON);
  });
});

describe("テーマごとの値が入っているテーマを書き出したファイル", () => {
  it("値を持ったまま書き出したファイルを取り込んでも、新しいテーマには値が入らない", async () => {
    // 前提: 以前の版やほかの環境で、テーマごとの値が true になっているテーマ
    const sourceThemeId = await createTheme(app, adminAuth);
    await Theme.updateOne(
      { _id: sourceThemeId },
      { $set: { showTransparency: true } }
    );
    const exported = await (await api(app))
      .get(`/api/themes/${sourceThemeId}/export`)
      .set("Authorization", adminAuth)
      .expect(200);
    expect(exported.body.theme.showTransparency).toBe(true);

    const importedThemeId = await importAsAdmin(exported.body);

    expect(await storedValue(importedThemeId)).toBeNull();
  });
});
