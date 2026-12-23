/**
 * 参考資料のソースガイドの編集ダイアログ（issue #200）
 *
 * 目的: LLM が生成したソースガイド（要約と主なトピック）を、管理者が確認して直せるようにする。
 *       保存した内容は、生成済みとして参加者に公開される。
 * 仕様: - 主なトピックは1行に1つ書く。空の行は無視し、同じトピックは1つにまとめる
 *       - 要約が空、トピックが0件、または上限（MAX_SOURCE_GUIDE_TOPICS件）を超えるときは保存できない
 *       - 意見募集中のテーマでは変更理由が必須（理由は変更履歴に残る）
 * 注意: 保存の処理中は入力を変えられず、ダイアログも閉じられない（完了時に、送った内容と画面が食い違わないようにするため）。
 */
import { useState } from "react";
import { apiClient } from "../../services/api/apiClient";
import type { ThemeDocument } from "../../services/api/types";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";

/** 主なトピックの最大件数（バックエンドの MAX_SOURCE_GUIDE_TOPICS と同じ） */
const MAX_SOURCE_GUIDE_TOPICS = 10;

interface ThemeDocumentSourceGuideDialogProps {
  themeId: string;
  /** 編集する資料 */
  document: ThemeDocument;
  /** 意見募集中のテーマで、変更理由が必要か */
  requiresReason: boolean;
  /** ダイアログを閉じる（保存せずに閉じる場合と、保存した後の両方） */
  onClose: () => void;
  /** 保存に成功したとき（一覧を読み直すため） */
  onSaved: () => void;
}

/** 1行に1つ書いたトピックを、空の行と重複を除いた配列にする（書いた順を保つ） */
const parseTopics = (topicsText: string) => [
  ...new Set(
    topicsText
      .split("\n")
      .map((topic) => topic.trim())
      .filter((topic) => topic !== "")
  ),
];

const ThemeDocumentSourceGuideDialog = ({
  themeId,
  document,
  requiresReason,
  onClose,
  onSaved,
}: ThemeDocumentSourceGuideDialogProps) => {
  const [summary, setSummary] = useState(document.sourceGuide?.summary ?? "");
  const [topicsText, setTopicsText] = useState(
    document.sourceGuide?.topics.join("\n") ?? ""
  );
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const topics = parseTopics(topicsText);
  const canSave =
    !saving &&
    summary.trim() !== "" &&
    topics.length > 0 &&
    topics.length <= MAX_SOURCE_GUIDE_TOPICS &&
    !(requiresReason && reason.trim() === "");

  /** 編集したソースガイドを保存する */
  const handleSave = async () => {
    setSaving(true);
    setError(null);
    const guide = { summary: summary.trim(), topics };
    const result = await apiClient.updateThemeDocumentSourceGuide(
      themeId,
      document._id,
      requiresReason ? { ...guide, reason: reason.trim() } : guide
    );
    if (result.isOk()) {
      onSaved();
      onClose();
      return;
    }
    console.error(
      "Failed to update source guide of theme document %s:",
      document._id,
      result.error
    );
    setError(result.error.message);
    setSaving(false);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        // 保存の処理中は閉じない
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{document.fileName} のソースガイド</DialogTitle>
          <DialogDescription>
            参加者に公開される要約と主なトピックです。資料に書かれていない内容や、公開できない内容がないか確かめてください。
          </DialogDescription>
        </DialogHeader>
        <div>
          <label
            htmlFor="themeDocumentGuideSummary"
            className="block text-sm font-medium mb-1"
          >
            要約
          </label>
          <textarea
            id="themeDocumentGuideSummary"
            value={summary}
            readOnly={saving}
            onChange={(e) => setSummary(e.target.value)}
            rows={6}
            className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm"
          />
        </div>
        <div>
          <label
            htmlFor="themeDocumentGuideTopics"
            className="block text-sm font-medium mb-1"
          >
            主なトピック（1行に1つ、{MAX_SOURCE_GUIDE_TOPICS}件まで）
          </label>
          <textarea
            id="themeDocumentGuideTopics"
            value={topicsText}
            readOnly={saving}
            onChange={(e) => setTopicsText(e.target.value)}
            rows={5}
            className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm"
          />
        </div>
        {requiresReason && (
          <div>
            <label
              htmlFor="themeDocumentGuideReason"
              className="block text-sm font-medium mb-1"
            >
              変更理由
              <span className="text-destructive ml-1" aria-hidden="true">
                *
              </span>
            </label>
            <input
              id="themeDocumentGuideReason"
              required
              disabled={saving}
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="例: 担当者名をトピックから外すため"
              className="w-full h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
        )}
        {error && (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={saving}
          >
            キャンセル
          </Button>
          <Button type="button" onClick={handleSave} disabled={!canSave}>
            {saving ? "保存しています..." : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ThemeDocumentSourceGuideDialog;
