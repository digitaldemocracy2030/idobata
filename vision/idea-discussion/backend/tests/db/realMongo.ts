/**
 * 本物の MongoDB を使うテストの共通の道具
 *
 * 目的: globalSetup.ts が起動した mongod に、テストファイルごとに別のデータベース名で接続・切断する。
 * 注意: 並行して走るテストファイルどうしが干渉しないよう、データベース名に UUID を付ける。
 */
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { inject } from "vitest";

/** 初回の mongod のダウンロードを待つ時間 */
export const DB_STARTUP_TIMEOUT_MS = 180_000;

/** テストファイル専用のデータベースに接続し、一意インデックスが作られ終わるまで待つ */
export const connectTestDb = async (): Promise<void> => {
  await mongoose.connect(inject("mongoUri"), {
    dbName: `test-${randomUUID()}`,
  });
  // 一意インデックスは接続のあと非同期で作られる。作られる前だと重複が通ってしまうため待つ
  await Promise.all(
    Object.values(mongoose.models).map((model) => model.init())
  );
};

/** テストファイル専用のデータベースを消して切断する */
export const disconnectTestDb = async (): Promise<void> => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
};
