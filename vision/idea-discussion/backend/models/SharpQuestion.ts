/**
 * 重要論点モデル
 *
 * 目的: テーマに対して生成された "How might we..." 形式の重要論点を管理する。
 * 注意: clusteringResults は Map 型で、クラスタリング処理の結果を格納する。
 *       status が draft の論点は参加者に見せない（issue #272）。状態を持たない既存の論点は公開中として扱う。
 */

import mongoose from "mongoose";
import { QUESTION_STATUSES } from "../constants/questionStatuses.js";
import type { ISharpQuestion } from "../types/index.js";

/** 重要論点の取り下げの記録（issue #272）。論点の中に埋め込む */
const withdrawalSchema = new mongoose.Schema(
  {
    reason: { type: String, required: true },
    withdrawnAt: { type: Date, required: true },
    // 取り下げた管理者。テーマのインポートで取り込んだ論点では、インポート先で再現できないため持たない
    withdrawnBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminUser",
      required: false,
    },
  },
  { _id: false }
);

/** 取り下げた論点の文を伏せた記録（Issue #596）。元に戻しても消さず、戻した日時と管理者を足す */
const redactionSchema = new mongoose.Schema(
  {
    reason: { type: String, required: true },
    redactedAt: { type: Date, required: true },
    // 管理者は、テーマのインポートで取り込んだ論点では持たない（withdrawnBy と同じ）
    redactedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminUser",
      required: false,
    },
    restoredAt: { type: Date, required: false },
    restoredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminUser",
      required: false,
    },
  },
  { _id: false }
);

const sharpQuestionSchema = new mongoose.Schema<ISharpQuestion>(
  {
    questionText: {
      // "How might we..." 形式の重要論点
      type: String,
      required: true,
    },
    status: {
      // 公開の状態（issue #272）。生成時は draft とし、管理者が公開すると published になる。
      // 既定値は置かない。置くと、状態を持たない既存の論点を読み込んだとき、保存していない値が付くため。
      // 状態を持たない論点は公開中として扱う（constants/questionStatuses.ts）
      type: String,
      enum: QUESTION_STATUSES,
      required: false,
    },
    deletionStartedAt: {
      // 下書きの削除を始めた日時（issue #272）。削除の途中の論点を公開させないための印。
      // 削除が途中で失敗した場合も残り、削除の再実行で論点ごと消える。
      // 作り直しで同じ文の論点が生成されたら、印を外して下書きに戻す
      type: Date,
      required: false,
    },
    withdrawal: {
      // 取り下げの記録（issue #272）。status が withdrawn の論点だけが持つ。取り下げ後も書き換えない
      type: withdrawalSchema,
      required: false,
    },
    redaction: {
      // 文を伏せた記録（Issue #596）。status が withdrawn の論点だけが持つ。
      // 論点の文は消さずに残すため、参加者に返す前に isQuestionRedacted で確かめる（constants/questionStatuses.ts）
      type: redactionSchema,
      required: false,
    },
    tagLine: {
      type: String,
      required: false,
    },
    tags: {
      type: [String],
      default: [],
    },
    sourceProblemIds: [
      {
        // (任意) この重要論点の生成に使用された `problems` のIDリスト
        type: mongoose.Schema.Types.ObjectId,
        ref: "Problem",
      },
    ],
    themeId: {
      // 追加：所属するテーマのID
      type: mongoose.Schema.Types.ObjectId,
      ref: "Theme",
      required: true,
    },
    clusteringResults: {
      type: Map,
      of: Object,
      default: {},
    },
  },
  { timestamps: true }
); // createdAt, updatedAt を自動追加

const SharpQuestion = mongoose.model<ISharpQuestion>(
  "SharpQuestion",
  sharpQuestionSchema
);

export default SharpQuestion;
