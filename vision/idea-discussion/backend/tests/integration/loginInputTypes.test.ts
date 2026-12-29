/**
 * ログインと管理者の作成が、文字列でない値を受け付けないことの結合テスト
 *
 * 目的: 本文の email に配列を送ると、mongoose が検索の条件を「候補のどれか」（$in）に変える。
 *       $ で始まるキーの拒否（jsonParser）は配列を止めないので、入口で型を確かめる。
 *       通してしまうと、1 回の要求で何千件ものメールアドレスを試せ、ログインの失敗の回数制限が、
 *       登録済みのアドレス探しに効かなくなる。
 */
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import AdminUser from "../../models/AdminUser.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  FIRST_ADMIN,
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

const postLogin = async (body: object) =>
  (await api(app)).post("/api/auth/login").send(body);

describe("ログイン", () => {
  it("email が配列なら、正しいアドレスとパスワードが入っていても 400 で断る", async () => {
    await loginAsFirstAdmin(app);

    const response = await postLogin({
      email: ["guess@example.com", FIRST_ADMIN.email],
      password: FIRST_ADMIN.password,
    });

    expect(response.status).toBe(400);
    expect(response.body.token).toBeUndefined();
    expect(response.body.user).toBeUndefined();
  });

  it("password が配列なら 400 で断る", async () => {
    await loginAsFirstAdmin(app);

    const response = await postLogin({
      email: FIRST_ADMIN.email,
      password: [FIRST_ADMIN.password],
    });

    expect(response.status).toBe(400);
  });

  it("文字列のメールアドレスとパスワードなら、これまでどおりログインできる", async () => {
    await loginAsFirstAdmin(app);

    const response = await postLogin({
      email: FIRST_ADMIN.email,
      password: FIRST_ADMIN.password,
    });

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe(FIRST_ADMIN.email);
  });
});

describe("管理者の作成", () => {
  it("最初の管理者の作成は、email が配列なら 400 で断り、アカウントを作らない", async () => {
    const response = await (await api(app))
      .post("/api/auth/initialize")
      .set("x-admin-bootstrap-token", TEST_ENV.ADMIN_BOOTSTRAP_TOKEN)
      .send({ ...FIRST_ADMIN, email: [FIRST_ADMIN.email] });

    expect(response.status).toBe(400);
    expect(await AdminUser.countDocuments()).toBe(0);
  });

  it("管理者の追加は、email が配列なら 400 で断り、アカウントを作らない", async () => {
    const auth = await loginAsFirstAdmin(app);

    const response = await (await api(app))
      .post("/api/auth/users")
      .set("Authorization", auth)
      .send({
        name: "運営 次郎",
        email: ["jiro@example.com", FIRST_ADMIN.email],
        password: "another correct horse battery",
        role: "editor",
      });

    expect(response.status).toBe(400);
    expect(await AdminUser.countDocuments()).toBe(1);
  });
});
