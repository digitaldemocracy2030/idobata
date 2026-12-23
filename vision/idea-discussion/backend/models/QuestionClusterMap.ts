/**
 * 重要論点の散布図の記録モデル（issue #301）
 *
 * 目的: クラスタリング方式で重要論点を作ったときの、意見ごとの2次元の座標とクラスタ、
 *       クラスタごとに作った論点を記録し、管理画面で広聴AIのような散布図を描けるようにする。
 * 仕様: クラスタリング1回（論点を1件以上保存できたもの）ごとに1件を作る。上書きはしない。
 *       座標は python-service がクラスタ分けに使った UMAP の座標で、図のまとまりと論点のまとまりが一致する。
 *       論点の候補にしたクラスタには、立場の判定の結果（争点になる案・論点の形・意見ごとの立場）を残す（issue #277）。
 * 注意: 意見の文は保存しない（表示のときに Problem から読む）。
 *       テーマの削除で一緒に消す（services/themeDeletionService.ts）。
 */

import mongoose from "mongoose";
import {
  QUESTION_FORM_NAMES,
  STANCE_LABELS,
} from "../services/clusterStance.js";
import type { IQuestionClusterMap } from "../types/index.js";

/** クラスタの立場の判定の結果（issue #277） */
const clusterStanceSchema = new mongoose.Schema(
  {
    // 争点になる具体的な案。無ければ null
    proposal: { type: String, default: null },
    form: {
      type: String,
      enum: Object.keys(QUESTION_FORM_NAMES),
      required: true,
    },
    // 立場を判定した意見（課題のあとに、割り当てた解決策）
    items: [
      {
        _id: false,
        // 課題（Problem）か解決策（Solution）の ID。どちらかは itemType で決まる
        itemId: { type: mongoose.Schema.Types.ObjectId, required: true },
        itemType: {
          type: String,
          enum: ["problem", "solution"],
          required: true,
        },
        stance: { type: String, enum: [...STANCE_LABELS], required: true },
      },
    ],
  },
  { _id: false }
);

const questionClusterMapSchema = new mongoose.Schema<IQuestionClusterMap>(
  {
    themeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Theme",
      required: true,
    },
    // クラスタ分けに使った埋め込みモデルと乱数の種（同じ条件で再現できるようにする）
    embeddingModel: { type: String, required: true },
    seed: { type: Number, required: true },
    threshold: {
      kind: { type: String, enum: ["opinions"], required: true },
      min: { type: Number, required: true },
    },
    // 立場の判定に使ったモデル（ステージ cluster_stance）。立場の判定を加える前の記録には無い
    stanceModel: { type: String, default: null },
    points: [
      {
        _id: false,
        problemId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Problem",
          required: true,
        },
        x: { type: Number, required: true },
        y: { type: Number, required: true },
        label: { type: Number, required: true },
      },
    ],
    clusters: [
      {
        _id: false,
        label: { type: Number, required: true },
        problemCount: { type: Number, required: true },
        writerCount: { type: Number, required: true },
        questionId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "SharpQuestion",
          default: null,
        },
        // 立場の判定の結果。論点の候補にならなかったクラスタは null
        stance: { type: clusterStanceSchema, default: null },
      },
    ],
  },
  { timestamps: true }
); // createdAt, updatedAt を自動追加

// テーマの最新の記録を探すクエリ（themeId で絞り、作成日時の降順）に使う
questionClusterMapSchema.index({ themeId: 1, createdAt: -1 });

const QuestionClusterMap = mongoose.model<IQuestionClusterMap>(
  "QuestionClusterMap",
  questionClusterMapSchema
);

export default QuestionClusterMap;
