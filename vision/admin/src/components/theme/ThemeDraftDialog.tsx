/**
 * テーマの情報からテーマ設定の下書きを AI に作らせるダイアログ（issue #201, #241）
 *
 * 材料: フォームに入力中のタイトル・説明・タグ、テーマの参考資料、「参加者に聞きたいこと」。
 * 流れ: 管理者が「参加者に聞きたいこと」（任意）を書き、「下書きを作る」を押す。
 *       AI の下書きが届いたら、タイトル・説明・タグごとに「今の内容」と「AIの下書き」を並べて表示する。
 *       「反映する」でフォームの内容を下書きで置き換え、「反映しない」でフォームを変えずに閉じる。
 * 注意: - 下書きは保存しない。反映した後、管理者がフォームの「更新」で保存する
 *       - 「参加者に聞きたいこと」は保存しない。ダイアログを開くたびに書き、内容を変えて作り直せる
 *       - 「今の内容」は保存済みの値ではなく、フォームに入力中の値である
 *       - 意見募集中のテーマでは、説明を変えるとチャットAIの振る舞いも変わることを示す
 *         （説明はチャットのプロンプトの {{theme_description}} に入るため）
 */
import { useId, useState } from "react";
import type { FC } from "react";
import { apiClient } from "../../services/api/apiClient";
import type { ThemeDraft, ThemeStatus } from "../../services/api/types";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";

/**
 * 「参加者に聞きたいこと」の文字数の上限
 *
 * バックエンドの MAX_THEME_DRAFT_PURPOSE_CHARS（idea-discussion/backend/constants/themeDraft.ts）と同じにする。
 */
const MAX_THEME_DRAFT_PURPOSE_CHARS = 1000;

/** 値がないときに、比べる欄に出す文字 */
const EMPTY_VALUE_LABEL = "（なし）";

/** ダイアログの状態。下書きを作る前・作っている間・作れた・作れなかった */
type DraftState =
  | { kind: "idle" }
  | { kind: "generating" }
  | { kind: "ready"; draft: ThemeDraft }
  | { kind: "failed"; message: string };

interface ThemeDraftDialogProps {
  /** 下書きを作るテーマのID */
  themeId: string;
  /** テーマの保存済みのステータス */
  savedStatus: ThemeStatus;
  /** フォームに入力中の今の内容 */
  current: ThemeDraft;
  /** 「反映する」を押したときに、下書きを渡して呼ぶ */
  onApply: (draft: ThemeDraft) => void;
  /** 反映せずに閉じるときに呼ぶ */
  onClose: () => void;
}

/** 比べる欄に出すタグの文字列 */
const formatTags = (tags: string[]): string =>
  tags.length === 0 ? EMPTY_VALUE_LABEL : tags.join("、");

interface ComparisonRowProps {
  /** 項目名（fieldset の legend として、グループの名前にもなる） */
  label: string;
  currentValue: string;
  draftValue: string;
}

/** 1つの項目の「今の内容」と「AIの下書き」を並べて表示する */
const ComparisonRow: FC<ComparisonRowProps> = ({
  label,
  currentValue,
  draftValue,
}) => (
  <fieldset className="rounded-md border p-3">
    <legend className="font-medium px-1">{label}</legend>
    <div className="grid gap-3 sm:grid-cols-2 text-sm">
      <div>
        <p className="text-muted-foreground mb-1">今の内容</p>
        <p className="whitespace-pre-wrap break-words">
          {currentValue === "" ? EMPTY_VALUE_LABEL : currentValue}
        </p>
      </div>
      <div>
        <p className="text-muted-foreground mb-1">AIの下書き</p>
        <p className="whitespace-pre-wrap break-words">{draftValue}</p>
      </div>
    </div>
  </fieldset>
);

const ThemeDraftDialog: FC<ThemeDraftDialogProps> = ({
  themeId,
  savedStatus,
  current,
  onApply,
  onClose,
}) => {
  const purposeId = useId();
  const [purpose, setPurpose] = useState("");
  const [state, setState] = useState<DraftState>({ kind: "idle" });
  const isGenerating = state.kind === "generating";

  /** 書いた「参加者に聞きたいこと」を添えて、下書きを作らせる */
  const handleGenerate = async () => {
    setState({ kind: "generating" });
    const result = await apiClient.generateThemeDraft(themeId, {
      current,
      purpose,
    });
    result.match(
      (draft) => setState({ kind: "ready", draft }),
      (error) => {
        console.error("Failed to generate theme draft %s:", themeId, error);
        setState({ kind: "failed", message: error.message });
      }
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        // 作っている間は閉じない（届いた下書きの行き場がなくなるため）
        if (!open && !isGenerating) onClose();
      }}
    >
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>AIで下書きを作る</DialogTitle>
          <DialogDescription>
            入力中のタイトル・説明・タグと参考資料をもとに、タイトル・説明・タグの下書きを提案します。下書きは今の内容と並べて確認してから反映できます。反映しても保存はされません。
          </DialogDescription>
        </DialogHeader>

        {savedStatus === "active" && (
          <p className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
            意見募集中のテーマです。説明を変えて保存すると、参加者と対話するAIの振る舞いも変わります。
          </p>
        )}

        <div>
          <label
            htmlFor={purposeId}
            className="block text-foreground font-medium mb-2"
          >
            参加者に聞きたいこと
            <span className="text-muted-foreground ml-1 text-sm">(省略可)</span>
          </label>
          <textarea
            id={purposeId}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            maxLength={MAX_THEME_DRAFT_PURPOSE_CHARS}
            rows={3}
            placeholder="例: 在宅勤務の日数の上限を変えるべきか、社員の意見を聞きたい"
            className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <p className="text-muted-foreground text-sm mt-1">
            資料には背景が書かれていても、意見募集の目的は書かれていないことがあります。書いておくと、下書きの手がかりになります。参考資料も説明もないときは、ここに書いた内容が材料になります。この内容は保存されません。
          </p>
          <div className="mt-3">
            <Button
              type="button"
              onClick={handleGenerate}
              disabled={isGenerating}
            >
              {isGenerating ? "作成中..." : "下書きを作る"}
            </Button>
          </div>
        </div>

        {state.kind === "failed" && (
          <p
            className="rounded border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
            role="alert"
          >
            {state.message}
          </p>
        )}

        {state.kind === "ready" && (
          <div className="space-y-3">
            <ComparisonRow
              label="タイトル"
              currentValue={current.title}
              draftValue={state.draft.title}
            />
            <ComparisonRow
              label="説明"
              currentValue={current.description}
              draftValue={state.draft.description}
            />
            <ComparisonRow
              label="タグ"
              currentValue={formatTags(current.tags)}
              draftValue={formatTags(state.draft.tags)}
            />
          </div>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={isGenerating}
          >
            {state.kind === "ready" ? "反映しない" : "閉じる"}
          </Button>
          {state.kind === "ready" && (
            <Button type="button" onClick={() => onApply(state.draft)}>
              反映する
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ThemeDraftDialog;
