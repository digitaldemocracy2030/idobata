/**
 * PipelineConfigChangeLog モデル
 *
 * 目的: 公開済みテーマのパイプライン設定（プロンプト・モデル）が、緊急修正かシステム設定の変更で
 *       変わったときの変更履歴を記録する。変更理由・変更前後の差分・変更者を保持し、
 *       透明性APIで公開することで説明責任を担保する。
 * 注意: このログは緊急修正APIと、システム設定の保存（systemModelChangeLogService）から記録される。削除・更新は原則禁止。
 */

import mongoose from "mongoose";
import type { IPipelineConfigChangeLog } from "../types/index.js";

const pipelineConfigChangeLogSchema =
  new mongoose.Schema<IPipelineConfigChangeLog>(
    {
      themeId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Theme",
        required: true,
      },
      stageId: { type: String, required: true },
      // システム設定からの変更だけ "system"。緊急修正では持たない
      origin: { type: String, enum: ["system"] },
      previousModel: { type: String },
      previousPrompt: { type: String },
      newModel: { type: String },
      newPrompt: { type: String },
      // 変更理由。緊急修正では管理者が入力し、システム設定からの変更では決まった文を入れる
      reason: { type: String, required: true },
      changedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "AdminUser",
      },
      changedAt: { type: Date, default: Date.now },
    },
    { timestamps: true }
  );

// themeId + changedAt の複合インデックス（透明性APIのクエリパフォーマンス確保）
pipelineConfigChangeLogSchema.index({ themeId: 1, changedAt: 1 });

const PipelineConfigChangeLog = mongoose.model<IPipelineConfigChangeLog>(
  "PipelineConfigChangeLog",
  pipelineConfigChangeLogSchema
);

export default PipelineConfigChangeLog;
