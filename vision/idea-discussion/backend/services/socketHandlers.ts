/**
 * Socket.IO の接続ごとのイベント処理
 *
 * 目的: 利用者画面からの購読・購読の解除（テーマ・スレッドのルーム）を受け付ける。
 *       テーマのルームは参加者に見せているテーマだけ、スレッドのルームは持ち主だけが購読できる。
 * 注意: イベントの値は、ログインしていない人も自由に作って送れる。ハンドラの中で例外が投げられると
 *       プロセスごと止まるため、文字列の ID と確かめるまで、ログへの埋め込み（文字列への変換）にも使わない。
 *       server.ts は読み込むだけで DB につなぎポートを開くため、テストできるようにこのファイルに分けている。
 */

import type { Server } from "socket.io";
import {
  authorizeThreadSubscription,
  isThemeOpenToSubscription,
} from "./socketService.js";

/** MongoDB の ObjectId を表す 24 桁の 16 進数 */
const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i;

/**
 * クライアントが送った値を、テーマ・スレッドの ID として読む
 * @param value - クライアントが送った値（未検証）
 * @returns 正しい形式の ID。それ以外は null
 */
const parseRoomId = (value: unknown): string | null =>
  typeof value === "string" && OBJECT_ID_PATTERN.test(value) ? value : null;

/**
 * 接続ごとのイベント処理を登録する（server.ts から呼び出す）
 * @param io - Socket.IO の Server インスタンス
 */
export function registerSocketHandlers(io: Server): void {
  io.on("connection", (socket) => {
    console.log(`Socket connected: ${socket.id}`);

    // この接続が、いま購読したいテーマ。購読してよいかの確かめ（DB）を待つ間に解除が届いたとき、
    // 確かめの後でルームに入ってしまわないように覚えておく
    const wantedThemeIds = new Set<string>();

    // テーマのルームは、参加者に見せているテーマ（公開中・受付終了）だけ購読できる。
    // テーマのルームには意見の文が届くため、準備中・アーカイブ済みのテーマは購読させない。
    socket.on("subscribe-theme", async (payload: unknown) => {
      const themeId = parseRoomId(payload);
      if (themeId === null) {
        console.warn(`Socket ${socket.id} sent an invalid theme ID`);
        return;
      }
      wantedThemeIds.add(themeId);
      try {
        if (!(await isThemeOpenToSubscription(themeId))) {
          wantedThemeIds.delete(themeId);
          console.warn(`Socket ${socket.id} was denied a theme subscription`);
          return;
        }
        if (!wantedThemeIds.has(themeId)) return;
        console.log(`Socket ${socket.id} subscribing to theme: ${themeId}`);
        socket.join(`theme:${themeId}`);
      } catch (error) {
        wantedThemeIds.delete(themeId);
        console.error(
          "Socket %s failed to authorize a theme subscription:",
          socket.id,
          error
        );
      }
    });

    // スレッドのルームは、スレッドの持ち主の userId を示したときだけ購読できる。
    // スレッドのルームには本人の課題・解決策の抽出結果が届くため、他の参加者に購読させない。
    socket.on("subscribe-thread", async (payload: unknown) => {
      try {
        const threadId = await authorizeThreadSubscription(payload);
        if (threadId === null) {
          console.warn(`Socket ${socket.id} was denied a thread subscription`);
          return;
        }
        console.log(`Socket ${socket.id} subscribing to thread: ${threadId}`);
        socket.join(`thread:${threadId}`);
      } catch (error) {
        console.error(
          "Socket %s failed to authorize a thread subscription:",
          socket.id,
          error
        );
      }
    });

    socket.on("unsubscribe-theme", (payload: unknown) => {
      const themeId = parseRoomId(payload);
      if (themeId === null) return;
      console.log(`Socket ${socket.id} unsubscribing from theme: ${themeId}`);
      wantedThemeIds.delete(themeId);
      socket.leave(`theme:${themeId}`);
    });

    socket.on("unsubscribe-thread", (payload: unknown) => {
      const threadId = parseRoomId(payload);
      if (threadId === null) return;
      console.log(`Socket ${socket.id} unsubscribing from thread: ${threadId}`);
      socket.leave(`thread:${threadId}`);
    });

    socket.on("disconnect", () => {
      console.log(`Socket disconnected: ${socket.id}`);
    });
  });
}
