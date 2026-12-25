// 本物の Socket.IO のサーバーとクライアントを 127.0.0.1 でつなぎ、購読の値の扱いを確かめる
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { registerSocketHandlers } from "../services/socketHandlers.js";

const id = "650000000000000000000001";
let io;
let client;

const serverSocket = () => io.sockets.sockets.get(client.id);
const joinedRooms = () =>
  [...serverSocket().rooms].filter((room) => room !== client.id);

beforeEach(async () => {
  const httpServer = createServer();
  io = new Server(httpServer);
  registerSocketHandlers(io);
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  client = connect(`http://127.0.0.1:${httpServer.address().port}`, {
    transports: ["websocket"],
    reconnection: false,
  });
  await new Promise((resolve, reject) => {
    client.once("connect", resolve);
    client.once("connect_error", reject);
  });
});

afterEach(async () => {
  client.disconnect();
  await io.close();
});

describe.each(["theme", "thread"])("%s の購読", (room) => {
  test("ID を送るとルームに入り、解除すると出る", async () => {
    client.emit(`subscribe-${room}`, id);
    await vi.waitFor(() => expect(joinedRooms()).toEqual([`${room}:${id}`]));

    client.emit(`unsubscribe-${room}`, id);
    await vi.waitFor(() => expect(joinedRooms()).toEqual([]));
  });

  test.each(["subscribe", "unsubscribe"])(
    "%s に ID でない値を送られても、例外を投げず、ルームに入れない",
    (action) => {
      const [handler] = serverSocket().listeners(`${action}-${room}`);

      for (const value of [
        { toString: null },
        null,
        undefined,
        42,
        [id],
        "",
        `${id}\nログに見せかけた行`,
      ]) {
        // 例外が投げられると、本番ではプロセスごと止まる
        expect(() => handler(value)).not.toThrow();
      }
      expect(joinedRooms()).toEqual([]);
    }
  );
});
