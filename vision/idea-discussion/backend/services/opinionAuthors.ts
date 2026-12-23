/**
 * 意見（課題・解決策）の書き手の対応づけ
 *
 * 目的: 課題・解決策を、抽出元のチャットスレッドの参加者（userId）に対応づける。
 *       クラスタリング方式の重要論点で、代表的な意見を書き手が重ならないように選ぶことや、
 *       立場の判定・散布図の書き手の人数に使う。
 * 制約: 同じ人が複数の userId（端末・ブラウザ）で参加した場合は、別人として扱ってしまう。
 */
import ChatThread from "../models/ChatThread.js";

/** 課題・解決策のうち、チャットから抽出されたことを表す sourceType */
const CHAT_SOURCE_TYPE = "chat";

/** 書き手を調べる課題・解決策（抽出元が分かるフィールドだけを持てばよい） */
interface AuthoredItem {
  _id: unknown;
  sourceType?: unknown;
  sourceOriginId?: unknown;
}

/**
 * 課題・解決策を、書き手（抽出元スレッドの userId）に対応づける
 *
 * @param items - 課題・解決策（sourceType・sourceOriginId を持つもの）
 * @returns 課題・解決策の ID（文字列）→ userId。書き手が分からないものはエントリを持たない
 * 注意: チャット以外（インポート等）から抽出されたものと、userId が空のスレッドのものは、
 *       書き手が分からないため対応づけない。
 */
export const resolveAuthorIds = async (
  items: AuthoredItem[]
): Promise<Map<string, string>> => {
  // 課題・解決策 ID → 抽出元スレッド ID（チャット由来のものだけ）
  const threadIdByItemId = new Map<string, string>();
  for (const item of items) {
    if (item.sourceType === CHAT_SOURCE_TYPE) {
      threadIdByItemId.set(String(item._id), String(item.sourceOriginId));
    }
  }

  const threads = await ChatThread.find({
    _id: { $in: [...new Set(threadIdByItemId.values())] },
  })
    .select("userId")
    .lean();
  const userIdByThreadId = new Map(
    threads.map((thread) => [String(thread._id), thread.userId])
  );

  const authorIdByItemId = new Map<string, string>();
  for (const [itemId, threadId] of threadIdByItemId) {
    const userId = userIdByThreadId.get(threadId);
    if (typeof userId === "string" && userId !== "") {
      authorIdByItemId.set(itemId, userId);
    }
  }
  return authorIdByItemId;
};
