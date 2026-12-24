/**
 * ベクトル検索・クラスタリングで使う埋め込みの選択欄（Issue #568）
 *
 * 目的: 作成済みの埋め込みのうち、今の設定で使えるものだけを選べるようにする。
 *       使えるものが無ければ、作り直しが必要なことを知らせる。
 * 注意: 既定は、今使われるモデル。その埋め込みをまだ作っていなければ、使えるもののうち最初のものにする。
 */
import React from "react";
import type { ChangeEvent, FC } from "react";
import { Link } from "react-router-dom";
import type {
  EmbeddingCollectionInfo,
  ThemeModelSettings,
} from "../../services/api/types";
import { RESOLVED_MODEL_LOAD_ERROR } from "./ResolvedModelText";

type EmbeddingSettings = ThemeModelSettings["embedding"];

/**
 * 使うモデルを決める
 * @param selected - 画面で選んだモデル。選んでいなければ undefined
 * @returns 使えるモデルが無ければ undefined（サーバーが、今使われるモデルに決める）
 */
export const pickSearchModel = (
  embedding: EmbeddingSettings | undefined,
  selected: string | undefined
): string | undefined => {
  if (!embedding) return undefined;
  const { searchableModels, model } = embedding;
  return (
    [selected, model].find(
      (candidate): candidate is string =>
        typeof candidate === "string" && searchableModels.includes(candidate)
    ) ?? searchableModels[0]
  );
};

/** 埋め込みを作ってあるのに、今の設定で使えるものが無いか（実行しても結果が出ない） */
export const hasNoUsableEmbedding = (
  embedding: EmbeddingSettings | undefined
): boolean =>
  Boolean(embedding?.needsRebuild) && embedding?.searchableModels.length === 0;

interface SearchableEmbeddingFieldProps {
  themeId: string | undefined;
  embedding: EmbeddingSettings | undefined;
  /** 使われるモデルを取得できなかった */
  hasError: boolean;
  collections: EmbeddingCollectionInfo[];
  value: string | undefined;
  onChange: (e: ChangeEvent<HTMLSelectElement>) => void;
}

const SearchableEmbeddingField: FC<SearchableEmbeddingFieldProps> = ({
  themeId,
  embedding,
  hasError,
  collections,
  value,
  onChange,
}) => {
  if (hasError) {
    return <p className="mb-4 text-destructive">{RESOLVED_MODEL_LOAD_ERROR}</p>;
  }
  if (!embedding) return null;
  const searchable = collections.filter(({ model }) =>
    embedding.searchableModels.includes(model)
  );
  return (
    <>
      {embedding.needsRebuild && (
        <p className="mb-4 bg-yellow-50 border border-yellow-300 text-yellow-900 p-3 rounded text-sm">
          埋め込みの作り直しが必要です。今使われるモデルと接続先で作った埋め込みが、そろっていません。
          <Link to={`/themes/${themeId}/embeddings`} className="underline">
            埋め込み生成
          </Link>
          で作り直してください。
        </p>
      )}
      {searchable.length > 0 && (
        <div className="mb-4">
          <label
            htmlFor="model"
            className="block text-gray-700 font-medium mb-2"
          >
            使用するEmbeddingモデル
          </label>
          <select
            id="model"
            name="model"
            value={value ?? ""}
            onChange={onChange}
            className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring"
          >
            {searchable.map((col) => (
              <option key={col.model} value={col.model}>
                {col.model}（{col.itemCount}件）
              </option>
            ))}
          </select>
        </div>
      )}
    </>
  );
};

export default SearchableEmbeddingField;
