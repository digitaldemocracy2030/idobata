// 結合テストの共通の道具。
// 本物の MongoDB（mongodb-memory-server-core が起動する mongod）と本物の Express（app.js）を使う。
// LLM と Socket.IO だけは、各テストファイルの vi.mock で差し替える（fakeLlm.js）。

import { MongoMemoryServer } from "mongodb-memory-server-core";
import mongoose from "mongoose";
import request from "supertest";

// 本番の compose（deploy/vision/compose.yml）の mongo:7 に合わせる。
// 初回だけ mongod をダウンロードするので時間がかかる。
const MONGODB_VERSION = "7.0.50";

// MongoDB 7.0 には Ubuntu 24.04（GitHub Actions の ubuntu-latest）向けと、
// Debian 12 の aarch64 向けの配布物が無い。Ubuntu 22.04 向けの版は x86_64・aarch64 の両方にあり、
// OpenSSL 3 があれば Ubuntu 24.04 や Debian 12（node の Docker イメージ）でも動くので、それを使う
process.env.MONGOMS_DISTRO ??= "ubuntu-22.04";

// mongod の起動とダウンロードを待つ時間
export const DB_STARTUP_TIMEOUT = 180_000;

// 管理者の作成とログインに要る環境変数。app.js を読み込む前に設定する
export const TEST_ENV = {
  JWT_SECRET: "test-jwt-secret",
  JWT_EXPIRES_IN: "1h",
  ADMIN_BOOTSTRAP_TOKEN: "test-bootstrap-token",
  PASSWORD_PEPPER: "test-pepper",
};

export function setTestEnv() {
  Object.assign(process.env, TEST_ENV);
}

let mongod;

export async function startDb() {
  mongod = await MongoMemoryServer.create({
    binary: { version: MONGODB_VERSION },
  });
  await mongoose.connect(mongod.getUri());
}

export async function stopDb() {
  await mongoose.disconnect();
  await mongod?.stop();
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
export async function waitFor(check, { timeout = 5000, interval = 50 } = {}) {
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
      title: "駅前の広場をどう使うか",
      slug: `plaza-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      description: "テスト用のテーマ",
      isActive: true,
      ...overrides,
    })
    .expect(201);
  return res.body._id;
}
