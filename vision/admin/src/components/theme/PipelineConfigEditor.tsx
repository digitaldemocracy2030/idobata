/**
 * AIパイプラインのステージ別の設定欄
 *
 * ステージごとに折りたたみ式の欄を並べ、モデルとプロンプトを編集できるようにする。
 * 既定値から変えたステージには「カスタム設定」の印を付け、「デフォルトに戻す」で既定値に戻せる。
 * 新規作成のフォームと、テーマ編集ページの「AIパイプライン」タブの両方で使う。
 *
 * 注意: 編集状態は usePipelineConfig フックが持つ。この部品は表示と入力の受け付けだけを行う。
 *       isLocked のときは入力欄を無効にする。onEmergencyEdit を渡すと、各欄の横に「緊急修正」ボタンを出す。
 */
import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import React, { useState } from "react";
import type { FC } from "react";
import type { ThemeModelSettings } from "../../services/api/types";
import ModelNotices from "../model/ModelNotices";
import ModelPicker from "../model/ModelPicker";
import type { ProviderModelsState } from "../model/useProviderModels";
import { Button } from "../ui/button";
import ResolvedModelText, {
  RESOLVED_MODEL_LOAD_ERROR,
} from "./ResolvedModelText";
import type { PipelineConfigState } from "./usePipelineConfig";

/** 緊急修正の対象になる項目 */
export type PipelineField = "model" | "prompt";

interface PipelineConfigEditorProps {
  /** usePipelineConfig フックが返す編集状態 */
  pipeline: PipelineConfigState;
  /** テーマで使われるモデル。読み込み中は null */
  modelSettings: ThemeModelSettings | null;
  /** 接続先の種類と、モデルの一覧 */
  providerModels: ProviderModelsState;
  /** 使われるモデルを取得できなかったか */
  hasModelSettingsError: boolean;
  /** true のときは入力欄を無効にする（保存済みのステータスが下書き以外のとき） */
  isLocked: boolean;
  /** 渡したときだけ、各欄の横に「緊急修正」ボタンを出す */
  onEmergencyEdit?: (stageId: string, field: PipelineField) => void;
}

const PipelineConfigEditor: FC<PipelineConfigEditorProps> = ({
  pipeline,
  modelSettings,
  providerModels,
  hasModelSettingsError,
  isLocked,
  onEmergencyEdit,
}) => {
  const [expandedStages, setExpandedStages] = useState<Record<string, boolean>>(
    {}
  );

  const toggleStage = (stageId: string) => {
    setExpandedStages((prev) => ({ ...prev, [stageId]: !prev[stageId] }));
  };

  if (pipeline.loadError) {
    return (
      <p className="text-sm text-destructive" role="alert">
        {pipeline.loadError}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {pipeline.stages.map((stage) => {
        const model = pipeline.config[stage.id]?.model ?? "";
        const prompt = pipeline.config[stage.id]?.prompt ?? stage.defaultPrompt;
        // 保存するときと同じく、空白だけの入力は選んでいないものとみなす
        const themeModel = model.trim();
        const isExpanded = expandedStages[stage.id] ?? false;
        const isCustomized =
          themeModel !== "" || prompt !== stage.defaultPrompt;
        const inherited = modelSettings?.stages.find(
          ({ id }) => id === stage.id
        )?.inherited;
        return (
          <div key={stage.id} className="border border-border rounded-lg">
            <button
              type="button"
              className="w-full flex items-start sm:items-center justify-between gap-4 px-4 py-3 bg-muted/50 hover:bg-muted text-left rounded-lg"
              onClick={() => toggleStage(stage.id)}
              aria-expanded={isExpanded}
            >
              <span className="flex flex-wrap items-center gap-2">
                {isExpanded ? (
                  <ChevronDown className="h-4 w-4 text-muted-foreground" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                )}
                <span className="font-medium text-sm">{stage.name}</span>
                {isCustomized && (
                  <span className="text-sm bg-primary/20 text-primary px-2 py-0.5 rounded-full whitespace-nowrap">
                    カスタム設定
                  </span>
                )}
                {isLocked && (
                  <span className="text-sm bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full whitespace-nowrap">
                    編集ロック中
                  </span>
                )}
              </span>
              <span className="text-sm text-muted-foreground hidden sm:block sm:max-w-[50%]">
                {stage.description}
              </span>
            </button>
            {isExpanded && (
              <div className="p-4 space-y-3 bg-background rounded-b-lg">
                <div>
                  <label
                    htmlFor={`stage-${stage.id}-model`}
                    className="block text-sm font-medium mb-1"
                  >
                    モデル
                  </label>
                  <div className="flex gap-2">
                    <ModelPicker
                      id={`stage-${stage.id}-model`}
                      value={model}
                      onChange={(value) =>
                        pipeline.updateStage(stage.id, "model", value)
                      }
                      providerKind={providerModels.providerKind}
                      list={providerModels.list}
                      emptyLabel="システム設定に従う"
                      disabled={isLocked}
                    />
                    {onEmergencyEdit && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onEmergencyEdit(stage.id, "model")}
                      >
                        緊急修正
                      </Button>
                    )}
                  </div>
                  {inherited && (
                    <p className="text-sm text-muted-foreground mt-1">
                      <ResolvedModelText
                        label="使われるモデル"
                        resolved={
                          themeModel
                            ? { model: themeModel, source: "theme" }
                            : inherited
                        }
                        systemConfigField="用途ごとのモデル"
                      />
                    </p>
                  )}
                  {!themeModel && inherited?.model && (
                    <ModelNotices model={inherited.model} {...providerModels} />
                  )}
                  {hasModelSettingsError && (
                    <p className="text-sm text-destructive mt-1">
                      {RESOLVED_MODEL_LOAD_ERROR}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor={`stage-${stage.id}-prompt`}
                    className="block text-sm font-medium mb-1"
                  >
                    プロンプト
                  </label>
                  <div className="flex flex-col gap-2">
                    <textarea
                      id={`stage-${stage.id}-prompt`}
                      value={prompt}
                      onChange={(e) =>
                        pipeline.updateStage(stage.id, "prompt", e.target.value)
                      }
                      disabled={isLocked}
                      className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                      rows={8}
                    />
                    {onEmergencyEdit && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onEmergencyEdit(stage.id, "prompt")}
                        className="self-start"
                      >
                        緊急修正
                      </Button>
                    )}
                  </div>
                </div>
                {isCustomized && !isLocked && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => pipeline.resetStage(stage.id)}
                  >
                    <RotateCcw className="h-3 w-3 mr-1" />
                    デフォルトに戻す
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default PipelineConfigEditor;
