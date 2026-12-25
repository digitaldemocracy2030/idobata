/**
 * AI のプロンプトとモデルを参加者に見せるか（サイト設定の showTransparency）の結合テスト
 *
 * 目的: 本物の Express（app.ts）と MongoDB を通して、管理者がサイト設定で OFF にすると、
 *       参加者がプロンプト・モデル・変更履歴を読めなくなり、ON に戻すとまた読めることを確かめる。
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

import SiteConfig from "../../models/SiteConfig.js";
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

const SECRET_PROMPT = "運営の内輪の事情を書いたプロンプト";
const REASON = "言い回しを直したため";

let adminAuth: string;
let themeId: string;

beforeEach(async () => {
  // 前提: 公開中のテーマのプロンプトを、理由を書いて変えてある
  adminAuth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, adminAuth);
  await (await api(app))
    .post(`/api/themes/${themeId}/pipeline-config/emergency-update`)
    .set("Authorization", adminAuth)
    .send({ stageId: "chat", prompt: SECRET_PROMPT, reason: REASON })
    .expect(200);
});

/** 管理者として、公開の設定を切り替える */
const setShowTransparency = async (showTransparency: boolean) => {
  await (await api(app))
    .put("/api/site-config")
    .set("Authorization", adminAuth)
    .send({ title: "みんなの意見交換の場", aboutMessage: "", showTransparency })
    .expect(200);
};

/** 参加者（ログインなし）として読んだ応答の本文 */
const readAsParticipant = async (): Promise<string> => {
  const response = await (await api(app))
    .get(`/api/themes/${themeId}/transparency`)
    .expect(200);
  return JSON.stringify(response.body);
};

describe("AI のプロンプトとモデルを参加者に見せるか", () => {
  it("既定では、プロンプトと変更の理由を読める", async () => {
    const body = await readAsParticipant();

    expect(body).toContain(SECRET_PROMPT);
    expect(body).toContain(REASON);
  });

  it("OFF にすると読めなくなり、ON に戻すとまた読める", async () => {
    await setShowTransparency(false);
    const hidden = await readAsParticipant();
    expect(hidden).toContain('"showTransparency":false');
    expect(hidden).not.toContain(SECRET_PROMPT);
    expect(hidden).not.toContain(REASON);

    await setShowTransparency(true);
    const shown = await readAsParticipant();
    expect(shown).toContain(SECRET_PROMPT);
    expect(shown).toContain(REASON);
  });

  it("以前の版でサイト設定が 2 件できていても、管理者が保存した設定に従う", async () => {
    // 前提: _id の順と、入れた順が逆の 2 件。管理画面が読み書きするのは _id の小さい方
    await SiteConfig.deleteMany({});
    await SiteConfig.create({
      _id: "0000000000000000000000ff",
      title: "使われていない設定",
    });
    await SiteConfig.create({
      _id: "000000000000000000000001",
      title: "使われている設定",
    });

    await setShowTransparency(false);

    expect(await readAsParticipant()).not.toContain(SECRET_PROMPT);
  });
});
