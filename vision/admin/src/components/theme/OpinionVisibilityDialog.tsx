/**
 * 意見を非公開にする・元に戻す確認ダイアログ（Issue #512）
 *
 * 目的: 管理者が、参加者の画面がどう変わるかと、隠せないものを知ったうえで操作できるようにする。
 * 仕様:
 *   - 非公開にするときは、理由の区分を必ず選んでもらう。意図しない理由が参加者に見えないよう、最初は選んでおかない
 *   - 失敗したときは、ダイアログを開いたままエラーを出し、再実行できるようにする
 *   - 処理中は閉じない（結果を伝えられなくなるため）
 */
import { useState } from "react";
import type { FC } from "react";
import { OPINION_HIDING_REASON_LABELS } from "../../constants/opinionHiding";
import { apiClient } from "../../services/api/apiClient";
import type { ApiError } from "../../services/api/apiError";
import type {
  HiddenOpinionResult,
  Opinion,
  OpinionHidingReason,
  RestoredOpinionResult,
} from "../../services/api/types";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";

const REASONS = Object.keys(
  OPINION_HIDING_REASON_LABELS
) as OpinionHidingReason[];

interface OpinionVisibilityDialogProps {
  themeId: string;
  /** 操作する意見。公開中・確認待ちなら非公開にし、非公開なら元に戻す */
  opinion: Opinion;
  onClose: () => void;
  onHidden: (result: HiddenOpinionResult) => void;
  onRestored: (result: RestoredOpinionResult) => void;
}

/**
 * 操作の失敗を、画面に出す文にする
 *
 * 409（別の管理者が先に操作したなど）は、サーバーの管理者向けの文をそのまま出す。
 * それ以外は、内部の情報を出さないよう、決まった文を出す。
 */
const describeError = (error: ApiError, fallbackMessage: string): string =>
  error.status === 409 ? error.message : fallbackMessage;

const OpinionVisibilityDialog: FC<OpinionVisibilityDialogProps> = ({
  themeId,
  opinion,
  onClose,
  onHidden,
  onRestored,
}) => {
  const [reason, setReason] = useState<OpinionHidingReason | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isHiding = opinion.visibility !== "hidden";

  /** 失敗を画面に出し、再実行できるようにする */
  const showError = (apiError: ApiError, fallbackMessage: string) => {
    console.error(
      "Failed to change visibility of opinion %s:",
      opinion._id,
      apiError
    );
    setError(describeError(apiError, fallbackMessage));
    setIsRunning(false);
  };

  const handleHide = async () => {
    if (reason === null) return;
    setIsRunning(true);
    setError(null);
    const result = await apiClient.hideOpinion(themeId, opinion, reason);
    result.match(onHidden, (apiError) =>
      showError(apiError, "意見を非公開にできませんでした。")
    );
  };

  const handleRestore = async () => {
    setIsRunning(true);
    setError(null);
    const result = await apiClient.restoreOpinion(themeId, opinion);
    result.match(onRestored, (apiError) =>
      showError(apiError, "意見を元に戻せませんでした。")
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isRunning) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isHiding ? "意見を非公開にする" : "意見を元に戻す"}
          </DialogTitle>
          <DialogDescription>
            {isHiding
              ? opinion.visibility === "pending"
                ? "この意見は確認待ちで、まだ参加者に見えていません。非公開にすると、公開しないと決めたことになります。文は消えません。元に戻すと、参加者に見えるようになります。"
                : "参加者の画面に、この意見が出なくなります。文は消えません。管理者はこの一覧で文を確かめられ、元に戻せます。"
              : "この意見が、参加者にまた見えるようになります。この意見を材料にした論点まとめなども、非公開にした後に作り直していなければ、また見えるようになります。ただし、非公開の間にこの意見の文が変わっていたときは、作り直すまで見えません。重要論点への結び付けをやり直すため、AI を使います。"}
          </DialogDescription>
        </DialogHeader>

        <blockquote className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words border-l-4 border-border pl-3 text-sm">
          {opinion.statement}
        </blockquote>

        {isHiding && (
          <>
            <fieldset className="space-y-2 text-sm" disabled={isRunning}>
              <legend className="mb-1 font-medium">理由（必須）</legend>
              {REASONS.map((value) => (
                <label key={value} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="opinionHidingReason"
                    checked={reason === value}
                    onChange={() => setReason(value)}
                  />
                  {OPINION_HIDING_REASON_LABELS[value]}
                </label>
              ))}
            </fieldset>

            <div className="space-y-3 text-sm">
              <div>
                <p className="font-medium">参加者に見えるもの</p>
                <p>
                  テーマのページに、「管理者が非公開にした意見: 2件（個人情報
                  1、中傷 1）」のように、件数と理由の区分だけが出ます。
                </p>
              </div>
              <div>
                <p className="font-medium">作り直すまで見えなくなるもの</p>
                <p>
                  この意見を材料にした論点まとめ・イラストまとめ・市民意見レポートと、「その他の意見」の要約。
                </p>
              </div>
              <div>
                <p className="font-medium">隠せないもの</p>
                <ul className="list-disc space-y-1 pl-5">
                  <li>書いた本人のチャット</li>
                  <li>ほかの参加者のチャットで、AI がすでに引用した文</li>
                  <li>
                    この意見に「私もそう思う」などと反応した参加者の意見。あれば、非公開にした後に一覧を出します
                  </li>
                  <li>保存・印刷した画面や、エクスポートしたファイル</li>
                  <li>
                    重要論点の文。隠したい内容が論点の文そのものに入っているときは、「重要論点」タブで取り下げてから「文を伏せる」を使ってください
                  </li>
                </ul>
              </div>
            </div>
          </>
        )}

        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={isRunning}
          >
            キャンセル
          </Button>
          {isHiding ? (
            <Button
              type="button"
              variant="destructive"
              onClick={handleHide}
              disabled={isRunning || reason === null}
            >
              {isRunning ? "非公開にしています..." : "非公開にする"}
            </Button>
          ) : (
            <Button type="button" onClick={handleRestore} disabled={isRunning}>
              {isRunning ? "元に戻しています..." : "元に戻す"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default OpinionVisibilityDialog;
