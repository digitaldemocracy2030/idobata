/**
 * 意見（課題・解決策）を非公開にするときの、理由の区分と種類の表示名（Issue #512）
 *
 * 注意: 区分はバックエンドの constants/opinionVisibility.ts の OPINION_HIDING_REASONS と同じ値にする。
 */
import type { Opinion, OpinionHidingReason } from "../services/api/types";

/** 理由の区分の表示名（ダイアログに並べる順） */
export const OPINION_HIDING_REASON_LABELS: Record<OpinionHidingReason, string> =
  {
    personal_info: "個人情報",
    defamation: "中傷",
    author_request: "本人の希望",
    other: "その他",
  };

/** 意見の種類の表示名 */
export const OPINION_TYPE_LABELS: Record<Opinion["type"], string> = {
  problem: "課題",
  solution: "解決策",
};
