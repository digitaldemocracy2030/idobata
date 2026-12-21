// 結合テストの mongod を、テストの実行全体で 1 つだけ起動する。
// テストファイルごとに起動すると、並行して走るファイルが同時に mongod をダウンロードしようとして、
// ダウンロードの lock がぶつかる（初回の CI で起きた）。各ファイルは別のデータベース名で同じ mongod を使う。

import { MongoMemoryServer } from "mongodb-memory-server-core";

// 本番の compose（deploy/vision/compose.yml）の mongo:7 に合わせる。
// 初回だけ mongod（約 80MB）をダウンロードするので時間がかかる。
const MONGODB_VERSION = "7.0.50";

// MongoDB 7.0 には Ubuntu 24.04（GitHub Actions の ubuntu-latest）向けと、
// Debian 12 の aarch64 向けの配布物が無い。Ubuntu 22.04 向けの版は x86_64・aarch64 の両方にあり、
// OpenSSL 3 があれば Ubuntu 24.04 や Debian 12（node の Docker イメージ）でも動くので、それを使う
process.env.MONGOMS_DISTRO ??= "ubuntu-22.04";

export default async function setup({ provide }) {
  const mongod = await MongoMemoryServer.create({
    binary: { version: MONGODB_VERSION },
  });
  provide("mongoUri", mongod.getUri());
  return async () => {
    await mongod.stop();
  };
}
