/**
 * ベクトル検索・クラスタリングで使う埋め込みの選択欄（Issue #568）
 *
 * 目的: 作成済みの埋め込みのうち、今の設定で使えるものだけを選べるようにする。
 *       使えるものが無ければ、作る必要があることを知らせる。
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
 * @returns 設定を取得できていないか、使えるモデルが無ければ undefined。このときは、検索・クラスタリングを実行させない
 *          （モデルを省いて送ると、画面に出していないモデルで実行されるため）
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

interface SearchableEmbeddingFieldProps {
  themeId: string | undefined;
  embedding: EmbeddingSettings | undefined;
  /** 使われるモデルを取得できなかった */
  hasError: boolean;
  /** 作成済みの埋め込みの記録。件数を出すためだけに使う（取得した時点が違うことがあるので、選択肢は決めない） */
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
  const { searchableModels, needsRebuild } = embedding;
  const itemCounts = new Map(
    collections.map(({ model, itemCount }) => [model, itemCount])
  );
  return (
    <>
      {needsRebuild && (
        <p className="mb-4 bg-yellow-50 border border-yellow-300 text-yellow-900 p-3 rounded text-sm">
          埋め込みの作り直しが必要です。今使われるモデルと接続先で作った埋め込みが、そろっていません。
          <Link to={`/themes/${themeId}/embeddings`} className="underline">
            埋め込み生成
          </Link>
          で作り直してください。
        </p>
      )}
      {!needsRebuild && searchableModels.length === 0 && (
        <p className="mb-4 text-sm text-muted-foreground">
          埋め込みがまだありません。
          <Link to={`/themes/${themeId}/embeddings`} className="underline">
            埋め込み生成
          </Link>
          で作ってください。
        </p>
      )}
      {searchableModels.length > 0 && (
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
            {searchableModels.map((model) => (
              <option key={model} value={model}>
                {itemCounts.has(model)
                  ? `${model}（${itemCounts.get(model)}件）`
                  : model}
              </option>
            ))}
          </select>
        </div>
      )}
    </>
  );
};

export default SearchableEmbeddingField;
