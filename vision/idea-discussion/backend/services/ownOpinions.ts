/**
 * 自分の意見の判定（issue #177）
 *
 * 目的: 課題・解決策を参加者へ返すときに、その参加者自身の対話から抽出した意見に isMine: true を付ける。
 *       画面は isMine の意見に「私もそう思う」「自分の場合は少し違う」の反応ボタンを出さず
 *       （自分の意見への同意・違いは意味をなさないため）、代わりに「この意見を直す・足す」を出す（issue #186）。
 * 内容: - loadOwnThreadIds: 参加者がテーマ内で持つ対話スレッドの ID を集める
 *       - toPublicOpinion: 抽出元のスレッドID（sourceOriginId）などの内部用の項目を取り除き、isMine を付ける
 * 注意: 抽出元のスレッドIDそのものは応答に含めない（sourceOriginPrivacy.ts の理由と同じ）。
 *       userId は、既存のスレッド取得 API と同じく、クエリパラメータで受け取る。
 *       userId がない・文字列でない場合は、どの意見も自分の意見ではないものとして扱う
 *       （userId を付けない呼び出し元にも、従来どおり意見を返すため）。
 */

import type { Types } from "mongoose";
import ChatThread from "../models/ChatThread.js";
import { omitInternalOpinionFields } from "../models/sourceOriginPrivacy.js";

/**
 * 参加者がテーマ内で持つ対話スレッドの ID を集める
 *
 * @param rawUserId - クエリパラメータの userId（検証前の値）
 * @param themeId - テーマ ID
 * @returns スレッド ID の集合。userId がない場合は空の集合
 */
export async function loadOwnThreadIds(
  rawUserId: unknown,
  themeId: string | Types.ObjectId
): Promise<ReadonlySet<string>> {
  if (typeof rawUserId !== "string" || rawUserId === "") {
    return new Set();
  }
  const threads = await ChatThread.find({ userId: rawUserId, themeId })
    .select("_id")
    .lean();
  return new Set(threads.map((thread) => String(thread._id)));
}

/**
 * 課題・解決策を参加者へ返す形にする
 *
 * @param item - 課題・解決策のプレーンオブジェクト（.lean() で取得したもの）
 * @param ownThreadIds - loadOwnThreadIds で集めた、参加者自身のスレッド ID
 * @returns 内部用の項目を取り除き、isMine を付けたコピー
 */
export function toPublicOpinion<T extends { sourceOriginId?: unknown }>(
  item: T,
  ownThreadIds: ReadonlySet<string>
): ReturnType<typeof omitInternalOpinionFields<T>> & { isMine: boolean } {
  return {
    ...omitInternalOpinionFields(item),
    isMine:
      item.sourceOriginId != null &&
      ownThreadIds.has(String(item.sourceOriginId)),
  };
}
