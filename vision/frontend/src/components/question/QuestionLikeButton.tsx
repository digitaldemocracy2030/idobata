/**
 * 重要論点の「気になる」ボタン（issue #178）
 *
 * 目的: 参加者が、関心のある重要論点に「気になる」を付けられるようにする。
 * 内容: 現在の件数と、自分が押したかどうかを表示し、押すと「気になる」を付け外しする。
 * 注意: 「気になる」は重要論点だけに付ける。課題・解決策への反応は issue #177 で扱う。
 *       「気になる」は関心の表明であり、「賛同」とは意味が違う。
 */
import { ThumbsUp } from "lucide-react";
import { useLike } from "../../hooks/useLike";
import { Button } from "../ui/button";

interface QuestionLikeButtonProps {
  /** 「気になる」を付ける重要論点の ID */
  questionId: string;
  /** 押せなくする（意見の募集を終えたテーマなど）。件数は表示する */
  disabled?: boolean;
}

const QuestionLikeButton = ({
  questionId,
  disabled = false,
}: QuestionLikeButtonProps) => {
  const { isLiked, likeCount, isLoading, hasToggleFailed, toggleLike } =
    useLike("question", questionId);

  // outline の既定ではマウスを乗せると背景が accent（緑）になり、青系の文字が埋もれる。
  // そのため hover:bg-background で背景を変えず、文字色だけを変える（issue #179）
  return (
    <>
      <Button
        className={`${isLiked ? "text-primary hover:text-primary-400" : "text-neutral-400 hover:text-primary-400"} hover:bg-background flex items-center gap-1 h-7 px-1`}
        size="sm"
        variant="outline"
        onClick={toggleLike}
        disabled={disabled || isLoading}
        aria-pressed={isLiked}
      >
        <ThumbsUp
          className="h-4 w-4"
          fill={isLiked ? "currentColor" : "none"}
        />
        気になる
        <span className="text-sm min-w-2">{likeCount}</span>
      </Button>
      {hasToggleFailed && (
        <p role="alert" className="text-sm text-destructive">
          「気になる」を変更できませんでした。ページを読み直して、もう一度お試しください。
        </p>
      )}
    </>
  );
};

export default QuestionLikeButton;
