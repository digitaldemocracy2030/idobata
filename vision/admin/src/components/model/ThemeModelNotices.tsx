/**
 * システム設定に出す、テーマごとのモデルの案内（Issue #568）
 *
 * 目的: システム設定を変えても変わらないテーマ（個別にモデルを選んでいるテーマ）と、
 *       埋め込みの作り直しが必要なテーマを示す。
 * 注意: 作り直しには費用がかかり、意見を外部へ送り直すので、自動では行わず、作り直す画面へのリンクを出す。
 */
import React from "react";
import type { FC } from "react";
import { Link } from "react-router-dom";
import type { ThemeModelsOverview } from "../../services/api/types";

interface CustomizedThemesNoticeProps {
  themes: ThemeModelsOverview["customizedThemes"];
  /** テーマで選んだ埋め込みのモデルが使われるか（OpenRouter だけ） */
  usesThemeEmbeddingModel: boolean;
}

/** 個別にモデルを選んでいるテーマの一覧 */
export const CustomizedThemesNotice: FC<CustomizedThemesNoticeProps> = ({
  themes,
  usesThemeEmbeddingModel,
}) => {
  const shown = themes
    .map((theme) => ({
      ...theme,
      selections: [
        ...theme.stages.map(({ name, model }) => `${name}: ${model}`),
        ...(usesThemeEmbeddingModel && theme.embeddingModel
          ? [`埋め込み: ${theme.embeddingModel}`]
          : []),
      ],
    }))
    .filter(({ selections }) => selections.length > 0);
  if (shown.length === 0) return null;
  return (
    <div className="mt-4 bg-gray-50 border border-gray-200 rounded p-3 text-sm">
      <p id="customized-themes" className="font-medium">
        個別にモデルを選んでいるテーマ
      </p>
      <p className="text-xs text-gray-600 mb-2">
        次の処理は、このページの設定ではなく、テーマで選んだモデルを使います。プロバイダーを変えるときは、新しいプロバイダーで使えるモデルか確かめてください。
      </p>
      <ul aria-labelledby="customized-themes" className="list-disc pl-5">
        {shown.map(({ id, title, selections }) => (
          <li key={id}>
            <Link to={`/themes/${id}`} className="underline">
              {title}
            </Link>
            <span className="block text-xs text-gray-600 break-all">
              {selections.join("、")}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** 埋め込みの作り直しが必要なテーマの一覧。作り直すまで出す */
export const EmbeddingRebuildNotice: FC<{
  themes: ThemeModelsOverview["rebuildThemes"];
}> = ({ themes }) => {
  if (themes.length === 0) return null;
  return (
    <div className="mt-4 bg-yellow-50 border border-yellow-300 text-yellow-900 p-3 rounded text-sm">
      <p id="rebuild-themes" className="font-medium">
        埋め込みの作り直しが必要なテーマ
      </p>
      <p className="mb-2">
        埋め込みのモデルか接続先が変わったため、前に作った埋め込みは使えません。ベクトル検索・クラスタリングを使うテーマは、「埋め込み生成」の画面で作り直してください。作り直しには費用がかかり、テーマの意見を接続先へ送り直します。
      </p>
      <ul aria-labelledby="rebuild-themes" className="list-disc pl-5">
        {themes.map(({ id, title, model }) => (
          <li key={id}>
            <Link to={`/themes/${id}/embeddings`} className="underline">
              {title}
            </Link>
            <span className="ml-2 text-xs break-all">
              {model ? `使うモデル: ${model}` : "埋め込みのモデルが未登録です"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};
