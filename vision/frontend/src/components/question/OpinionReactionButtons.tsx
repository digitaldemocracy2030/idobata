/**
 * 意見への反応ボタン（issue #177, #186）
 *
 * 目的: 他の人の意見（課題・解決策）のカードに「私もそう思う」「自分の場合は少し違う」の2つのボタンを出し、
 *       押された反応の種類を呼び出し元へ渡す。呼び出し元は、その意見を起点に論点チャットを始める。
 *       参加者自身の意見（isMine）には、代わりに「この意見を直す・足す」だけを出す
 *       （自分の意見への同意・違いは意味をなさないため）。
 * 注意: 「気になる」とは意味が違うため、「気になる」の代わりには使わない（issue #178）。
 */
import { MessageCircle } from "lucide-react";
import {
  OPINION_REACTION_LABELS,
  type OpinionReaction,
} from "../../lib/opinionReaction";
import { Button } from "../ui/button";

/** 他の人の意見に出すボタン（表示順） */
const OTHERS_OPINION_REACTIONS: OpinionReaction[] = ["agree", "differ"];
/** 参加者自身の意見に出すボタン */
const OWN_OPINION_REACTIONS: OpinionReaction[] = ["amend"];

interface OpinionReactionButtonsProps {
  /** 押された反応の種類を受け取る */
  onReact: (reaction: OpinionReaction) => void;
  /** コメントを受け付けないテーマなどで押せなくする */
  disabled?: boolean;
  /** 参加者自身の意見なら true。「この意見を直す・足す」だけを出す */
  isMine?: boolean;
}

const OpinionReactionButtons = ({
  onReact,
  disabled = false,
  isMine = false,
}: OpinionReactionButtonsProps) => (
  <div className="flex flex-wrap gap-2">
    {(isMine ? OWN_OPINION_REACTIONS : OTHERS_OPINION_REACTIONS).map(
      (reaction) => (
        <Button
          key={reaction}
          type="button"
          size="sm"
          variant="outline"
          // outline の既定ではマウスを乗せると背景が accent（緑）になり文字が埋もれるため、背景は変えない（issue #179）
          className="h-8 px-3 text-neutral-600 hover:bg-background hover:text-primary-400"
          disabled={disabled}
          onClick={() => onReact(reaction)}
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          {OPINION_REACTION_LABELS[reaction]}
        </Button>
      )
    )}
  </div>
);

export default OpinionReactionButtons;
