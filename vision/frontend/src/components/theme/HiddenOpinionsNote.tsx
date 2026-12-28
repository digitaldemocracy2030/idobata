/**
 * 管理者が非公開にした意見の件数と、理由の区分ごとの内訳（Issue #512）
 *
 * テーマ詳細ページの「寄せられた意見」に1行で出す。意見の文・非公開にした日時・管理者は、API が返さない。
 * 非公開にした意見が無いときは何も表示しない。
 */
import type { HiddenOpinionReason, HiddenOpinions } from "../../types";

/** 理由の区分の表示名。この順に並べる */
const REASON_LABELS: [HiddenOpinionReason, string][] = [
  ["personal_info", "個人情報"],
  ["defamation", "中傷"],
  ["author_request", "本人の希望"],
  ["other", "その他"],
];

interface HiddenOpinionsNoteProps {
  /** テーマ詳細の API の hiddenOpinions */
  hiddenOpinions?: HiddenOpinions;
}

const HiddenOpinionsNote = ({ hiddenOpinions }: HiddenOpinionsNoteProps) => {
  if (!hiddenOpinions || hiddenOpinions.total === 0) {
    return null;
  }

  const breakdown = REASON_LABELS.filter(
    ([reason]) => hiddenOpinions.byReason[reason] > 0
  )
    .map(([reason, label]) => `${label} ${hiddenOpinions.byReason[reason]}`)
    .join("、");

  return (
    <p className="text-sm text-muted-foreground mb-4">
      管理者が非公開にした意見: {hiddenOpinions.total}件（{breakdown}）
    </p>
  );
};

export default HiddenOpinionsNote;
