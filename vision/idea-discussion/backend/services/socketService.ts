/**
 * Socket.IO サービス
 *
 * 目的: Socket.IO の io インスタンスをラップし、テーマ・スレッドへのイベント送信を担う。
 * 注意: server.ts との循環依存を避けるため、io インスタンスは initSocketService() で注入する。
 *       initSocketService() を呼び出す前に emit 系関数を使用すると例外が発生する。
 *       スレッドのルームは、スレッドの持ち主の userId を示したときだけ購読できる
 *       （authorizeThreadSubscription を socketHandlers.ts の subscribe-thread で使う）。
 *       テーマのルームは、参加者に見せているテーマだけ購読できる
 *       （isThemeOpenToSubscription を socketHandlers.ts の subscribe-theme で使う）。
 */

import mongoose from "mongoose";
import type { Server } from "socket.io";
import { isHiddenFromParticipants } from "../constants/themeStatuses.js";
import ChatThread from "../models/ChatThread.js";
import Theme from "../models/Theme.js";

/** 注入された Socket.IO の io インスタンス */
let _io: Server | null = null;

/**
 * Socket.IO の io インスタンスを注入する（server.ts から呼び出す）
 * @param io - Socket.IO の Server インスタンス
 */
export function initSocketService(io: Server): void {
  _io = io;
}

/**
 * 注入済みの io インスタンスを取得する
 * @throws io が初期化されていない場合
 */
function getIo(): Server {
  if (!_io) {
    throw new Error(
      "[SocketService] io is not initialized. Call initSocketService(io) first."
    );
  }
  return _io;
}

/**
 * 抽出イベントを、テーマのルームとスレッドのルームに送る
 *
 * 注意: スレッドの指定がある場合、テーマのルームにはスレッドのルームの購読者を除いて送る。
 *       スレッドの持ち主は両方のルームを購読しているため、除かないと同じイベントが2回届く。
 *       イベントには送り先のルームの種類（room）を付ける。スレッドのルームは持ち主だけが購読できるため、
 *       受け取った側は room が "thread" なら自分の発言から抽出されたものだと判断できる。
 */
async function emitExtractionEvent(
  eventName: "new-extraction" | "extraction-update",
  themeId: string,
  threadId: string | null,
  type: string,
  data: object
): Promise<void> {
  console.log(
    `[SocketService] Emitting ${eventName} event for theme:${themeId}`
  );
  const themeRoom = getIo().to(`theme:${themeId}`);
  const recipients = threadId
    ? themeRoom.except(`thread:${threadId}`)
    : themeRoom;
  recipients.emit(eventName, { type, data, room: "theme" });

  if (threadId) {
    console.log(
      `[SocketService] Emitting ${eventName} event for thread:${threadId}`
    );
    getIo()
      .to(`thread:${threadId}`)
      .emit(eventName, { type, data, room: "thread" });
  }
}

/**
 * テーマまたはスレッドに購読している全クライアントに新規抽出イベントを送信する
 * @param themeId - テーマ ID
 * @param threadId - スレッド ID（省略可）
 * @param type - 抽出種別（"problem" または "solution"）
 * @param data - 抽出データ
 */
export async function emitNewExtraction(
  themeId: string,
  threadId: string | null,
  type: string,
  data: object
): Promise<void> {
  await emitExtractionEvent("new-extraction", themeId, threadId, type, data);
}

/**
 * テーマまたはスレッドに購読している全クライアントに抽出更新イベントを送信する
 * @param themeId - テーマ ID
 * @param threadId - スレッド ID（省略可）
 * @param type - 抽出種別（"problem" または "solution"）
 * @param data - 抽出データ
 */
export async function emitExtractionUpdate(
  themeId: string,
  threadId: string | null,
  type: string,
  data: object
): Promise<void> {
  await emitExtractionEvent("extraction-update", themeId, threadId, type, data);
}

/**
 * テーマのページを開いている参加者に、見せる意見が変わったことを知らせる（Issue #512）
 *
 * 注意: 非公開にした意見の文や ID は送らない。受け取った画面が、テーマや論点の API を読み直す。
 * @param themeId - テーマ ID
 */
export function emitOpinionsChanged(themeId: string): void {
  getIo().to(`theme:${themeId}`).emit("opinions-changed", { themeId });
}

/**
 * テーマのルームを、購読させてよいかを返す
 *
 * @param themeId - テーマの ID（形式は呼び出し元で確かめておく）
 * @returns 参加者に見せているテーマ（公開中・受付終了）なら true。準備中・アーカイブ済み・存在しないテーマは false
 * 注意: テーマのルームには、ほかの参加者の発言や、管理者の取り込みから抽出した意見の文が届く。
 *       REST API は、準備中・アーカイブ済みのテーマを参加者に 404 で返す（middleware/themeVisibilityGuard.ts）。
 *       ルームも同じ規則にする。
 *       Socket.IO の接続は管理者かどうかを確かめないので、管理者にも購読させない（管理画面はルームを使わない）。
 */
export async function isThemeOpenToSubscription(
  themeId: string
): Promise<boolean> {
  const theme = await Theme.findById(themeId).select("status").lean();
  return theme !== null && !isHiddenFromParticipants(theme.status);
}

/**
 * スレッドのルームの購読要求を確かめ、購読してよいスレッド ID を返す
 *
 * @param payload - クライアントが subscribe-thread で送った値（未検証）。{ threadId, userId } を期待する
 * @returns スレッドの持ち主の userId が示された場合はスレッド ID、それ以外は null
 * 注意: 参加者は匿名でログインしないため、スレッドの持ち主の確認は REST API と同じく
 *       userId（端末ごとに生成される秘密の識別子）の一致で行う。スレッド ID だけの従来の形式は拒否する。
 */
export async function authorizeThreadSubscription(
  payload: unknown
): Promise<string | null> {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const { threadId, userId } = payload as Record<string, unknown>;
  if (
    typeof threadId !== "string" ||
    !mongoose.Types.ObjectId.isValid(threadId) ||
    typeof userId !== "string" ||
    userId === ""
  ) {
    return null;
  }

  const thread = await ChatThread.findById(threadId).select("userId").lean();
  return thread !== null && thread.userId === userId ? threadId : null;
}
