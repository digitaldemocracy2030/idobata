/**
 * 本物の MongoDB を使うテストのための mongod を、テストの実行全体で 1 つだけ起動する
 *
 * 目的: モデルの保存時のフックなど、モックでは確かめられない Mongoose の振る舞いを本物の DB で検証する。
 * 注意: テストファイルごとに起動すると、並行して走るファイルが同時に mongod をダウンロードしようとして
 *       ダウンロードの lock がぶつかる。各ファイルは別のデータベース名で同じ mongod を使う（realMongo.ts）。
 *       初回だけ mongod（約 80MB）をダウンロードするため時間がかかる（~/.cache/mongodb-binaries に保存される）。
 */
import { MongoMemoryServer } from "mongodb-memory-server-core";
import type { TestProject } from "vitest/node";

/** 本番の compose（deploy/vision/compose.yml）の mongo:7 に合わせる */
const MONGODB_VERSION = "7.0.50";

// MongoDB 7.0 には Ubuntu 24.04（GitHub Actions の ubuntu-latest）向けの配布物が無い。
// Ubuntu 22.04 向けの版は OpenSSL 3 があれば Ubuntu 24.04 でも動くので、それを使う
process.env.MONGOMS_DISTRO ??= "ubuntu-22.04";

declare module "vitest" {
  export interface ProvidedContext {
    /** globalSetup が起動した mongod の接続先 */
    mongoUri: string;
  }
}

export default async function setup(project: TestProject) {
  const mongod = await MongoMemoryServer.create({
    binary: { version: MONGODB_VERSION },
  });
  project.provide("mongoUri", mongod.getUri());
  return async () => {
    await mongod.stop();
  };
}
