/**
 * 参加者に見せないテーマの情報の結合テスト
 *
 * 目的: 参加者が、次の情報を API から読めないことを確かめる。管理者は読める。
 *       - 公開していないテーマ（draft・archived）の透明性の情報（プロンプトに題名と説明が入る）
 *       - テーマの API の応答に含まれる、AI のモデルとプロンプトの設定
 *         （「透明性」を非公開にしたテーマで、公開用の API を通さずに読めてしまうため）
 *       - 別のテーマの URL を使った、論点ごとの対話
 */
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

const SECRET_PROMPT = "公開しない聞き手の指示";

describe("参加者に見せないテーマの情報", () => {
  let app: Express;
  let auth: string;

  beforeAll(async () => {
    setTestEnv();
    await connectTestDb();
    ({ default: app } = await import("../../app.js"));
  }, DB_STARTUP_TIMEOUT_MS);
  afterAll(disconnectTestDb);
  beforeEach(async () => {
    await clearDb();
    auth = await loginAsFirstAdmin(app);
  });

  it.each(["draft", "archived"])(
    "%s のテーマの透明性の情報は、参加者には 404 で、管理者は読める",
    async (status) => {
      const themeId = await createTheme(app, auth, { status });
      const path = `/api/themes/${themeId}/transparency`;

      const asParticipant = await (await api(app)).get(path);
      const asAdmin = await (await api(app))
        .get(path)
        .set("Authorization", auth);

      expect(asParticipant.status).toBe(404);
      expect(asAdmin.status).toBe(200);
    }
  );

  it("公開中のテーマの透明性の情報は、参加者も読める", async () => {
    const themeId = await createTheme(app, auth);

    const res = await (await api(app)).get(
      `/api/themes/${themeId}/transparency`
    );

    expect(res.status).toBe(200);
  });

  it.each(["", "/detail"])(
    "GET /api/themes/:themeId%s は、AI の設定を参加者に返さず、管理者には返す",
    async (suffix) => {
      const themeId = await createTheme(app, auth, {
        pipelineConfig: { chat: { prompt: SECRET_PROMPT } },
        customPrompt: SECRET_PROMPT,
      });
      const path = `/api/themes/${themeId}${suffix}`;

      const asParticipant = await (await api(app)).get(path);
      const asAdmin = await (await api(app))
        .get(path)
        .set("Authorization", auth);

      expect(asParticipant.status).toBe(200);
      const participantTheme = asParticipant.body.theme ?? asParticipant.body;
      expect(participantTheme._id).toBe(themeId);
      expect(participantTheme.description).toBe("結合テスト用のテーマ");
      expect(asParticipant.text).not.toContain(SECRET_PROMPT);
      expect(asAdmin.text).toContain(SECRET_PROMPT);
    }
  );

  it("論点ごとの対話は、論点が属するテーマの URL でだけ読める", async () => {
    const SharpQuestion = (await import("../../models/SharpQuestion.js"))
      .default;
    const themeId = await createTheme(app, auth);
    const otherThemeId = await createTheme(app, auth);
    const question = await SharpQuestion.create({
      themeId,
      questionText: "広場に日陰をどう増やすか？",
    });
    const read = async (id: string) =>
      (await api(app))
        .get(`/api/themes/${id}/chat/thread-by-question`)
        .query({ userId: "uuid-佐藤さん", questionId: String(question._id) });

    expect((await read(themeId)).status).toBe(200);
    expect((await read(themeId.toUpperCase())).status).toBe(200);
    expect((await read(otherThemeId)).status).toBe(404);
  });
});
