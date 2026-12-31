/**
 * 壊れた JSON や、本文の無い要求を送ったときの状態コード のテスト
 *
 * 目的: 送った側の誤り（壊れた JSON、本文なし）を 400 番台で返し、500 にしないことを確かめる。
 * 背景: Express 5 は本文が無い要求の req.body を undefined のままにするので、コントローラーの
 *       `const { userId } = req.body` が例外になり 500 を返していた。壊れた JSON は、パーサーの
 *       エラーが app.ts の最後のエラー処理に届き、やはり 500 になっていた。
 * 注意: 「気になる」は、対象の論点が無いと手前の確かめが 404 を返して本文まで届かないので、
 *       公開中のテーマと公開中の論点を作ってから送る。
 *       空として扱うのは、本文の無い要求だけ。本文があるのに JSON として読まれなかった要求は、
 *       今までどおりコントローラーに undefined のまま渡す。
 */
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

import SharpQuestion from "../../models/SharpQuestion.js";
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

/** 公開中のテーマの、公開中の論点への「気になる」 */
let likeUrl: string;
/** 管理者の Authorization ヘッダー */
let auth: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  auth = await loginAsFirstAdmin(app);
  const themeId = await createTheme(app, auth);
  const question = await SharpQuestion.create({
    themeId,
    questionText: "どうすれば、駅前を歩きやすくできるだろうか？",
    status: "published",
  });
  likeUrl = `/api/likes/question/${question._id}`;
});

it("壊れた JSON は 400 で断ること", async () => {
  const res = await (await api(app))
    .post(likeUrl)
    .set("Content-Type", "application/json")
    .send("{");

  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: "Invalid request." });
});

it("本文の無い「気になる」は、userId が無いとして 400 で断ること", async () => {
  const res = await (await api(app)).post(likeUrl);

  expect(res.status).toBe(400);
  expect(res.body).toEqual({ message: "userId is required" });
});

it("本文の無いログインは 400 で断ること", async () => {
  const res = await (await api(app)).post("/api/auth/login");

  expect(res.status).toBe(400);
});

it("本文の無いサイト設定の更新は、500 でなく 400 で断ること", async () => {
  const res = await (await api(app))
    .put("/api/site-config")
    .set("Authorization", auth);

  expect(res.status).toBe(400);
  expect(res.body).toEqual({ message: "title は必須です" });
});

it("本文の無いシステム設定の更新は、何も保存せずに成功を返さず、400 で断ること", async () => {
  const res = await (await api(app))
    .put("/api/system-config")
    .set("Authorization", auth);

  expect(res.status).toBe(400);
  expect(res.body).toEqual({ message: "変更する設定がありません。" });
});

it("本文があるのに Content-Type が JSON でない要求の本文は、空として扱わないこと", async () => {
  // システム設定の更新は、本文がオブジェクトでなければ 400 で断る。読まれなかった本文を
  // 空のオブジェクトにそろえると、何も保存していないのに 200 を返してしまう
  const res = await (await api(app))
    .put("/api/system-config")
    .set("Authorization", auth)
    .set("Content-Type", "text/plain")
    .send(JSON.stringify({ models: { fast: "モデル" } }));

  expect(res.status).toBe(400);
});

it("ふつうの「気になる」は、今までどおり付くこと（対照）", async () => {
  const res = await (await api(app)).post(likeUrl).send({ userId: "user-1" });

  expect(res.status).toBe(201);
  expect(res.body.liked).toBe(true);
});
