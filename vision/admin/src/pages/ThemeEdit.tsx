/**
 * テーマ編集ページ
 *
 * テーマの内容を「設定」「AIパイプライン」「重要論点」「意見」「その他の意見」「意見への反応」の
 * タブに分けて表示する。
 * 参考資料はテーマの内容の一部として「設定」タブに置く。
 * 選んだタブは URL のクエリ（?tab=）に残し、再読み込みやリンクの共有で同じタブを開けるようにする。
 * 管理者の確認を待つ意見があれば、どのタブでも件数を知らせる（Issue #512）。
 * チャットスレッド一覧と分析ツール（埋め込み生成・ベクトル検索・クラスタリング）へのリンクはヘッダーに置く。
 *
 * 注意: 「設定」タブの「更新」で保存されるのは、基本情報、参加者への約束と返事、公開設定だけである。
 *       AIパイプラインは「AIパイプライン」タブの保存ボタンで別に保存する。
 *       参考資料の追加や論点の生成などは、その場で API を呼び出す。
 */
import React from "react";
import { useEffect, useState } from "react";
import type { FC } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useProviderModels } from "../components/model/useProviderModels";
import OpinionReactionsPanel from "../components/theme/OpinionReactionsPanel";
import OpinionsPanel from "../components/theme/OpinionsPanel";
import OtherOpinionsPanel from "../components/theme/OtherOpinionsPanel";
import SharpQuestionsPanel from "../components/theme/SharpQuestionsPanel";
import ThemeDocumentsPanel from "../components/theme/ThemeDocumentsPanel";
import ThemeForm from "../components/theme/ThemeForm";
import ThemePipelinePanel from "../components/theme/ThemePipelinePanel";
import { usePendingOpinionCount } from "../components/theme/usePendingOpinionCount";
import { Button } from "../components/ui/button";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../components/ui/tabs";
import { apiClient } from "../services/api/apiClient";
import type { Theme } from "../services/api/types";

/** タブの一覧。並び順は画面に表示する順と同じ */
const THEME_EDIT_TABS = [
  { value: "settings", label: "設定" },
  { value: "pipeline", label: "AIパイプライン" },
  { value: "questions", label: "重要論点" },
  { value: "all-opinions", label: "意見" },
  { value: "opinions", label: "その他の意見" },
  { value: "reactions", label: "意見への反応" },
] as const;

type ThemeEditTab = (typeof THEME_EDIT_TABS)[number]["value"];

/** URL にタブの指定がないとき、または知らない値のときに開くタブ */
const DEFAULT_TAB: ThemeEditTab = "settings";

/** URL のクエリの値が、このページのタブのどれかであるかを判定する */
const isThemeEditTab = (value: string | null): value is ThemeEditTab =>
  THEME_EDIT_TABS.some((tab) => tab.value === value);

const ThemeEdit: FC = () => {
  const { themeId } = useParams<{ themeId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [theme, setTheme] = useState<Theme | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // モデルの選択欄と費用の目安に使う、接続先のモデルの一覧。両方のタブで使うので、ここで1回だけ取る
  const providerModels = useProviderModels();
  // AIパイプラインを保存した回数。重要論点と参考資料の、使われるモデルを読み直す合図にする（Issue #568）
  const [pipelineSaveCount, setPipelineSaveCount] = useState(0);
  // 意見を非公開にした・元に戻した回数。意見を出すほかのパネルを読み直す合図にする（Issue #512）
  const [opinionsVersion, setOpinionsVersion] = useState(0);

  // 意見の一覧を読み直させる合図（Issue #512）
  const [opinionsReloadKey, setOpinionsReloadKey] = useState(0);
  const pendingOpinionCount = usePendingOpinionCount(themeId, opinionsVersion);

  const requestedTab = searchParams.get("tab");
  const activeTab = isThemeEditTab(requestedTab) ? requestedTab : DEFAULT_TAB;

  /** タブを切り替え、URL のクエリに残す。タブの切り替えごとに履歴を増やさないよう置き換える */
  const handleTabChange = (value: string) => {
    if (!isThemeEditTab(value)) return;
    setSearchParams({ tab: value }, { replace: true });
  };

  useEffect(() => {
    const fetchTheme = async () => {
      if (!themeId) {
        navigate("/themes");
        return;
      }

      setLoading(true);
      const result = await apiClient.getThemeById(themeId);

      result.match(
        (data) => {
          setTheme(data);
          setError(null);
        },
        (error) => {
          console.error("Failed to fetch theme %s:", themeId, error);
          setError("テーマの取得に失敗しました。");
        }
      );

      setLoading(false);
    };

    fetchTheme();
  }, [themeId, navigate]);

  if (loading) {
    return <div className="text-center py-4">読み込み中...</div>;
  }

  if (error) {
    return (
      <div className="bg-red-100 text-red-700 p-4 rounded mb-4">{error}</div>
    );
  }

  if (!theme) {
    return <div className="text-center py-4">テーマが見つかりません。</div>;
  }

  return (
    <div>
      <div className="flex flex-col gap-4 mb-6 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-sm text-muted-foreground">テーマ編集</p>
          <h1 className="text-2xl font-bold break-words">{theme.title}</h1>
        </div>
        <nav
          aria-label="このテーマの関連ページ"
          className="flex flex-wrap gap-2"
        >
          <Button asChild variant="outline" size="sm">
            <Link to={`/themes/${theme._id}/threads`}>
              チャットスレッド一覧
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to={`/themes/${theme._id}/embeddings`}>埋め込み生成</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to={`/themes/${theme._id}/vector-search`}>ベクトル検索</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to={`/themes/${theme._id}/clustering`}>クラスタリング</Link>
          </Button>
        </nav>
      </div>

      {pendingOpinionCount > 0 && (
        <output className="mb-4 flex flex-wrap items-center gap-3 rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <span>
            {`確認待ちの意見が ${pendingOpinionCount} 件あります。公開するまで参加者には見えません。`}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              handleTabChange("all-opinions");
              setOpinionsReloadKey((key) => key + 1);
            }}
          >
            意見を確かめる
          </Button>
        </output>
      )}

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className="h-auto flex-wrap justify-start">
          {THEME_EDIT_TABS.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {/*
          どのタブも forceMount で常に描画し、選ばれていないタブは hidden で隠す。
          理由: 切り替えのたびに描画し直すと、設定タブで保存前に入力した内容が消えてしまうため
        */}
        <TabsContent
          value="settings"
          forceMount
          hidden={activeTab !== "settings"}
          className="mt-6"
        >
          <ThemeForm
            theme={theme}
            afterSections={
              // テーマの参考資料（issue #200）。ThemeForm は保存後に一覧へ戻るため、取得時のステータスが保存済みの値になる
              <ThemeDocumentsPanel
                themeId={theme._id}
                themeStatus={theme.status}
                modelList={providerModels.list}
                modelSettingsVersion={pipelineSaveCount}
              />
            }
          />
        </TabsContent>

        <TabsContent
          value="pipeline"
          forceMount
          hidden={activeTab !== "pipeline"}
          className="mt-6"
        >
          <ThemePipelinePanel
            theme={theme}
            providerModels={providerModels}
            onSaved={() => setPipelineSaveCount((count) => count + 1)}
          />
        </TabsContent>

        <TabsContent
          value="questions"
          forceMount
          hidden={activeTab !== "questions"}
          className="mt-6"
        >
          <SharpQuestionsPanel
            themeId={theme._id}
            questionGenerationMethod={theme.questionGenerationMethod}
            modelSettingsVersion={pipelineSaveCount}
            opinionsVersion={opinionsVersion}
          />
        </TabsContent>

        <TabsContent
          value="all-opinions"
          forceMount
          hidden={activeTab !== "all-opinions"}
          className="mt-6"
        >
          <OpinionsPanel
            themeId={theme._id}
            reloadKey={opinionsReloadKey}
            onVisibilityChanged={() =>
              setOpinionsVersion((version) => version + 1)
            }
          />
        </TabsContent>

        <TabsContent
          value="opinions"
          forceMount
          hidden={activeTab !== "opinions"}
          className="mt-6"
        >
          <OtherOpinionsPanel
            themeId={theme._id}
            opinionsVersion={opinionsVersion}
          />
        </TabsContent>

        <TabsContent
          value="reactions"
          forceMount
          hidden={activeTab !== "reactions"}
          className="mt-6"
        >
          <OpinionReactionsPanel
            themeId={theme._id}
            opinionsVersion={opinionsVersion}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default ThemeEdit;
