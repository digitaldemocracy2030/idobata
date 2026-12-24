/**
 * テーマの AIパイプライン設定（ステージごとのモデルとプロンプト）の編集状態を管理するフック
 *
 * ステージの既定値を API から読み込み、保存済みの設定に既定値を補って編集欄に出す。
 * モデルは、テーマで選んでいなければ空文字（システム設定に従う）にする（Issue #568）。
 * 保存するときは toPayload() で、選んでいないモデルと、既定値と同じプロンプトを除いた設定を作る
 * （既定値が将来変わったとき、変えていないステージが新しい既定値に追従するため）。
 *
 * 注意: 既定値の読み込みに失敗したときは loadError にメッセージを入れる。
 *       既定値がないとステージ別の設定欄を出せないため、利用側で必ず表示すること。
 */
import { useEffect, useState } from "react";
import { apiClient } from "../../services/api/apiClient";
import type {
  PipelineStageConfig,
  PipelineStageDefault,
} from "../../services/api/types";
import { stripDefaultsFromPipelineConfig } from "../../utils/pipelineConfig";

/** ステージIDごとのモデルとプロンプト */
type PipelineConfig = Record<string, PipelineStageConfig>;

/**
 * 設定に既定値を補う。設定のあるステージはその値を優先し、ないステージには既定値を入れる。
 * 既定値をまだ読み込めていない（stages が空の）ときは、設定をそのまま返す。
 */
const fillDefaults = (
  config: PipelineConfig,
  stages: PipelineStageDefault[]
): PipelineConfig => {
  if (stages.length === 0) return config;
  const filled: PipelineConfig = {};
  for (const stage of stages) {
    filled[stage.id] = {
      model: config[stage.id]?.model ?? "",
      prompt: config[stage.id]?.prompt ?? stage.defaultPrompt,
    };
  }
  return filled;
};

export interface PipelineConfigState {
  /** ステージの既定値（表示順）。読み込み前と読み込み失敗時は空 */
  stages: PipelineStageDefault[];
  /** 既定値の読み込みに失敗したときのメッセージ */
  loadError: string | null;
  /**
   * 既定値の読み込みに成功したか。成功するまでは保存しないこと
   * （ステージが0件でも、読み込みに成功していれば true になる）
   */
  isReady: boolean;
  /** 編集中の設定（既定値を補ったもの） */
  config: PipelineConfig;
  /** ステージのモデルまたはプロンプトを書き換える */
  updateStage: (
    stageId: string,
    field: keyof PipelineStageConfig,
    value: string
  ) => void;
  /** ステージの設定を既定値に戻す */
  resetStage: (stageId: string) => void;
  /** 保存済みの設定で置き換える（緊急修正の結果を反映するときに使う） */
  replaceWithSaved: (saved: PipelineConfig) => void;
  /** 保存用に、既定値と同じ項目を除いた設定を返す */
  toPayload: () => PipelineConfig;
}

/**
 * @param savedConfig - テーマに保存済みの設定（未設定なら undefined）
 */
export const usePipelineConfig = (
  savedConfig: PipelineConfig | undefined
): PipelineConfigState => {
  const [stages, setStages] = useState<PipelineStageDefault[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [config, setConfig] = useState<PipelineConfig>(savedConfig ?? {});

  useEffect(() => {
    // 画面を離れた後に応答が届いても、状態を書き換えない
    let isCancelled = false;
    const loadStages = async () => {
      const result = await apiClient.getPipelineDefaults();
      if (isCancelled) return;
      if (result.isErr()) {
        console.error(
          "パイプラインデフォルト設定の取得に失敗しました:",
          result.error
        );
        setLoadError(
          "パイプライン設定の読み込みに失敗しました。ページを再読み込みしてください。"
        );
        return;
      }
      setStages(result.value.stages);
      setConfig((prev) => fillDefaults(prev, result.value.stages));
      setIsReady(true);
    };
    loadStages();
    return () => {
      isCancelled = true;
    };
  }, []);

  const updateStage: PipelineConfigState["updateStage"] = (
    stageId,
    field,
    value
  ) => {
    setConfig((prev) => ({
      ...prev,
      [stageId]: { ...prev[stageId], [field]: value },
    }));
  };

  const resetStage = (stageId: string) => {
    const stage = stages.find((s) => s.id === stageId);
    if (!stage) return;
    setConfig((prev) => ({
      ...prev,
      [stageId]: { model: "", prompt: stage.defaultPrompt },
    }));
  };

  const replaceWithSaved = (saved: PipelineConfig) => {
    setConfig(fillDefaults(saved, stages));
  };

  const toPayload = () => stripDefaultsFromPipelineConfig(config, stages);

  return {
    stages,
    loadError,
    isReady,
    config,
    updateStage,
    resetStage,
    replaceWithSaved,
    toPayload,
  };
};
