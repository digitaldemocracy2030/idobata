/**
 * テーマで使われるモデルの一覧（Issue #568）
 *
 * 目的: 管理画面と透明性ページに、処理ごとに実際に使われるモデルと、それがどこで決まったかを出す。
 *       システム設定の画面には、個別にモデルを選んでいるテーマと、埋め込みの作り直しが必要なテーマを出す。
 * 注意: 決め方は、LLM・埋め込みの呼び出しと同じ関数（llmConnectionService の pickTierModel・pickEmbeddingModel）を使う。
 *       ここに別の決め方を書くと、表示と実際のモデルが食い違う。
 */
import {
  type IPipelineStage,
  PIPELINE_STAGES,
} from "../constants/pipelineStages.js";
import Problem from "../models/Problem.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import type { ITheme } from "../types/index.js";
import {
  type EmbeddingThemeFields,
  type ModelRegistration,
  type ResolvedModel,
  currentEmbeddingCollection,
  isEmbeddingModelSelectableInTheme,
  listSearchableEmbeddingModels,
  pickEmbeddingModel,
  pickTierModel,
  readModelRegistration,
} from "./llmConnectionService.js";

/** 使われるモデルと、テーマで選ばなかったときに使われるモデル */
type ThemeResolvedModel = ResolvedModel & { inherited: ResolvedModel };

/** テーマで使われるモデルの一覧 */
export interface ThemeModelSettings {
  stages: (ThemeResolvedModel & { id: string })[];
  embedding: ThemeResolvedModel & {
    /** テーマで選んだモデルが効く接続先か */
    selectableInTheme: boolean;
    /** 作成済みの埋め込みのうち、今の設定で検索・クラスタリングに使えるモデル */
    searchableModels: string[];
    /** 前に埋め込みを作った意見に、今使うモデルと接続先のものが無いか */
    needsRebuild: boolean;
  };
}

/**
 * 処理に使われるモデルを決める（テーマの選択 > システム設定 > 既定）
 * @param themeModel - テーマで選んだモデル
 */
export const describeStageModel = (
  registration: ModelRegistration,
  stage: Pick<IPipelineStage, "tier" | "defaultModel">,
  themeModel: string | null | undefined
): ThemeResolvedModel => {
  const inherited = pickTierModel(registration, stage.tier, stage.defaultModel);
  // 以前に保存された空のモデルは、実行時（resolveStageConfig）にエラーになる。使われないモデルを出さない
  if (themeModel === "") return { model: null, source: "unset", inherited };
  return themeModel
    ? { model: themeModel, source: "theme", inherited }
    : { ...inherited, inherited };
};

/**
 * 埋め込みの作り直しが必要か（前に埋め込みを作った意見のうち、今使うモデルと接続先のものが無いものがあるか）
 * 注意: テーマの記録（availableEmbeddingCollections）だけでは判定しない。課題か解決策の一方だけを作っても、
 *       記録が付くため。論点ごとの生成の印（コレクション名:question:論点の ID）は、テーマの埋め込みではないので除く。
 */
const needsEmbeddingRebuild = async (
  registration: ModelRegistration,
  theme: EmbeddingThemeFields
): Promise<boolean> => {
  if (theme.collections.length === 0) return false;
  const outdated = {
    themeId: theme.id,
    embeddingGeneratedCollections: {
      $elemMatch: { $not: /:question:/ },
      $ne: currentEmbeddingCollection(registration, theme),
    },
  };
  return Boolean(
    (await Problem.exists(outdated)) ?? (await Solution.exists(outdated))
  );
};

/** テーマで使われるモデルの一覧を作る */
export async function describeThemeModels(
  theme: Pick<
    ITheme,
    | "_id"
    | "pipelineConfig"
    | "embeddingModel"
    | "availableEmbeddingCollections"
  >
): Promise<ThemeModelSettings> {
  const registration = await readModelRegistration();
  const embeddingFields: EmbeddingThemeFields = {
    id: String(theme._id),
    embeddingModel: theme.embeddingModel,
    collections: theme.availableEmbeddingCollections ?? [],
  };
  return {
    stages: PIPELINE_STAGES.map((stage) => ({
      id: stage.id,
      ...describeStageModel(
        registration,
        stage,
        theme.pipelineConfig?.get(stage.id)?.model
      ),
    })),
    embedding: {
      ...pickEmbeddingModel(registration, theme.embeddingModel),
      inherited: pickEmbeddingModel(registration, null),
      selectableInTheme: isEmbeddingModelSelectableInTheme(registration),
      searchableModels: listSearchableEmbeddingModels(
        registration,
        embeddingFields
      ),
      needsRebuild: await needsEmbeddingRebuild(registration, embeddingFields),
    },
  };
}

/** システム設定の画面に出す、テーマごとのモデルの状況 */
export interface ThemeModelsOverview {
  /** 個別にモデルを選んでいるテーマ（システム設定を変えても、選んだ処理のモデルは変わらない） */
  customizedThemes: {
    id: string;
    title: string;
    stages: { id: string; name: string; model: string }[];
    embeddingModel: string | null;
  }[];
  /** 埋め込みを作ってあるテーマの数 */
  embeddedThemeCount: number;
  /** 埋め込みの作り直しが必要なテーマと、作り直しに使うモデル（未登録なら null） */
  rebuildThemes: { id: string; title: string; model: string | null }[];
}

/** すべてのテーマについて、個別に選んだモデルと、埋め込みの作り直しが必要かを調べる */
export async function describeThemeModelsOverview(): Promise<ThemeModelsOverview> {
  const registration = await readModelRegistration();
  const themes = await Theme.find()
    .select("title pipelineConfig embeddingModel availableEmbeddingCollections")
    .sort({ createdAt: -1 });

  const overview: ThemeModelsOverview = {
    customizedThemes: [],
    embeddedThemeCount: 0,
    rebuildThemes: [],
  };
  for (const theme of themes) {
    const id = String(theme._id);
    const { title } = theme;
    const stages = PIPELINE_STAGES.flatMap((stage) => {
      const model = theme.pipelineConfig?.get(stage.id)?.model;
      return model ? [{ id: stage.id, name: stage.name, model }] : [];
    });
    const embeddingModel = theme.embeddingModel || null;
    if (stages.length > 0 || embeddingModel) {
      overview.customizedThemes.push({ id, title, stages, embeddingModel });
    }

    const collections = theme.availableEmbeddingCollections ?? [];
    if (collections.length === 0) continue;
    overview.embeddedThemeCount += 1;
    if (
      await needsEmbeddingRebuild(registration, {
        id,
        embeddingModel,
        collections,
      })
    ) {
      const { model } = pickEmbeddingModel(registration, embeddingModel);
      overview.rebuildThemes.push({ id, title, model });
    }
  }
  return overview;
}
