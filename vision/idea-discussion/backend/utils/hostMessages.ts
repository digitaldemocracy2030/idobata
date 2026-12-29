/**
 * 主催者が参加者に向けて書く 2 つの文（結果の使い道・主催者からの返事、Issue #638）の保存の処理
 *
 * 目的: 文が変わったときだけ、参加者に見せる更新日を変える。
 * 注意: 管理画面はフォーム全体を送るため、文が送られただけでは更新日を変えない（題名だけを直した場合など）。
 */
import type { ITheme } from "../types/index.js";

/** 主催者が書く文の項目名 */
export const HOST_MESSAGE_FIELDS = ["resultUsage", "hostReply"] as const;

export type HostMessageField = (typeof HOST_MESSAGE_FIELDS)[number];
type HostMessages = Pick<
  ITheme,
  HostMessageField | `${HostMessageField}UpdatedAt`
>;

/**
 * 送られた文と保存済みの文を比べ、保存する項目だけを返す
 *
 * @param input - 送られた文。送られていない項目（undefined）は変えない
 * @param current - 保存済みの文。新しいテーマでは空のオブジェクト
 * @param now - 更新日にする日時
 * @returns 変わった項目と、その更新日。空白だけの文は空の欄として扱い、更新日を消す
 */
export const buildHostMessageChanges = (
  input: Pick<HostMessages, HostMessageField>,
  current: Pick<HostMessages, HostMessageField>,
  now: Date
): HostMessages => {
  const changes: HostMessages = {};
  for (const field of HOST_MESSAGE_FIELDS) {
    const text = input[field]?.trim();
    if (text === undefined || text === (current[field] ?? "")) {
      continue;
    }
    changes[field] = text;
    changes[`${field}UpdatedAt`] = text === "" ? null : now;
  }
  return changes;
};
