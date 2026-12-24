/**
 * 使われるモデルと、それがどこで決まったかの表示（Issue #568）
 *
 * 目的: 「AIパイプライン」「埋め込み生成」「重要論点」の画面で、同じ書き方で表示する。
 * 注意: 未登録のときは既定のモデル名を出さない。その処理はエラーになるため、登録する場所を伝える。
 */
import type { FC } from "react";
import React from "react";
import type { ModelSource, ResolvedModel } from "../../services/api/types";

/** 決まった場所の表示名 */
const MODEL_SOURCE_LABELS: Record<Exclude<ModelSource, "unset">, string> = {
  theme: "このテーマの設定",
  system: "システム設定",
  default: "既定",
};

/** 使われるモデルを取得できなかったときの文 */
export const RESOLVED_MODEL_LOAD_ERROR =
  "使われるモデルを取得できませんでした。ページを再読み込みしてください。";

interface ResolvedModelTextProps {
  /** モデル名の前に出す、処理の名前など */
  label: string;
  resolved: ResolvedModel;
  /** 未登録のときに案内する、システム設定の欄の名前 */
  systemConfigField: string;
}

const ResolvedModelText: FC<ResolvedModelTextProps> = ({
  label,
  resolved,
  systemConfigField,
}) => (
  <>
    {resolved.source === "unset"
      ? `${label}: 未登録（このままでは処理がエラーになります。システム設定の「${systemConfigField}」で登録してください）`
      : `${label}: ${resolved.model}（${MODEL_SOURCE_LABELS[resolved.source]}）`}
  </>
);

export default ResolvedModelText;
