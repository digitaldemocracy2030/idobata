/**
 * テーマで使われるモデルの一覧（Issue #568）
 *
 * 目的: 管理画面と透明性ページに、処理ごとに実際に使われるモデルと、それがどこで決まったかを出す。
 * 注意: 決め方は、LLM・埋め込みの呼び出しと同じ関数（llmConnectionService の pickTierModel・pickEmbeddingModel）を使う。
 *       ここに別の決め方を書くと、表示と実際のモデルが食い違う。
 */
import {
  type IPipelineStage,
  PIPELINE_STAGES,
} from "../constants/pipelineStages.js";
import type { ITheme } from "../types/index.js";
import {
  type ModelRegistration,
  type ResolvedModel,
  isEmbeddingModelSelectableInTheme,
  pickEmbeddingModel,
  pickTierModel,
  readModelRegistration,
} from "./llmConnectionService.js";

/** 使われるモデルと、テーマで選ばなかったときに使われるモデル */
type ThemeResolvedModel = ResolvedModel & { inherited: ResolvedModel };

/** テーマで使われるモデルの一覧 */
export interface ThemeModelSettings {
  stages: (ThemeResolvedModel & { id: string })[];
  /** selectableInTheme は、テーマで選んだモデルが効く接続先か */
  embedding: ThemeResolvedModel & { selectableInTheme: boolean };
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

/** テーマで使われるモデルの一覧を作る */
export async function describeThemeModels(
  theme: Pick<ITheme, "pipelineConfig" | "embeddingModel">
): Promise<ThemeModelSettings> {
  const registration = await readModelRegistration();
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
    },
  };
}
