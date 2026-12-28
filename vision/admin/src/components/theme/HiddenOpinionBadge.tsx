/**
 * 非公開にした意見に付ける印（Issue #512）
 *
 * 目的: 管理画面で意見の文を並べる場所で、参加者に見せていない意見を見分けられるようにする。
 * 注意: 非公開でない意見では、何も描画しない。
 */
import type { FC } from "react";
import type { OpinionVisibility } from "../../services/api/types";

interface HiddenOpinionBadgeProps {
  /** 意見の公開の状態。状態を持たないもの（「その他の意見」の要約・削除された意見）では undefined か null */
  visibility: OpinionVisibility | null | undefined;
}

const HiddenOpinionBadge: FC<HiddenOpinionBadgeProps> = ({ visibility }) =>
  visibility === "hidden" ? (
    <span className="mr-2 inline-block whitespace-nowrap rounded bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">
      非公開
    </span>
  ) : null;

export default HiddenOpinionBadge;
