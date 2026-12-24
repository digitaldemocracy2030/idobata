/**
 * テーマの結合テスト（本家 PR #537 の themes.test.js を、フォークの版の API に合わせて移したもの）
 *
 * 目的: テーマの一覧と作成・更新の入力の扱いを、本物の Express（app.ts）と MongoDB で確かめる。
 * 内容:
 *   - 参加者向けの一覧には、公開中（active）と終了（closed）のテーマだけが出る
 *   - title が無ければ作れない。同じ title のテーマは作れず、別のテーマと同じ title にも変えられない
 * 注意: フォークの版は、テーマの状態を status で表し、slug を持たない（本家 v1.0 の isActive・slug とは違う）。
 *       title の重複は、作成・更新とも 409（Conflict）で返す。
 */
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

/** HTTP 409 Conflict（title の重複） */
const HTTP_CONFLICT = 409;

describe("テーマの一覧", () => {
  it("参加者向けの一覧には、公開中と終了のテーマだけが出る", async () => {
    // 前提: 準備中・公開中・終了・アーカイブのテーマが 1 つずつある
    const auth = await loginAsFirstAdmin(app);
    await createTheme(app, auth, { title: "準備中のテーマ", status: "draft" });
    await createTheme(app, auth, { title: "公開中のテーマ", status: "active" });
    await createTheme(app, auth, { title: "終了したテーマ", status: "closed" });
    await createTheme(app, auth, {
      title: "アーカイブしたテーマ",
      status: "archived",
    });

    const res = await (await api(app)).get("/api/themes").expect(200);

    const titles = res.body.map((theme: { title: string }) => theme.title);
    expect(titles.sort()).toEqual(["公開中のテーマ", "終了したテーマ"].sort());
  });

  it("status を省くと準備中（draft）として作られ、参加者向けの一覧に出ない", async () => {
    const auth = await loginAsFirstAdmin(app);
    const res = await (await api(app))
      .post("/api/themes")
      .set("Authorization", auth)
      .send({ title: "状態を指定しないテーマ", description: "説明" })
      .expect(201);

    expect(res.body.status).toBe("draft");
    const list = await (await api(app)).get("/api/themes").expect(200);
    expect(list.body).toEqual([]);
  });

  it("新しいテーマが先に並ぶ", async () => {
    const auth = await loginAsFirstAdmin(app);
    await createTheme(app, auth, { title: "先に作ったテーマ" });
    await createTheme(app, auth, { title: "後で作ったテーマ" });

    const res = await (await api(app)).get("/api/themes").expect(200);

    expect(res.body.map((theme: { title: string }) => theme.title)).toEqual([
      "後で作ったテーマ",
      "先に作ったテーマ",
    ]);
  });
});

describe("テーマの作成・更新の入力", () => {
  let auth: string;

  beforeEach(async () => {
    auth = await loginAsFirstAdmin(app);
  });

  it("title が無ければ 400 で、作られない", async () => {
    const res = await (await api(app))
      .post("/api/themes")
      .set("Authorization", auth)
      .send({ description: "題の無いテーマ" });

    expect(res.status).toBe(400);
    expect(await Theme.countDocuments()).toBe(0);
  });

  it("同じ title のテーマは 2 つ作れず、409 になる", async () => {
    await createTheme(app, auth, { title: "駅前の広場をどう使うか" });

    const res = await (await api(app))
      .post("/api/themes")
      .set("Authorization", auth)
      .send({ title: "駅前の広場をどう使うか", description: "2 つ目" });

    expect(res.status).toBe(HTTP_CONFLICT);
    expect(await Theme.countDocuments()).toBe(1);
  });

  it("別のテーマと同じ title に変えようとすると 409 で、変わらない", async () => {
    // 前提: 2 つのテーマがある
    await createTheme(app, auth, { title: "駅前の広場をどう使うか" });
    const otherId = await createTheme(app, auth, { title: "商店街のにぎわい" });

    const res = await (await api(app))
      .put(`/api/themes/${otherId}`)
      .set("Authorization", auth)
      .send({ title: "駅前の広場をどう使うか" });

    expect(res.status).toBe(HTTP_CONFLICT);
    const other = await Theme.findById(otherId).lean();
    expect(other?.title).toBe("商店街のにぎわい");
  });

  it("title を別の値に変えるのは通る（対照）", async () => {
    const themeId = await createTheme(app, auth, { title: "商店街のにぎわい" });

    const res = await (await api(app))
      .put(`/api/themes/${themeId}`)
      .set("Authorization", auth)
      .send({ title: "商店街のにぎわいを取り戻す" });

    expect(res.status).toBe(200);
    const theme = await Theme.findById(themeId).lean();
    expect(theme?.title).toBe("商店街のにぎわいを取り戻す");
  });
});
