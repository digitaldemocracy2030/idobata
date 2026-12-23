/**
 * 候補モデルの比較の設定
 *
 * 目的: 検証するステージと、ステージごとの候補モデルを定める（issue #268）。
 * 注意: 現在の既定モデルは constants/pipelineStages.ts から導き、ここには書かない
 *       （既定モデルを変えたときに、ここを直し忘れないため）。
 *       参考資料のソースガイド生成（source_guide）は、データセットに参考資料がないため対象にしない。
 */
import { getPipelineStageById } from "../../constants/pipelineStages.js";

/** 検証するステージの ID */
export const EVAL_STAGE_IDS = [
  "chat",
  "extraction_chat",
  "extraction_import",
  "question_generation",
  "linking",
  "report",
  "debate_analysis",
  "visual_report",
] as const;

export type EvalStageId = (typeof EVAL_STAGE_IDS)[number];

/** 件数が多い軽量ステージの候補（既定モデルのほか） */
const LIGHT_ALTERNATIVES = [
  "google/gemini-3.1-flash-lite",
  "anthropic/claude-haiku-5.5",
  "openai/gpt-6-luna",
];

/** 長い出力を生成するステージの候補（既定モデルのほか） */
const HEAVY_ALTERNATIVES = [
  "google/gemini-3.8-flash",
  "openai/gpt-6.1-terra",
  "google/gemini-4-hydrogen",
  "anthropic/claude-sonnet-5.5",
  "openai/gpt-6.2-sol",
];

const ALTERNATIVES_BY_STAGE: Record<EvalStageId, string[]> = {
  chat: LIGHT_ALTERNATIVES,
  extraction_chat: LIGHT_ALTERNATIVES,
  extraction_import: LIGHT_ALTERNATIVES,
  linking: LIGHT_ALTERNATIVES,
  question_generation: HEAVY_ALTERNATIVES,
  report: HEAVY_ALTERNATIVES,
  debate_analysis: HEAVY_ALTERNATIVES,
  visual_report: HEAVY_ALTERNATIVES,
};

/**
 * ステージの候補モデルを返す
 *
 * @returns 先頭が現在の既定モデル、続いて候補モデル（既定モデルと同じものは除く）
 * @throws ステージが pipelineStages.ts にない場合
 */
export function getCandidateModels(stageId: EvalStageId): string[] {
  const stage = getPipelineStageById(stageId);
  if (!stage) {
    throw new Error(`pipelineStages.ts にステージがありません: ${stageId}`);
  }
  return [
    stage.defaultModel,
    ...ALTERNATIVES_BY_STAGE[stageId].filter(
      (model) => model !== stage.defaultModel
    ),
  ];
}

/** 文字列が検証するステージの ID かを確かめる */
export function isEvalStageId(value: string): value is EvalStageId {
  return (EVAL_STAGE_IDS as readonly string[]).includes(value);
}
