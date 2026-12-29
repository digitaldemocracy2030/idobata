/**
 * 結果の使い道と、主催者からの返事（Issue #638）の結合テスト
 *
 * 目的: 主催者が書いた 2 つの文が、参加者に届き、書き出し・取り込みで引き継がれ、AI には渡らないことを、
 *       本物の Express（app.ts）と MongoDB で確かめる。
 * 内容:
 *   - 公開中・終了のテーマでも直せる。更新日は、文が変わったときだけ変わる
 *   - 管理者でない人は書けず、下書き・アーカイブのテーマの文は参加者に見えない
 *   - 2 つの項目が無い以前のテーマと、以前の書き出しファイルも、そのまま使える
 */
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PIPELINE_STAGES } from "../../constants/pipelineStages.js";
import Theme from "../../models/Theme.js";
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
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(clearDb);

const USAGE = "総務課が読み、来年度の会議の減らし方を決める材料にします。";
const REPLY = "定例会議を隔週にすると決めました。録画は見送りました。";
/** 更新日が変わったかを見分けるための、過去の日時 */
const PAST = "2026-01-02T03:04:05.000Z";

const update = async (auth: string, themeId: string, body: object) =>
  (await api(app))
    .put(`/api/themes/${themeId}`)
    .set("Authorization", auth)
    .send(body);

/** 参加者（ログインなし）が読むテーマ */
const readAsParticipant = async (themeId: string) =>
  (await (await api(app)).get(`/api/themes/${themeId}/detail`).expect(200)).body
    .theme;

/** 2 つの文の更新日を過去にする */
const backdate = (themeId: string) =>
  Theme.updateOne(
    { _id: themeId },
    { resultUsageUpdatedAt: PAST, hostReplyUpdatedAt: PAST }
  );

describe("主催者の文の保存と表示", () => {
  it.each(["active", "closed"])(
    "%s のテーマでも書いて保存でき、参加者が更新日と一緒に読める",
    async (status) => {
      const auth = await loginAsFirstAdmin(app);
      const themeId = await createTheme(app, auth, { status });

      const res = await update(auth, themeId, {
        resultUsage: USAGE,
        hostReply: REPLY,
      });

      expect(res.status).toBe(200);
      expect(await readAsParticipant(themeId)).toMatchObject({
        resultUsage: USAGE,
        resultUsageUpdatedAt: expect.any(String),
        hostReply: REPLY,
        hostReplyUpdatedAt: expect.any(String),
      });
    }
  );

  it("変わった文の更新日だけが変わる", async () => {
    const auth = await loginAsFirstAdmin(app);
    const themeId = await createTheme(app, auth, {
      resultUsage: USAGE,
      hostReply: REPLY,
    });
    await backdate(themeId);

    // 管理画面は、直していない文もフォームごと送る
    await update(auth, themeId, {
      title: "題名だけを直す",
      resultUsage: USAGE,
      hostReply: REPLY,
    });
    expect(await readAsParticipant(themeId)).toMatchObject({
      resultUsageUpdatedAt: PAST,
      hostReplyUpdatedAt: PAST,
    });

    await update(auth, themeId, {
      resultUsage: USAGE,
      hostReply: `${REPLY}朝会は検討中です。`,
    });
    const theme = await readAsParticipant(themeId);
    expect(theme.resultUsageUpdatedAt).toBe(PAST);
    expect(theme.hostReplyUpdatedAt).not.toBe(PAST);
  });

  it("空白だけにすると欄が空になり、更新日も消える。送らなかった欄は残る", async () => {
    const auth = await loginAsFirstAdmin(app);
    const themeId = await createTheme(app, auth, {
      resultUsage: USAGE,
      hostReply: REPLY,
    });

    await update(auth, themeId, { hostReply: " \n " });

    expect(await readAsParticipant(themeId)).toMatchObject({
      resultUsage: USAGE,
      hostReply: "",
      hostReplyUpdatedAt: null,
    });
  });

  it("文字列でない値は 400 で断り、管理者でない人は書けない", async () => {
    const auth = await loginAsFirstAdmin(app);
    const themeId = await createTheme(app, auth, { hostReply: REPLY });

    const invalid = await update(auth, themeId, { hostReply: { $ne: "" } });
    expect(invalid.status).toBe(400);
    await (await api(app))
      .put(`/api/themes/${themeId}`)
      .send({ hostReply: "なりすましの返事" })
      .expect(401);

    expect((await readAsParticipant(themeId)).hostReply).toBe(REPLY);
  });

  it.each(["draft", "archived"])(
    "%s のテーマの文は、参加者に見えない",
    async (status) => {
      const auth = await loginAsFirstAdmin(app);
      const themeId = await createTheme(app, auth, {
        status,
        resultUsage: USAGE,
      });
      await (await api(app)).get(`/api/themes/${themeId}/detail`).expect(404);
    }
  );

  it("2 つの項目が無い以前のテーマは、題名を直しても項目が増えない", async () => {
    const auth = await loginAsFirstAdmin(app);
    const { insertedId } = await Theme.collection.insertOne({
      title: "以前の版で作ったテーマ",
      description: "説明",
      status: "closed",
      tags: [],
    } as never);
    const themeId = String(insertedId);

    // 管理画面は、空の欄を空文字で送る
    const res = await update(auth, themeId, {
      title: "以前の版で作り、題名を直したテーマ",
      resultUsage: "",
      hostReply: "",
    });

    expect(res.status).toBe(200);
    const theme = await readAsParticipant(themeId);
    expect(theme.description).toBe("説明");
    for (const field of ["resultUsage", "hostReply"]) {
      expect(theme).not.toHaveProperty(field);
      expect(theme).not.toHaveProperty(`${field}UpdatedAt`);
    }
  });
});

describe("主催者の文と AI", () => {
  it("どの段のプロンプトにも、主催者の文は入らない（説明は対話の段に入る）", async () => {
    const auth = await loginAsFirstAdmin(app);
    const themeId = await createTheme(app, auth, {
      description: "説明の目印",
      resultUsage: USAGE,
      hostReply: REPLY,
    });

    for (const stage of PIPELINE_STAGES) {
      const resolved = JSON.stringify(
        await resolveStageConfig(themeId, stage.id)
      );
      expect(resolved).toContain("説明の目印");
      expect(resolved).not.toContain(USAGE);
      expect(resolved).not.toContain(REPLY);
    }
    expect((await resolveStageConfig(themeId, "chat")).prompt).toContain(
      "説明の目印"
    );
  });
});

describe("主催者の文の書き出しと取り込み", () => {
  const exportTheme = async (auth: string, themeId: string) =>
    (
      await (
        await api(app)
      )
        .get(`/api/themes/${themeId}/export`)
        .set("Authorization", auth)
        .expect(200)
    ).body;
  const importTheme = async (auth: string, data: object) =>
    (await api(app))
      .post("/api/themes/import")
      .set("Authorization", auth)
      .send(data);
  const findImported = () =>
    Theme.findOne({ title: /（インポート）$/ })
      .orFail()
      .lean();

  it("文と更新日が引き継がれる", async () => {
    const auth = await loginAsFirstAdmin(app);
    const themeId = await createTheme(app, auth, {
      status: "closed",
      resultUsage: USAGE,
      hostReply: REPLY,
    });
    await backdate(themeId);

    const data = await exportTheme(auth, themeId);
    expect(data.version).toBe("1.0.0");
    expect((await importTheme(auth, data)).status).toBeLessThan(300);

    expect(await findImported()).toMatchObject({
      status: "draft",
      resultUsage: USAGE,
      resultUsageUpdatedAt: new Date(PAST),
      hostReply: REPLY,
      hostReplyUpdatedAt: new Date(PAST),
    });
  });

  it("2 つの項目が無い以前のファイルも取り込め、形の壊れた値は断る", async () => {
    const auth = await loginAsFirstAdmin(app);
    const themeId = await createTheme(app, auth);
    const data = await exportTheme(auth, themeId);
    const {
      resultUsage: _u,
      resultUsageUpdatedAt: _ud,
      hostReply: _r,
      hostReplyUpdatedAt: _rd,
      ...oldTheme
    } = data.theme;

    for (const broken of [{ hostReply: 1 }, { hostReplyUpdatedAt: "昨日" }]) {
      const res = await importTheme(auth, {
        ...data,
        theme: { ...oldTheme, ...broken },
      });
      expect(res.status).toBe(400);
    }

    const res = await importTheme(auth, { ...data, theme: oldTheme });
    expect(res.status).toBeLessThan(300);
    expect(await findImported()).not.toHaveProperty("resultUsage");
  });
});
