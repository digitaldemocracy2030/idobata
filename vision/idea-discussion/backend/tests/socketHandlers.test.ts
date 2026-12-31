/**
 * Socket.IO の接続ごとのイベント処理のテスト
 *
 * 目的: 購読・購読の解除に、文字列の ID 以外の値が送られてもサーバーが動き続けることと、
 *       正しい値ならルームへの出入りができることを検証する。
 * 前提: 本物の Socket.IO のサーバーを 127.0.0.1 で動かし、本物のクライアントでつなぐ。
 *       スレッドの持ち主の確認（authorizeThreadSubscription）が読む ChatThread モデルと、
 *       テーマの公開状態の確認（isThemeOpenToSubscription）が読む Theme モデルだけをモックする。
 *       公開状態ごとの購読の可否は、本物の DB で tests/integration/socketThemeRoomVisibility.test.ts が確かめる。
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "socket.io";
import { type Socket as ClientSocket, io as connect } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../models/ChatThread.js", () => ({ default: { findById: vi.fn() } }));
vi.mock("../models/Theme.js", () => ({ default: { findById: vi.fn() } }));

import ChatThread from "../models/ChatThread.js";
import Theme from "../models/Theme.js";
import { registerSocketHandlers } from "../services/socketHandlers.js";

const themeId = "650000000000000000000001";
const threadId = "650000000000000000000099";
const ownerUserId = "uuid-営業部の佐藤さんの端末";

let io: Server;
let client: ClientSocket;

/** 接続中のクライアントが入っているルーム（接続ごとに自動で作られる自分の ID のルームは除く） */
const joinedRooms = (): string[] => {
  const socket = io.sockets.sockets.get(client.id ?? "");
  if (!socket) throw new Error("クライアントが接続していない");
  return [...socket.rooms].filter((room) => room !== socket.id);
};

beforeEach(async () => {
  vi.mocked(ChatThread.findById).mockReturnValue({
    select: () => ({
      lean: vi.fn().mockResolvedValue({ _id: threadId, userId: ownerUserId }),
    }),
  } as never);
  // テーマは公開中（参加者に見せている）
  vi.mocked(Theme.findById).mockReturnValue({
    select: () => ({
      lean: vi.fn().mockResolvedValue({ _id: themeId, status: "active" }),
    }),
  } as never);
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

describe("購読と購読の解除", () => {
  test("テーマの ID を送ると、テーマのルームに入り、解除すると出ること", async () => {
    client.emit("subscribe-theme", themeId);
    await vi.waitFor(() => expect(joinedRooms()).toEqual([`theme:${themeId}`]));

    client.emit("unsubscribe-theme", themeId);
    await vi.waitFor(() => expect(joinedRooms()).toEqual([]));
  });

  test("スレッドの持ち主は、スレッドのルームに入り、解除すると出ること", async () => {
    client.emit("subscribe-thread", { threadId, userId: ownerUserId });
    await vi.waitFor(() =>
      expect(joinedRooms()).toEqual([`thread:${threadId}`])
    );

    client.emit("unsubscribe-thread", threadId);
    await vi.waitFor(() => expect(joinedRooms()).toEqual([]));
  });

  test("持ち主でない userId では、スレッドのルームに入れないこと", async () => {
    client.emit("subscribe-thread", {
      threadId,
      userId: "uuid-鈴木さんの端末",
    });
    // 後から送った購読が済めば、先に送った購読の判定も済んでいる
    client.emit("subscribe-thread", { threadId: "形式の違う ID" });
    client.emit("subscribe-theme", themeId);
    await vi.waitFor(() => expect(joinedRooms()).toContain(`theme:${themeId}`));
    await new Promise((resolve) => setImmediate(resolve));

    expect(joinedRooms()).toEqual([`theme:${themeId}`]);
  });
});

describe("テーマの公開状態の確かめ", () => {
  /** テーマの公開状態の読み取りを、呼ばれた順に、渡した約束の結果にする */
  const readThemeStatusAs = (...reads: Array<() => Promise<unknown>>) => {
    for (const lean of reads) {
      vi.mocked(Theme.findById).mockReturnValueOnce({
        select: () => ({ lean }),
      } as never);
    }
  };
  const active = { _id: themeId, status: "active" };

  test("解除してから購読し直したら、前の購読の確かめが後から断られても、ルームに入ること", async () => {
    // 前提: 1 回目の確かめの間は準備中で、購読し直すまでの間に公開された
    const answers: Array<(theme: unknown) => void> = [];
    const answerLater = () =>
      new Promise((resolve) => {
        answers.push(resolve);
      });
    readThemeStatusAs(answerLater, answerLater);

    client.emit("subscribe-theme", themeId);
    client.emit("unsubscribe-theme", themeId);
    client.emit("subscribe-theme", themeId);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[0]({ ...active, status: "draft" });
    await new Promise((resolve) => setImmediate(resolve));
    answers[1](active);

    await vi.waitFor(() => expect(joinedRooms()).toEqual([`theme:${themeId}`]));
  });

  test("DB を 1 回読めなくても、確かめ直してルームに入ること", async () => {
    readThemeStatusAs(() => Promise.reject(new Error("読めない")));

    client.emit("subscribe-theme", themeId);

    await vi.waitFor(
      () => expect(joinedRooms()).toEqual([`theme:${themeId}`]),
      { timeout: 4000 }
    );
  });

  test("確かめ直すのを待つ間に解除したら、ルームに入らず、もう読まないこと", async () => {
    vi.mocked(Theme.findById).mockClear();
    readThemeStatusAs(() => Promise.reject(new Error("読めない")));

    client.emit("subscribe-theme", themeId);
    await vi.waitFor(() => expect(Theme.findById).toHaveBeenCalledTimes(1));
    client.emit("unsubscribe-theme", themeId);
    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect(joinedRooms()).toEqual([]);
    expect(Theme.findById).toHaveBeenCalledTimes(1);
  });
});

describe("ID の形でない値", () => {
  test.each([
    "subscribe-theme",
    "subscribe-thread",
    "unsubscribe-theme",
    "unsubscribe-thread",
  ])(
    "%s に文字列にできない値などを送られても、例外を投げず、次の購読を受け付けること",
    async (eventName) => {
      const socket = io.sockets.sockets.get(client.id ?? "");
      const handlers = socket?.listeners(eventName) ?? [];
      expect(handlers).toHaveLength(1);

      for (const value of [
        { toString: null },
        { threadId: { toString: null }, userId: ownerUserId },
        null,
        undefined,
        42,
        [themeId],
        "",
        `${themeId}\nログに見せかけた行`,
      ]) {
        // 例外が投げられると、本番ではプロセスごと止まる
        await expect((async () => handlers[0](value))()).resolves.not.toThrow();
      }
      expect(joinedRooms()).toEqual([]);

      client.emit("subscribe-theme", themeId);
      await vi.waitFor(() =>
        expect(joinedRooms()).toEqual([`theme:${themeId}`])
      );
    }
  );
});
