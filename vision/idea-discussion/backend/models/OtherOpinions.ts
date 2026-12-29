/**
 * 「その他の意見」モデル
 *
 * 目的: 重要論点に拾われなかった意見を、テーマごとにまとめた要約を管理する（issue #147）。
 * 注意: version フィールドで、同じテーマに対する複数の版を管理する（上書きせずに版を重ねる）。
 *       problemIds・solutionIds・sourceProblemIds・sourceSolutionIds は要約の材料にした課題・解決策の ID で、
 *       画面では使わないため参加者・管理者に返さない。
 *       記録が欠けている以前の版があるため、材料は services/otherOpinionSources.ts で読む。
 */

import mongoose from "mongoose";
import type { IOtherOpinions } from "../types/index.js";

const otherOpinionsSchema = new mongoose.Schema<IOtherOpinions>(
  {
    themeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Theme",
      required: true,
    },
    groups: [
      {
        summary: {
          type: String,
          required: true,
        },
        problemIds: [
          {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Problem",
          },
        ],
        // 解決策を材料に加える前の版（v2.0.0 まで）には無い
        solutionIds: [
          {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Solution",
          },
        ],
      },
    ],
    // 既定値は置かない。記録の無い以前の版を、記録があるものと取り違えないようにするため（Issue #512）
    recordsAllSources: { type: Boolean, required: false },
    // LLM に渡した課題・解決策のすべて。既定値は置かない（記録の無い以前の版と見分けるため）
    sourceProblemIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Problem" }],
      default: undefined,
    },
    sourceSolutionIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Solution" }],
      default: undefined,
    },
    version: {
      type: Number,
      required: true,
      default: 1,
    },
  },
  { timestamps: true }
); // createdAt, updatedAt を自動追加

// 同じテーマで生成が重なっても、同じ版の番号で保存されないようにする（後から保存した方が失敗する）。
// 最新の版を探すクエリ（themeId で絞り、version の降順）にも使う
otherOpinionsSchema.index({ themeId: 1, version: -1 }, { unique: true });

const OtherOpinions = mongoose.model<IOtherOpinions>(
  "OtherOpinions",
  otherOpinionsSchema
);

export default OtherOpinions;
