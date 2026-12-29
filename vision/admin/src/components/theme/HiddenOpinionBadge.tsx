/**
 * 参加者に見えていない意見に付ける印（Issue #512）
 *
 * 目的: 管理画面で意見の文を並べる場所で、参加者に見せていない意見を見分けられるようにする。
 * 仕様: 非公開にした意見には「非公開」、管理者の確認を待つ意見には「確認待ち」を付ける。
 * 注意: 公開中の意見では、何も描画しない。
 */
import type { FC } from "react";
import type { OpinionVisibility } from "../../services/api/types";

interface HiddenOpinionBadgeProps {
  /** 意見の公開の状態。状態を持たないもの（「その他の意見」の要約・削除された意見）では undefined か null */
  visibility: OpinionVisibility | null | undefined;
}

const BADGES = {
  hidden: { label: "非公開", className: "bg-red-100 text-red-700" },
  pending: { label: "確認待ち", className: "bg-amber-100 text-amber-900" },
} as const;

const HiddenOpinionBadge: FC<HiddenOpinionBadgeProps> = ({ visibility }) => {
  if (visibility !== "hidden" && visibility !== "pending") return null;
  const { label, className } = BADGES[visibility];
  return (
    <span
      className={`mr-2 inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium ${className}`}
    >
      {label}
    </span>
  );
};

export default HiddenOpinionBadge;
