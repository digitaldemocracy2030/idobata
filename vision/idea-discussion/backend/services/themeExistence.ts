/**
 * テーマが削除されたかの確かめ
 *
 * 目的: LLM の応答を待つ間に管理者がテーマを削除したとき、応答の後に保存したデータを消すかどうかを決める。
 * 注意: 消してよいのは、テーマが無いと確かめられたときだけ。DB を読めなかったときは、削除されていないものとして
 *       続ける。ここで失敗にすると、残っているテーマで、保存した会話や意見の後の処理（抽出済みの記録・通知・
 *       論点への結び付け）が抜ける。
 */
import type { Types } from "mongoose";
import Theme from "../models/Theme.js";

/**
 * @param themeId 確かめるテーマの ID
 * @returns テーマが無いと確かめられたら true。残っているか、DB を読めなかったら false
 */
export const isThemeConfirmedDeleted = async (
  themeId: string | Types.ObjectId
): Promise<boolean> => {
  try {
    return (await Theme.findById(themeId).select("_id").lean()) === null;
  } catch (error) {
    console.error("Failed to check whether the theme still exists:", error);
    return false;
  }
};
