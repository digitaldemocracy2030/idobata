/**
 * テーマ編集ページの「AIパイプライン」タブ
 *
 * テーマのステージごとのモデルとプロンプトを編集し、このタブの「AIパイプラインを保存」で保存する。
 * 保存するのはパイプライン設定だけで、「設定」タブの内容（タイトル・ステータス等）は送らない。
 *
 * 注意: 編集できるのは、保存済みのステータスが下書きのテーマだけである。
 *       公開中のテーマは、各欄の「緊急修正」から理由を添えて変更する（理由はログに残り、サイト設定でプロンプトとモデルを見せていれば、参加者にも表示される）。
 *       終了・アーカイブのテーマは変更できない。
 *       保存中は編集できない。送った内容と画面の内容が食い違ったまま「保存しました」と出さないため。
 *       緊急修正の送信中はダイアログを閉じられない。閉じて開き直したダイアログに、前の応答が届かないようにするため。
 */
import React, { useState } from "react";
import type { FC } from "react";
import { apiClient } from "../../services/api/apiClient";
import type {
  EmergencyUpdatePipelineConfigPayload,
  Theme,
} from "../../services/api/types";
import { THEME_STATUS_LABELS } from "../../utils/themeStatus";
import ModelPicker from "../model/ModelPicker";
import type { ProviderModelsState } from "../model/useProviderModels";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import PipelineConfigEditor from "./PipelineConfigEditor";
import type { PipelineField } from "./PipelineConfigEditor";
import { usePipelineConfig } from "./usePipelineConfig";
import { useThemeModelSettings } from "./useThemeModelSettings";

/** 保存・緊急修正の結果として、タブの上部に出すお知らせ */
type Notice =
  | { kind: "success"; text: string }
  | { kind: "error"; text: string };

/** 緊急修正のダイアログで編集中の内容 */
interface EmergencyDraft {
  stageId: string;
  field: PipelineField;
  newValue: string;
  reason: string;
}

interface ThemePipelinePanelProps {
  /** 編集するテーマ。status は保存済みのステータスとして扱う */
  theme: Theme;
  /** 接続先の種類と、モデルの一覧（モデルの選択欄に使う） */
  providerModels: ProviderModelsState;
  /** 保存・緊急修正に成功したときに呼ぶ（ほかのタブの、使われるモデルの表示を更新するため） */
  onSaved?: () => void;
}

const ThemePipelinePanel: FC<ThemePipelinePanelProps> = ({
  theme,
  providerModels,
  onSaved,
}) => {
  const pipeline = usePipelineConfig(theme.pipelineConfig);
  const modelSettings = useThemeModelSettings(theme._id);
  // ステータスが未設定のテーマは下書きとして扱う（ThemeForm と同じ扱い）
  const savedStatus = theme.status ?? "draft";
  const isLocked = savedStatus !== "draft";
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [emergencyDraft, setEmergencyDraft] = useState<EmergencyDraft | null>(
    null
  );
  const [isApplyingEmergency, setIsApplyingEmergency] = useState(false);
  const [emergencyError, setEmergencyError] = useState<string | null>(null);

  const handleSave = async () => {
    // 既定値を読み込めていないと、既定値と同じ項目を除けず、保存する内容が正しくならない
    if (!pipeline.isReady || isSaving) return;
    setIsSaving(true);
    setNotice(null);
    const result = await apiClient.updateTheme(theme._id, {
      pipelineConfig: pipeline.toPayload(),
    });
    if (result.isErr()) {
      console.error("Failed to save pipeline config:", result.error);
      setNotice({
        kind: "error",
        text: "AIパイプライン設定の保存に失敗しました。",
      });
    } else {
      setNotice({
        kind: "success",
        text: "AIパイプライン設定を保存しました。",
      });
      onSaved?.();
    }
    setIsSaving(false);
  };

  /** 緊急修正のダイアログを、いまの値を入れた状態で開く */
  const openEmergencyDialog = (stageId: string, field: PipelineField) => {
    setEmergencyError(null);
    setEmergencyDraft({
      stageId,
      field,
      newValue: pipeline.config[stageId]?.[field] ?? "",
      reason: "",
    });
  };

  /** 緊急修正の入力を書き換える。前回の失敗のエラーは、入力を直した時点で消す */
  const updateEmergencyDraft = (changes: Partial<EmergencyDraft>) => {
    setEmergencyError(null);
    setEmergencyDraft((prev) => (prev ? { ...prev, ...changes } : prev));
  };

  /** ダイアログの開閉。送信中は閉じさせない */
  const handleEmergencyOpenChange = (open: boolean) => {
    if (!open && !isApplyingEmergency) {
      setEmergencyDraft(null);
    }
  };

  const handleEmergencySubmit = async () => {
    if (!emergencyDraft || isApplyingEmergency) return;
    setIsApplyingEmergency(true);
    setEmergencyError(null);
    const payload: EmergencyUpdatePipelineConfigPayload = {
      stageId: emergencyDraft.stageId,
      reason: emergencyDraft.reason,
      ...(emergencyDraft.field === "model"
        ? { model: emergencyDraft.newValue.trim() || null }
        : { prompt: emergencyDraft.newValue }),
    };

    const result = await apiClient.emergencyUpdatePipelineConfig(
      theme._id,
      payload
    );
    setIsApplyingEmergency(false);
    if (result.isErr()) {
      console.error("Failed to apply emergency update:", result.error);
      // ダイアログを開いたまま、入力をやり直せるようにする
      setEmergencyError(`緊急修正に失敗しました: ${result.error.message}`);
      return;
    }

    pipeline.replaceWithSaved(result.value.pipelineConfig ?? {});
    setNotice({
      kind: "success",
      text: "緊急修正が完了しました。変更はログに記録されました。",
    });
    setEmergencyDraft(null);
    onSaved?.();
  };

  const fieldLabel =
    emergencyDraft?.field === "model" ? "モデル" : "プロンプト";

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold">AIパイプライン</h2>
        <p className="text-sm text-muted-foreground mt-1">
          各AIステージで使用するモデルとプロンプトをテーマ単位でカスタマイズできます。モデルは、選ばなければシステム設定に従います。プロンプトはデフォルト値が入力済みなので、変えたい箇所だけ編集してください。
        </p>
      </div>

      {isLocked && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
          <p className="text-amber-800 text-sm">
            ステータスが「{THEME_STATUS_LABELS[savedStatus]}
            」のため、AIパイプライン設定（プロンプト・モデル）は編集できません。
            {savedStatus === "active" &&
              " 変更が必要な場合は各ステージの「緊急修正」ボタンを使用してください。"}
          </p>
        </div>
      )}

      {notice?.kind === "success" && (
        <output className="block p-3 rounded-lg bg-success/20 text-success-foreground text-sm">
          {notice.text}
        </output>
      )}
      {notice?.kind === "error" && (
        <p className="p-3 rounded-lg bg-destructive/20 text-sm" role="alert">
          {notice.text}
        </p>
      )}

      <PipelineConfigEditor
        pipeline={pipeline}
        modelSettings={modelSettings.settings}
        providerModels={providerModels}
        hasModelSettingsError={modelSettings.hasError}
        isLocked={isLocked || isSaving}
        onEmergencyEdit={
          savedStatus === "active" ? openEmergencyDialog : undefined
        }
      />

      {!isLocked && (
        <div className="flex justify-end border-t pt-4">
          <Button
            type="button"
            onClick={handleSave}
            disabled={!pipeline.isReady || isSaving}
          >
            {isSaving ? "保存中..." : "AIパイプラインを保存"}
          </Button>
        </div>
      )}

      <Dialog
        open={emergencyDraft !== null}
        onOpenChange={handleEmergencyOpenChange}
      >
        {emergencyDraft && (
          <DialogContent
            className="max-w-lg"
            onEscapeKeyDown={(e) => {
              // モデルの候補を開いているときの Esc は、ダイアログではなく候補を閉じる
              if (
                e.target instanceof HTMLElement &&
                e.target.getAttribute("aria-expanded") === "true"
              ) {
                e.preventDefault();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>緊急修正</DialogTitle>
              <DialogDescription>
                公開中テーマの{fieldLabel}
                を変更します。変更理由は変更履歴に残ります。サイト設定の「AI
                のプロンプトとモデルを参加者に見せる」が ON
                なら、参加者にも表示されます。
              </DialogDescription>
            </DialogHeader>
            <div>
              <label
                htmlFor="emergencyNewValue"
                className="block text-sm font-medium mb-1"
              >
                新しい{fieldLabel}
                <span className="text-destructive ml-1">*</span>
              </label>
              {emergencyDraft.field === "model" ? (
                <ModelPicker
                  id="emergencyNewValue"
                  value={emergencyDraft.newValue}
                  onChange={(newValue) => updateEmergencyDraft({ newValue })}
                  providerKind={providerModels.providerKind}
                  list={providerModels.list}
                  emptyLabel="システム設定に従う"
                  disabled={isApplyingEmergency}
                />
              ) : (
                <textarea
                  id="emergencyNewValue"
                  value={emergencyDraft.newValue}
                  onChange={(e) =>
                    updateEmergencyDraft({ newValue: e.target.value })
                  }
                  disabled={isApplyingEmergency}
                  className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm"
                  rows={6}
                  placeholder="新しいプロンプトを入力"
                />
              )}
            </div>
            <div>
              <label
                htmlFor="emergencyReason"
                className="block text-sm font-medium mb-1"
              >
                変更理由
                <span className="text-destructive ml-1">*</span>
              </label>
              <textarea
                id="emergencyReason"
                value={emergencyDraft.reason}
                onChange={(e) =>
                  updateEmergencyDraft({ reason: e.target.value })
                }
                disabled={isApplyingEmergency}
                className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm"
                rows={3}
                placeholder="例: プロンプトの誤字を修正"
              />
            </div>
            {emergencyError && (
              <p className="text-sm text-destructive" role="alert">
                {emergencyError}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleEmergencyOpenChange(false)}
                disabled={isApplyingEmergency}
              >
                キャンセル
              </Button>
              <Button
                type="button"
                onClick={handleEmergencySubmit}
                disabled={
                  isApplyingEmergency ||
                  !emergencyDraft.reason.trim() ||
                  // モデルは空（システム設定に従う）を選べる。プロンプトは空にできない
                  (emergencyDraft.field === "prompt" &&
                    !emergencyDraft.newValue.trim())
                }
              >
                {isApplyingEmergency ? "適用中..." : "修正を適用"}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
};

export default ThemePipelinePanel;
