/**
 * 埋め込みベクトル生成ページ
 *
 * 目的: テーマに紐づく課題・解決策の埋め込みベクトルを生成する操作UIを提供する。
 *       使われるEmbeddingモデルと、それがどこで決まったかを表示する（Issue #568）。
 *       OpenRouter では、モデルをここで選んで保存できる。それ以外の接続先ではテーマの選択が効かないため、
 *       選択欄を出さず、システム設定で変えるよう案内する。
 * 注意: モデルを変更すると既存ベクトルとの互換性がなくなるため、再生成が必要になる。
 *       選んだモデルは「モデルを保存」で保存する。保存していない選択があるときは、前のモデルで作らないよう生成させない。
 */
import React, { useEffect, useState } from "react";
import type { ChangeEvent, FC, FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import ResolvedModelText, {
  RESOLVED_MODEL_LOAD_ERROR,
} from "../components/theme/ResolvedModelText";
import { useThemeModelSettings } from "../components/theme/useThemeModelSettings";
import { Button } from "../components/ui/button";
import { apiClient } from "../services/api/apiClient";
import type { EmbeddingCollectionInfo } from "../services/api/types";

/** OpenRouter 経由で利用可能な Embedding モデル一覧 */
const AVAILABLE_EMBEDDING_MODELS: {
  group: string;
  models: { value: string; label: string }[];
}[] = [
  {
    group: "OpenAI",
    models: [
      {
        value: "openai/text-embedding-3-small",
        label: "Text Embedding 3 Small ($0.02/M)",
      },
      {
        value: "openai/text-embedding-3-large",
        label: "Text Embedding 3 Large ($0.13/M)",
      },
    ],
  },
  {
    group: "Google",
    models: [
      {
        value: "google/gemini-embedding-001",
        label: "Gemini Embedding 001 ($0.15/M)",
      },
    ],
  },
  {
    group: "Qwen",
    models: [
      {
        value: "qwen/qwen3-embedding-8b",
        label: "Qwen3 Embedding 8B ($0.01/M)",
      },
    ],
  },
];

/** テーマで選ばず、既定の決め方に従うことを表す選択肢の値 */
const NO_THEME_MODEL = "";

const ThemeEmbedding: FC = () => {
  const { themeId } = useParams<{ themeId: string }>();
  const [itemType, setItemType] = useState<"problem" | "solution" | "">("");
  const {
    settings: modelSettings,
    hasError: hasModelSettingsError,
    reload: reloadModelSettings,
  } = useThemeModelSettings(themeId);
  // まだ保存していない選択。変えていなければ null
  const [draftModel, setDraftModel] = useState<string | null>(null);
  const [isSavingModel, setIsSavingModel] = useState(false);
  const [availableCollections, setAvailableCollections] = useState<
    EmbeddingCollectionInfo[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{
    status: string;
    processedCount: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchTheme = () => {
    if (!themeId) return;
    apiClient
      .getThemeById(themeId)
      .then((themeResult) => {
        if (themeResult.isOk()) {
          setAvailableCollections(
            themeResult.value.availableEmbeddingCollections ?? []
          );
        } else {
          console.error(
            "テーマ情報の取得に失敗しました (themeId: %s):",
            themeId,
            themeResult.error.message
          );
          setError(
            "テーマ情報の取得に失敗しました。ページを再読み込みしてください。"
          );
        }
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        console.error(
          "テーマ情報の取得に失敗しました (themeId: %s):",
          themeId,
          message
        );
        setError(
          "テーマ情報の取得に失敗しました。ページを再読み込みしてください。"
        );
      });
  };

  // 生成済みコレクションの一覧を読み込む
  useEffect(() => {
    fetchTheme();
    // fetchThemeはuseCallbackで包まずコンポーネント内関数として定義。themeId変更時のみ実行する。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [themeId]);

  const handleItemTypeChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const v = e.target.value;
    if (v === "problem" || v === "solution" || v === "") {
      setItemType(v);
    }
  };

  const embedding = modelSettings?.embedding;
  const savedModel =
    embedding?.source === "theme" ? embedding.model : NO_THEME_MODEL;
  const selectedModel = draftModel ?? savedModel ?? NO_THEME_MODEL;
  const hasUnsavedModel = selectedModel !== (savedModel ?? NO_THEME_MODEL);

  /** 選んだモデルだけをテーマに保存する（埋め込みは作らない） */
  const handleSaveModel = async () => {
    if (!themeId) return;
    setIsSavingModel(true);
    setError(null);
    const saveResult = await apiClient.updateTheme(themeId, {
      embeddingModel: selectedModel || null,
    });
    if (saveResult.isErr()) {
      setError(`モデルの保存に失敗しました: ${saveResult.error.message}`);
    } else {
      await reloadModelSettings();
      setDraftModel(null);
    }
    setIsSavingModel(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (!themeId) {
      setError("テーマIDが見つかりません。");
      return;
    }

    setLoading(true);
    setError(null);
    setResult(null);

    const generateResult = await apiClient.generateThemeEmbeddings(
      themeId,
      itemType || undefined
    );

    generateResult.match(
      (data) => {
        setResult(data);
        // 生成済みコレクション一覧を更新
        fetchTheme();
      },
      (error) => {
        console.error("Embedding generation error:", error);
        setError(`埋め込み生成中にエラーが発生しました: ${error.message}`);
      }
    );

    setLoading(false);
  };

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">埋め込み生成</h1>

      <div className="bg-info/10 p-4 rounded mb-6">
        <p className="text-sm text-muted-foreground">
          注:
          ベクトル検索やクラスタリングを使用する前に、アイテムの埋め込みを生成する必要があります。
        </p>
      </div>

      <form onSubmit={handleSubmit} className="max-w-2xl mb-8">
        <div className="mb-6">
          {embedding && (
            <p className="mb-2">
              <ResolvedModelText
                label="使われるモデル"
                resolved={embedding}
                systemConfigField="埋め込みのモデル"
              />
            </p>
          )}
          {hasModelSettingsError && (
            <p className="mb-2 text-destructive">{RESOLVED_MODEL_LOAD_ERROR}</p>
          )}
          {embedding && !embedding.selectableInTheme && (
            <p className="text-sm text-muted-foreground">
              埋め込みのプロバイダーが OpenRouter
              以外のため、モデルはすべてのテーマで共通です。変えるときは、
              <Link to="/systemConfig/edit" className="underline">
                システム設定
              </Link>
              で変えてください。
            </p>
          )}
          {embedding?.selectableInTheme && (
            <>
              <label
                htmlFor="embeddingModel"
                className="block text-gray-700 font-medium mb-2"
              >
                Embeddingモデル
              </label>
              <p
                id="embeddingModelDescription"
                className="text-sm text-muted-foreground mb-2"
              >
                このテーマで使うモデルを選びます。モデルを変えると、以前の埋め込みは検索・クラスタリングに使えないため、作り直しが必要です。
              </p>
              <div className="flex gap-2">
                <select
                  id="embeddingModel"
                  name="embeddingModel"
                  value={selectedModel}
                  onChange={(e) => setDraftModel(e.target.value)}
                  disabled={isSavingModel || loading}
                  aria-describedby="embeddingModelDescription"
                  className="flex-1 px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value={NO_THEME_MODEL}>
                    テーマでは選ばない（{embedding.inherited.model}）
                  </option>
                  {AVAILABLE_EMBEDDING_MODELS.map((group) => (
                    <optgroup key={group.group} label={group.group}>
                      {group.models.map((model) => (
                        <option key={model.value} value={model.value}>
                          {model.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleSaveModel}
                  disabled={!hasUnsavedModel || isSavingModel || loading}
                >
                  {isSavingModel ? "保存中..." : "モデルを保存"}
                </Button>
              </div>
              {hasUnsavedModel && (
                <p className="mt-1 text-sm text-muted-foreground">
                  選んだモデルはまだ保存していません。保存すると、埋め込みを生成できます。
                </p>
              )}
            </>
          )}
        </div>

        <div className="mb-4">
          <label
            htmlFor="itemType"
            className="block text-gray-700 font-medium mb-2"
          >
            アイテムタイプ（オプション）
          </label>
          <select
            id="itemType"
            name="itemType"
            value={itemType}
            onChange={handleItemTypeChange}
            className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring"
          >
            <option value="">すべて</option>
            <option value="problem">問題のみ</option>
            <option value="solution">解決策のみ</option>
          </select>
        </div>

        <Button
          type="submit"
          disabled={
            loading ||
            isSavingModel ||
            hasUnsavedModel ||
            !embedding ||
            embedding.source === "unset"
          }
        >
          {loading ? "処理中..." : "埋め込み生成"}
        </Button>
      </form>

      {error && (
        <div className="bg-red-100 text-red-700 p-4 rounded mb-4">{error}</div>
      )}

      {result && (
        <div className="bg-green-100 text-green-700 p-4 rounded mb-4">
          <p>ステータス: {result.status}</p>
          <p>処理済みアイテム数: {result.processedCount}</p>
        </div>
      )}

      {availableCollections.length > 0 && (
        <div className="mt-8">
          <h2 className="text-xl font-bold mb-4">
            生成済みEmbeddingコレクション
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-gray-200 text-sm">
              <thead>
                <tr className="bg-gray-50">
                  <th className="border border-gray-200 px-4 py-2 text-left">
                    モデル
                  </th>
                  <th className="border border-gray-200 px-4 py-2 text-left">
                    コレクション名
                  </th>
                  <th className="border border-gray-200 px-4 py-2 text-right">
                    アイテム数
                  </th>
                  <th className="border border-gray-200 px-4 py-2 text-left">
                    最終生成日時
                  </th>
                </tr>
              </thead>
              <tbody>
                {availableCollections.map((col) => (
                  <tr key={col.model} className="hover:bg-gray-50">
                    <td className="border border-gray-200 px-4 py-2 font-mono text-xs">
                      {col.model}
                    </td>
                    <td className="border border-gray-200 px-4 py-2 font-mono text-xs text-gray-500">
                      {col.collectionName}
                    </td>
                    <td className="border border-gray-200 px-4 py-2 text-right">
                      {col.itemCount}
                    </td>
                    <td className="border border-gray-200 px-4 py-2">
                      {new Date(col.generatedAt).toLocaleString("ja-JP")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default ThemeEmbedding;
