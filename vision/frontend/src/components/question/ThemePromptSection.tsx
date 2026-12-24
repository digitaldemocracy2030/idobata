/**
 * 重要論点のページの見出し部分
 *
 * 目的: 重要論点の文と、対話の参加人数・対話数・「気になる」ボタンを表示する。
 *       onReact を渡すと、重要論点の文への「私もそう思う」「自分の場合は少し違う」のボタンを出し、
 *       その論点を起点に対話を始められるようにする（issue #177）。
 */
import { Info } from "lucide-react";
import type { OpinionReaction } from "../../lib/opinionReaction";
import ThemeCard from "../theme/ThemeCard";
import { Tooltip } from "../ui";
import OpinionReactionButtons from "./OpinionReactionButtons";
import QuestionLikeButton from "./QuestionLikeButton";

interface ThemePromptSectionProps {
  themeTitle: string;
  themeDescription: string;
  themeTags?: string[];
  participantCount?: number;
  dialogueCount?: number;
  /** 重要論点の ID。渡すと、その重要論点への「気になる」ボタンを表示する（issue #178） */
  questionId?: string;
  /** 重要論点の文への反応を受け取る。渡さなければ反応ボタンを出さない（issue #177） */
  onReact?: (reaction: OpinionReaction) => void;
  /** 反応ボタンを押せなくする（コメントを受け付けないテーマなど） */
  reactionDisabled?: boolean;
  /** 「気になる」を押せなくする（意見の募集を終えたテーマなど） */
  likeDisabled?: boolean;
}

const ThemePromptSection = ({
  themeTitle,
  themeDescription,
  themeTags,
  participantCount = 0,
  dialogueCount = 0,
  questionId,
  onReact,
  reactionDisabled = false,
  likeDisabled = false,
}: ThemePromptSectionProps) => {
  return (
    <div className="space-y-6">
      {/* ヘッダーセクション */}
      <div className="space-y-2">
        <h2 className="text-[30px] font-bold leading-[1.62] tracking-[0.025em] text-zinc-800">
          次のテーマについてAIと対話しましょう
        </h2>
        <p className="text-base font-normal leading-8 tracking-[0.025em] text-zinc-800">
          対話内容はAIによって自動要約されテーマごとのレポートにまとめられます。
        </p>
      </div>

      {/* テーマカード */}
      <ThemeCard
        title={themeTitle}
        description={themeDescription}
        tags={themeTags}
      />

      {onReact && (
        <OpinionReactionButtons onReact={onReact} disabled={reactionDisabled} />
      )}

      {/* 統計情報 */}
      <div className="flex flex-col items-end space-y-1 md:flex-row md:justify-start md:items-center md:space-y-0 md:gap-4">
        <div className="flex flex-wrap justify-end items-center gap-4 md:justify-start">
          <div className="flex justify-center items-center gap-1">
            <span className="text-sm font-normal leading-6 tracking-[0.025em] text-zinc-500">
              対話参加人数
            </span>
            <span className="text-xl font-bold leading-8 tracking-[0.025em] text-zinc-800">
              {participantCount}
            </span>
          </div>
          <div className="flex justify-center items-center gap-1">
            <span className="text-sm font-normal leading-6 tracking-[0.025em] text-zinc-500">
              対話数
            </span>
            <span className="text-xl font-bold leading-8 tracking-[0.025em] text-zinc-800">
              {dialogueCount}
            </span>
          </div>
          {questionId && (
            <QuestionLikeButton
              questionId={questionId}
              disabled={likeDisabled}
            />
          )}
        </div>
        <Tooltip
          content="「対話参加人数」は、対話をしたアカウントの数です。アカウントはお使いの端末ごとに自動生成されます。"
          placement="top"
        >
          <div className="flex items-center gap-1 px-2 py-1">
            <Info className="h-4 w-4 text-zinc-500" strokeWidth={1.33} />
            <span className="text-sm font-normal leading-6 tracking-[0.025em] text-zinc-500">
              対話参加人数について
            </span>
          </div>
        </Tooltip>
      </div>
    </div>
  );
};

export default ThemePromptSection;
