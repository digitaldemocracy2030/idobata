// 結合テストの共通の道具。
// 本物の MongoDB（mongodb-memory-server-core が起動する mongod）と本物の Express（app.js）を使う。
// LLM と Socket.IO だけは、各テストファイルの vi.mock で差し替える（fakeLlm.js）。

import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import request from "supertest";
import { inject } from "vitest";

// mongod は globalSetup.js が 1 つだけ起動する。初回のダウンロードを待つ時間
export const DB_STARTUP_TIMEOUT = 180_000;

// 管理者の作成とログインに要る環境変数。app.js を読み込む前に設定する
export const TEST_ENV = {
  JWT_SECRET: "test-jwt-secret",
  JWT_EXPIRES_IN: "1h",
  ADMIN_BOOTSTRAP_TOKEN: "test-bootstrap-token",
  PASSWORD_PEPPER: "test-pepper",
  // 回数制限は外す（0 で無効）。結合テストはログインの失敗やチャットを短い間に繰り返すので、
  // 制限が効くと後のテストが 429 で落ちる。回数制限そのものは middleware/rateLimit.test.js が確かめる
  RATE_LIMIT_LOGIN_FAILURES_PER_15_MINUTES: "0",
  RATE_LIMIT_CHAT_PER_USER_PER_MINUTE: "0",
  RATE_LIMIT_CHAT_PER_IP_PER_MINUTE: "0",
  RATE_LIMIT_CHAT_PER_IP_PER_DAY: "0",
};

export function setTestEnv() {
  Object.assign(process.env, TEST_ENV);
}

// テストファイルごとに別のデータベースを使う（並行して走るファイルどうしが干渉しないように）
export async function startDb() {
  await mongoose.connect(inject("mongoUri"), {
    dbName: `test-${randomUUID()}`,
  });
  // 一意のインデックス（Theme の title・slug など）は、接続のあと非同期で作られる。
  // 作られる前のテストでは重複が通ってしまい、結果がタイミングで変わるので、作り終わるまで待つ
  await Promise.all(
    Object.values(mongoose.models).map((model) => model.init())
  );
}

export async function stopDb() {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

// テストどうしが影響し合わないよう、全コレクションの中身を消す（インデックスは残す）
export async function clearDb() {
  const collections = await mongoose.connection.db.collections();
  for (const collection of collections) {
    await collection.deleteMany({});
  }
}

// 非同期の処理（チャットのあとの抽出など）が終わるのを待つ。
// check が真になる値を返すまで繰り返し、時間内に返らなければ失敗させる
export async function waitFor(check, { timeout = 15_000, interval = 50 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) {
      throw new Error(`waitFor: ${timeout}ms 待っても条件が満たされなかった`);
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

const ADMIN = {
  name: "テスト管理者",
  email: "admin@example.com",
  password: "correct horse battery staple",
};

// 最初の管理者を作ってログインし、Authorization ヘッダーの値を返す
export async function loginAsAdmin(app) {
  await request(app)
    .post("/api/auth/initialize")
    .set("x-admin-bootstrap-token", TEST_ENV.ADMIN_BOOTSTRAP_TOKEN)
    .send(ADMIN)
    .expect(201);
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email: ADMIN.email, password: ADMIN.password })
    .expect(200);
  return `Bearer ${res.body.token}`;
}

// 管理者としてテーマを作り、その ID を返す
export async function createTheme(app, auth, overrides = {}) {
  const res = await request(app)
    .post("/api/themes")
    .set("Authorization", auth)
    .send({
      // Theme の title は一意なので、呼ぶたびに変える
      title: `駅前の広場をどう使うか ${randomUUID().slice(0, 8)}`,
      slug: `plaza-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      description: "テスト用のテーマ",
      isActive: true,
      ...overrides,
    })
    .expect(201);
  return res.body._id;
}
