/**
 * テスト用の HTTP サーバーを 127.0.0.1 で起動し、supertest でリクエストを送るヘルパー（issue #279, #261）
 *
 * 目的: ルートのテストで、リクエストが必ずテスト対象のアプリに届くようにする。
 * 背景: supertest にアプリ（express()）を直接渡すと、supertest は `listen(0)` でサーバーを「::」（IPv4 と IPv6 の両方）で
 *       待ち受け、リクエストを `127.0.0.1:<ポート>` へ送る。macOS では、ほかのプロセスが 127.0.0.1 だけで待ち受けている
 *       ポートを、「::」のサーバーが重ねて使えてしまう。そのポートが割り当てられると、リクエストはそのプロセスに届き、
 *       期待と違う 404・401 等が返る。テストを並列で実行し、サーバーを多く起動するほど起きやすい。
 *       127.0.0.1 で待ち受ければ、OS はほかのプロセスが 127.0.0.1 で使っているポートを割り当てない。
 * 使い方: `request(await listenOnLoopback(app)).get("/api/...")` のように使う。
 *         supertest を直接 import せず、このファイルの `request` を使う（biome.json の noRestrictedImports で強制している）。
 * 注意: このファイルを import したテストファイルでは、各テストの後に、そのテストで起動したサーバーをすべて閉じる。
 */
import http from "node:http";
import supertest from "supertest";
import { afterEach } from "vitest";

/** ループバックアドレス（IPv4）。supertest はリクエストをこのアドレスへ送る */
const LOOPBACK_ADDRESS = "127.0.0.1";

/** listenOnLoopback が返す、127.0.0.1 で待ち受け中のサーバー */
export type LoopbackServer = http.Server & {
  readonly __listeningOnLoopback: true;
};

/** 型ガード: 127.0.0.1 で待ち受け中のサーバーかを、実際の待ち受けアドレスで確かめる */
const isLoopbackServer = (server: http.Server): server is LoopbackServer => {
  const address = server.address();
  return (
    server.listening &&
    address !== null &&
    typeof address !== "string" &&
    address.address === LOOPBACK_ADDRESS
  );
};

/** このテストファイルで起動し、まだ閉じていないサーバー */
const openServers = new Set<http.Server>();

afterEach(async () => {
  const servers = [...openServers];
  openServers.clear();
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          // supertest のリクエストの接続が残っていても、待たずに閉じる
          server.closeAllConnections();
          server.close((error) => (error ? reject(error) : resolve()));
        })
    )
  );
});

/**
 * アプリを 127.0.0.1 の空いているポートで待ち受けさせ、待ち受けを始めたサーバーを返す
 *
 * @param app - テスト対象の Express アプリ（http.createServer に渡せるリクエストハンドラー）
 * @returns 127.0.0.1 で待ち受け中のサーバー。テストの後に自動で閉じる
 * @throws 待ち受けに失敗した場合
 */
export const listenOnLoopback = async (
  app: http.RequestListener
): Promise<LoopbackServer> => {
  const server = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, LOOPBACK_ADDRESS, () => {
      server.off("error", reject);
      resolve();
    });
  });
  openServers.add(server);
  if (!isLoopbackServer(server)) {
    throw new Error(
      `テスト用のサーバーを ${LOOPBACK_ADDRESS} で待ち受けられませんでした`
    );
  }
  return server;
};

/**
 * 127.0.0.1 で待ち受け中のサーバーへ、supertest でリクエストを送る
 *
 * 注意: アプリ（express()）を直接受け取らない。受け取ると supertest が「::」で待ち受けるため（このファイルの冒頭を参照）。
 *
 * @param server - listenOnLoopback が返したサーバー
 * @returns supertest のリクエストの組み立て口（get・post 等）
 */
export const request = (server: LoopbackServer) => supertest(server);
