/**
 * 形のおかしいトークンを、管理者の API が受け付けないことの結合テスト
 *
 * 目的: トークンの id は、ユーザーを DB から引く条件にそのまま使われる。署名が合っていても、
 *       id が文字列の ObjectId でないトークン（{ $ne: null } など）で管理者として通らないことを、
 *       本物の Express と MongoDB で確かめる。
 */
import type { Express } from "express";
import jwt from "jsonwebtoken";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  TEST_ENV,
  api,
  clearDb,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(clearDb);

const listUsersWith = async (token: string) =>
  (await api(app))
    .get("/api/auth/users")
    .set("Authorization", `Bearer ${token}`);

it("id が { $ne: null } のトークンは、署名が合っていても 401 になる", async () => {
  await loginAsFirstAdmin(app);
  const forged = jwt.sign({ id: { $ne: null } }, TEST_ENV.JWT_SECRET, {
    expiresIn: "1h",
  });
  expect((await listUsersWith(forged)).status).toBe(401);
});

it("ログインで受け取ったトークンは、そのまま使える", async () => {
  const auth = await loginAsFirstAdmin(app);
  const response = await (await api(app))
    .get("/api/auth/users")
    .set("Authorization", auth);
  expect(response.status).toBe(200);
});
