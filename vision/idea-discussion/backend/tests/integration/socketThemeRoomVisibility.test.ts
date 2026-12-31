/**
 * Socket.IO のテーマのルームを、参加者に見せているテーマだけ購読できること の結合テスト
 *
 * 目的: 準備中・アーカイブ済みのテーマのルームには入れず、公開中・受付終了のテーマのルームには
 *       今までどおり入れることを確かめる。
 * 背景: テーマのルームには、抽出した意見の文が届く。REST API が参加者に 404 で返すテーマは、
 *       ルームも購読させない。
 * 仕組み: 本物の Socket.IO のサーバーとクライアント、本物の MongoDB。
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { Server } from "socket.io";
import { type Socket as ClientSocket, io as connect } from "socket.io-client";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";

import type { ThemeStatus } from "../../constants/themeStatuses.js";
import Theme from "../../models/Theme.js";
import { registerSocketHandlers } from "../../services/socketHandlers.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import { clearDb } from "./helpers.js";

let io: Server;
let client: ClientSocket;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  const httpServer = createServer();
  io = new Server(httpServer, { transports: ["websocket"] });
  registerSocketHandlers(io);
  await new Promise<void>((resolve) =>
    httpServer.listen(0, "127.0.0.1", resolve)
  );
  const { port } = httpServer.address() as AddressInfo;
  client = connect(`http://127.0.0.1:${port}`, {
    transports: ["websocket"],
    reconnection: false,
  });
  await new Promise<void>((resolve, reject) => {
    client.once("connect", resolve);
    client.once("connect_error", reject);
  });
});
afterEach(async () => {
  client.disconnect();
  await io.close();
});

/** 接続中のクライアントが入っているルーム（接続ごとに自動で作られる自分の ID のルームは除く） */
const joinedRooms = (): string[] => {
  const socket = io.sockets.sockets.get(client.id ?? "");
  if (!socket) throw new Error("クライアントが接続していない");
  return [...socket.rooms].filter((room) => room !== socket.id);
};

/** テーマを作り、ID を返す（題名は重ならないよう、テーマごとに変える） */
const themeWithStatus = async (status: ThemeStatus, title = "駅前の広場") => {
  const theme = await Theme.create({ title: `${title}（${status}）`, status });
  return String(theme._id);
};

/**
 * 先に送った購読の判定が済むまで待つ
 *
 * 断られた購読には応答が無いので、後から公開中のテーマを購読し、そのルームに入るのを待つ。
 * 判定は DB を 1 回読むだけなので、後から送った購読が済めば、先に送った購読も済んでいる。
 */
const waitForEarlierSubscriptions = async () => {
  const sentinel = await themeWithStatus("active", "川沿いの遊歩道");
  client.emit("subscribe-theme", sentinel);
  await vi.waitFor(() => expect(joinedRooms()).toContain(`theme:${sentinel}`));
  await new Promise((resolve) => setTimeout(resolve, 50));
  return `theme:${sentinel}`;
};

it.each(["active", "closed"] as const)(
  "%s のテーマのルームには入れること",
  async (status) => {
    const themeId = await themeWithStatus(status);

    client.emit("subscribe-theme", themeId);

    await vi.waitFor(() => expect(joinedRooms()).toEqual([`theme:${themeId}`]));
  }
);

it.each(["draft", "archived"] as const)(
  "%s のテーマのルームには入れないこと",
  async (status) => {
    const themeId = await themeWithStatus(status);

    client.emit("subscribe-theme", themeId);
    const sentinelRoom = await waitForEarlierSubscriptions();

    expect(joinedRooms()).toEqual([sentinelRoom]);
  }
);

it("存在しないテーマのルームには入れないこと", async () => {
  client.emit("subscribe-theme", String(new mongoose.Types.ObjectId()));
  const sentinelRoom = await waitForEarlierSubscriptions();

  expect(joinedRooms()).toEqual([sentinelRoom]);
});

it("購読の判定を待つ間に解除したら、ルームに入らないこと", async () => {
  // 前提: 参加者が、テーマのページを開いてすぐに離れた（購読と解除が続けて届く）
  const themeId = await themeWithStatus("active");

  client.emit("subscribe-theme", themeId);
  client.emit("unsubscribe-theme", themeId);
  const sentinelRoom = await waitForEarlierSubscriptions();

  expect(joinedRooms()).toEqual([sentinelRoom]);
});
