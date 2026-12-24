/**
 * モデルの単価と注意（提供終了の予定・一覧に無い）の表示（Issue #568）
 */
import React from "react";
import type { FC } from "react";
import type { LlmProviderKind } from "../../services/api/types";
import {
  type ModelListResult,
  findModelDetail,
  formatPricing,
  isMissingFromList,
} from "../../utils/modelList";

interface ModelNoticesProps {
  /** モデル名。空なら何も出さない */
  model: string;
  providerKind: LlmProviderKind | null;
  list: ModelListResult;
}

const ModelNotices: FC<ModelNoticesProps> = ({ model, providerKind, list }) => {
  if (!model) return null;
  const detail = findModelDetail(list, model);
  const pricing = formatPricing(detail);
  return (
    <>
      {pricing && (
        <p className="text-sm text-muted-foreground mt-1">{pricing}</p>
      )}
      {detail?.expirationDate && (
        <p className="text-sm text-amber-700 mt-1">
          このモデルは {detail.expirationDate}{" "}
          に提供が終わる予定です。別のモデルに変えてください。
        </p>
      )}
      {isMissingFromList(list, providerKind, model) && (
        <p className="text-sm text-amber-700 mt-1">
          プロバイダーの一覧に無いモデルです。名前が正しいか、提供が終わっていないか確かめてください。
        </p>
      )}
    </>
  );
};

export default ModelNotices;
