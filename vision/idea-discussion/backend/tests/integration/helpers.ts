/**
 * 結合テストの共通の道具（本家 PR #533・#537 の helpers.js を TypeScript 版に移したもの）
 *
 * 目的: 本物の MongoDB（tests/db/globalSetup.ts が起動する mongod）と、本物の Express（app.ts）を通して
 *       API を外から呼ぶ。LLM・Socket.IO・抽出の非同期処理だけは、各テストファイルの vi.mock で差し替える。
 * 注意: app.ts は読み込み時に環境変数（回数制限の上限など）を読むので、setTestEnv() の後に動的 import する。
 *       DB への接続・切断は tests/db/realMongo.ts を使う（テストファイルごとに別のデータベース名）。
 */
import { randomUUID } from "node:crypto";
import type { Express } from "express";
import mongoose from "mongoose";
import { listenOnLoopback, request } from "../helpers/loopbackServer.js";

/** 管理者の作成とログインに要る環境変数。app.ts を読み込む前に設定する */
export const TEST_ENV = {
  JWT_SECRET: "integration-test-jwt-secret-0123456789abcdef",
  JWT_EXPIRES_IN: "1h",
  ADMIN_BOOTSTRAP_TOKEN: "integration-test-bootstrap-token",
  PASSWORD_PEPPER: "integration-test-pepper",
  // 回数制限は外す（0 で無効）。結合テストはログインの失敗やチャットを短い間に繰り返すので、
  // 制限が効くと後のテストが 429 で落ちる。回数制限そのものは tests/rateLimiters.test.ts が確かめる
  RATE_LIMIT_API_PER_IP_PER_MINUTE: "0",
  RATE_LIMIT_LOGIN_FAILURES_PER_15_MINUTES: "0",
  RATE_LIMIT_CHAT_PER_USER_PER_MINUTE: "0",
  RATE_LIMIT_CHAT_PER_USER_PER_DAY: "0",
  RATE_LIMIT_CHAT_PER_IP_PER_MINUTE: "0",
  RATE_LIMIT_CHAT_PER_IP_PER_DAY: "0",
  RATE_LIMIT_PARTICIPANT_WRITE_PER_USER_PER_MINUTE: "0",
  RATE_LIMIT_PROFILE_IMAGE_PER_IP_PER_HOUR: "0",
  RATE_LIMIT_GENERATION_PER_ADMIN_PER_15_MINUTES: "0",
  RATE_LIMIT_SEARCH_PER_ADMIN_PER_15_MINUTES: "0",
} as const;

/** TEST_ENV を process.env に設定する */
export const setTestEnv = (): void => {
  Object.assign(process.env, TEST_ENV);
};

/** テストどうしが影響し合わないよう、全コレクションの中身を消す（インデックスは残す） */
export const clearDb = async (): Promise<void> => {
  const db = mongoose.connection.db;
  if (!db) throw new Error("clearDb: MongoDB に接続していない");
  for (const collection of await db.collections()) {
    await collection.deleteMany({});
  }
};

/** アプリを 127.0.0.1 で待ち受けさせ、supertest のリクエストを作る */
export const api = async (app: Express) => request(await listenOnLoopback(app));

/** 最初の管理者（admin の役割） */
export const FIRST_ADMIN = {
  name: "運営 花子",
  email: "hanako@example.com",
  password: "correct horse battery staple",
} as const;

/**
 * 最初の管理者を作ってログインし、Authorization ヘッダーの値を返す
 * @param app - app.ts の Express アプリ
 */
export const loginAsFirstAdmin = async (app: Express): Promise<string> => {
  await (await api(app))
    .post("/api/auth/initialize")
    .set("x-admin-bootstrap-token", TEST_ENV.ADMIN_BOOTSTRAP_TOKEN)
    .send(FIRST_ADMIN)
    .expect(201);
  return login(app, FIRST_ADMIN.email, FIRST_ADMIN.password);
};

/**
 * ログインし、Authorization ヘッダーの値を返す
 * @param app - app.ts の Express アプリ
 */
export const login = async (
  app: Express,
  email: string,
  password: string
): Promise<string> => {
  const res = await (await api(app))
    .post("/api/auth/login")
    .send({ email, password })
    .expect(200);
  return `Bearer ${res.body.token}`;
};

/**
 * 管理者としてテーマを作り、その ID を返す。既定では参加を受け付ける状態（active）にする
 * @param app - app.ts の Express アプリ
 * @param auth - 管理者の Authorization ヘッダーの値
 * @param overrides - 本文に上書きする項目
 */
export const createTheme = async (
  app: Express,
  auth: string,
  overrides: Record<string, unknown> = {}
): Promise<string> => {
  const res = await (await api(app))
    .post("/api/themes")
    .set("Authorization", auth)
    .send({
      // テーマの title は一意なので、呼ぶたびに変える
      title: `駅前の広場をどう使うか ${randomUUID().slice(0, 8)}`,
      description: "結合テスト用のテーマ",
      status: "active",
      ...overrides,
    })
    .expect(201);
  return String(res.body._id);
};
