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

/** テーマの公開状態を DB から読めなかったとき、確かめ直すまでに待つ時間 */
const THEME_CHECK_RETRY_DELAYS_MS = [1_000, 5_000, 15_000];

/**
 * クライアントが送った値を、テーマ・スレッドの ID として読む
 * @param value - クライアントが送った値（未検証）
 * @returns 正しい形式の ID。それ以外は null
 */
const parseRoomId = (value: unknown): string | null =>
  typeof value === "string" && OBJECT_ID_PATTERN.test(value) ? value : null;

/**
 * テーマのルームを購読させてよいかを確かめる。DB を読めなかったときは、間を空けて確かめ直す
 *
 * 画面は、購読に失敗したことを知らされず、つなぎ直すまで購読を送り直さない。一時的に DB を読めなかった
 * だけで、公開中のテーマの通知が届かないままになるのを防ぐ。
 *
 * @param isWanted - この購読がまだ要るか。要らなくなったら、確かめ直さない
 * @returns 購読させてよければ true。断るか、もう要らなければ false
 * @throws 最後まで DB を読めなかった場合
 */
const checkThemeWithRetry = async (
  themeId: string,
  isWanted: () => boolean
): Promise<boolean> => {
  for (const delayMs of THEME_CHECK_RETRY_DELAYS_MS) {
    try {
      return await isThemeOpenToSubscription(themeId);
    } catch (error) {
      console.warn("Failed to read the theme status. Retrying:", error);
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (!isWanted()) return false;
  }
  return isThemeOpenToSubscription(themeId);
};

/**
 * 接続ごとのイベント処理を登録する（server.ts から呼び出す）
 * @param io - Socket.IO の Server インスタンス
 */
export function registerSocketHandlers(io: Server): void {
  io.on("connection", (socket) => {
    console.log(`Socket connected: ${socket.id}`);

    // この接続が、いま購読したいテーマと、その最後の要求の印。購読してよいかの確かめ（DB）を待つ間に、解除や
    // 次の購読が届くことがある。確かめの後は、自分が最後の要求のときだけルームに入る
    const latestThemeRequests = new Map<string, symbol>();

    // テーマのルームは、参加者に見せているテーマ（公開中・受付終了）だけ購読できる。
    // テーマのルームには意見の文が届くため、準備中・アーカイブ済みのテーマは購読させない。
    socket.on("subscribe-theme", async (payload: unknown) => {
      const themeId = parseRoomId(payload);
      if (themeId === null) {
        console.warn(`Socket ${socket.id} sent an invalid theme ID`);
        return;
      }
      const request = Symbol(themeId);
      latestThemeRequests.set(themeId, request);
      const isLatest = () =>
        socket.connected && latestThemeRequests.get(themeId) === request;

      try {
        const isOpen = await checkThemeWithRetry(themeId, isLatest);
        if (!isLatest()) return;
        if (!isOpen) {
          console.warn(`Socket ${socket.id} was denied a theme subscription`);
          return;
        }
        console.log(`Socket ${socket.id} subscribing to theme: ${themeId}`);
        socket.join(`theme:${themeId}`);
      } catch (error) {
        console.error(
          "Socket %s failed to authorize a theme subscription:",
          socket.id,
          error
        );
      } finally {
        // 済んだ要求を残さない（ID を次々に送られても、覚えておく量が増えないように）
        if (latestThemeRequests.get(themeId) === request) {
          latestThemeRequests.delete(themeId);
        }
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
      latestThemeRequests.delete(themeId);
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
