/**
 * システム設定からのモデルの変更を、テーマの変更履歴に残すサービス
 *
 * 目的: テーマでモデルを選んでいない処理は、システム設定のモデルに従う。システム設定を変えると、
 *       公開済みのテーマで使うモデルも変わるので、透明性ページの変更履歴から分かるようにする。
 * 注意:
 *   - 下書きのテーマには残さない（公開前の変更は、緊急修正と同じく履歴の対象にしない）。
 *     終了・アーカイブのテーマは、レポートの生成や再開で新しいモデルを使いうるので残す
 *   - 使うモデルは、画面の表示・実際の呼び出しと同じ関数（describeStageModel）で決める
 *   - 起動時の .env の取り込みでは呼ばない（v1.0 で使っていたモデルを移すだけで、変更ではないため）
 */
import type { Types } from "mongoose";
import { PIPELINE_STAGES } from "../constants/pipelineStages.js";
import PipelineConfigChangeLog from "../models/PipelineConfigChangeLog.js";
import Theme from "../models/Theme.js";
import {
  type LlmSettingsUpdate,
  type ModelRegistration,
  readModelRegistration,
  updateLlmSettings,
} from "./llmConnectionService.js";
import { describeStageModel } from "./modelSettingsService.js";

/** 変更履歴に残す理由（参加者にも見える） */
const SYSTEM_MODEL_CHANGE_REASON = "システム設定のモデルを変更したため";

/** 設定は保存できたが、変更履歴を残せなかったことを表すエラー */
export class ModelChangeLogError extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "設定は保存しましたが、テーマの変更履歴にモデルの変更を残せませんでした。",
      options
    );
    this.name = "ModelChangeLogError";
  }
}

/** 変更の前後で使うモデルが変わった処理を、テーマごとに変更履歴へ残す */
const recordModelChanges = async (
  before: ModelRegistration,
  after: ModelRegistration,
  changedBy: Types.ObjectId | string | undefined
): Promise<void> => {
  const themes = await Theme.find({ status: { $ne: "draft" } }).select(
    "pipelineConfig"
  );
  // 1 回の変更は同じ日時にそろえる（画面で 1 件にまとめるため）
  const changedAt = new Date();
  const logs = themes.flatMap((theme) =>
    PIPELINE_STAGES.flatMap((stage) => {
      const themeModel = theme.pipelineConfig?.get(stage.id)?.model;
      const previous = describeStageModel(before, stage, themeModel).model;
      const next = describeStageModel(after, stage, themeModel).model;
      if (previous === next) return [];
      return [
        {
          themeId: theme._id,
          stageId: stage.id,
          origin: "system" as const,
          // モデルが未登録（null）なら欄を持たない
          previousModel: previous ?? undefined,
          newModel: next ?? undefined,
          reason: SYSTEM_MODEL_CHANGE_REASON,
          changedBy,
          changedAt,
        },
      ];
    })
  );
  if (logs.length > 0) await PipelineConfigChangeLog.insertMany(logs);
};

/** システム設定を保存し、使うモデルが変わったテーマの変更履歴に残す */
export const updateLlmSettingsWithChangeLog = async (
  update: LlmSettingsUpdate,
  changedBy: Types.ObjectId | string | undefined
): Promise<void> => {
  const before = await readModelRegistration();
  await updateLlmSettings(update);
  try {
    await recordModelChanges(before, await readModelRegistration(), changedBy);
  } catch (error) {
    throw new ModelChangeLogError({ cause: error });
  }
};
