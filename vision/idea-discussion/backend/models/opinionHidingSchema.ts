/**
 * 意見を非公開にした記録の Mongoose スキーマ（Issue #512）
 *
 * 目的: 課題・解決策のモデルで、公開の状態と、非公開にした記録の形を共有する。
 * 注意: visibility に既定値は置かない。状態を持たない既存の意見は公開として扱う（constants/opinionVisibility.ts）。
 *       記録は元に戻しても消さず、戻した日時と管理者を足す。もう一度非公開にすると、新しい記録で置き換える。
 *       outputsStaleBefore は記録の外に置く。もう一度非公開にして戻しても、作り直していない生成物が見えないようにするため。
 */
import mongoose from "mongoose";
import {
  OPINION_HIDING_REASONS,
  OPINION_VISIBILITIES,
} from "../constants/opinionVisibility.js";

/** 管理者への参照。テーマのインポートで取り込んだ意見では、インポート先で再現できないため持たない */
const adminRef = {
  type: mongoose.Schema.Types.ObjectId,
  ref: "AdminUser",
  required: false,
};

const opinionHidingSchema = new mongoose.Schema(
  {
    reason: { type: String, enum: OPINION_HIDING_REASONS, required: true },
    hiddenAt: { type: Date, required: true },
    hiddenBy: adminRef,
    restoredAt: { type: Date, required: false },
    restoredBy: adminRef,
    // 非公開にしたときの、文の版。元に戻すときに、非公開の間に文が変わったかを確かめる
    hiddenVersion: { type: Number, required: false },
  },
  { _id: false }
);

/** 課題・解決策のスキーマに足す、公開の状態と、非公開にした記録のフィールド */
export const opinionVisibilityFields = {
  visibility: { type: String, enum: OPINION_VISIBILITIES, required: false },
  hiding: { type: opinionHidingSchema, required: false },
  // この日時までに作った生成物は、作り直すまで参加者に見せない（services/opinionOutputs.ts）。
  // 非公開の間に文が変わった意見を、元に戻したときに記録する
  outputsStaleBefore: { type: Date, required: false },
};
