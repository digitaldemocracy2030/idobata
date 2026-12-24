/**
 * AIパイプラインで選べるモデルの選択肢
 *
 * OpenRouter 経由で利用できるモデルを、プロバイダーごとに <optgroup> にまとめて表示する。
 * ステージ別の設定欄と緊急修正のモーダルの両方で、同じ選択肢を使う。
 *
 * 注意: 選択中のモデルが一覧にない場合（非推奨になったモデル等）は、設定を失わないよう
 *       そのモデルを「(カスタム)」として先頭に加える。
 *       単価は、ソースガイドの作成の費用の目安（issue #273）にも使う（findModelPricing）。
 */
import React from "react";
import type { FC } from "react";

/** 選択肢に出すモデルと、その単価 */
interface AvailableModel {
  /** OpenRouter のモデルID */
  value: string;
  /** 表示名 */
  name: string;
  /** 100万トークンあたりの入力の単価（米ドル） */
  inputUsdPerMillionTokens: number;
  /** 100万トークンあたりの出力の単価（米ドル） */
  outputUsdPerMillionTokens: number;
  /** コンテキストウィンドウの大きさの表記（例: 1M） */
  context: string;
}

/** モデルの100万トークンあたりの単価 */
export interface ModelPricing {
  name: string;
  inputUsdPerMillionTokens: number;
  outputUsdPerMillionTokens: number;
}

/**
 * OpenRouter 経由で利用可能なモデル一覧
 * 価格表記: $入力/$出力 per million tokens / ctx: コンテキストウィンドウサイズ
 * 価格は OpenRouter のモデル一覧（2026-12-10 時点）による。
 * 注意: パイプラインの既定モデル（idea-discussion/backend/constants/pipelineStages.ts の
 *       defaultModel）は、既定値が「(カスタム)」と表示されないよう、プレビュー版でも一覧に残す。
 */
const AVAILABLE_MODELS: {
  group: string;
  models: AvailableModel[];
}[] = [
  {
    group: "Google Gemini",
    models: [
      {
        value: "google/gemini-3.1-flash-lite",
        name: "Gemini 3.1 Flash Lite",
        inputUsdPerMillionTokens: 0.25,
        outputUsdPerMillionTokens: 1.5,
        context: "1M",
      },
      {
        value: "google/gemini-3.1-flash-lite-preview",
        name: "Gemini 3.1 Flash Lite プレビュー版",
        inputUsdPerMillionTokens: 0.25,
        outputUsdPerMillionTokens: 1.5,
        context: "1M",
      },
      {
        value: "google/gemini-3.8-flash",
        name: "Gemini 3.8 Flash",
        inputUsdPerMillionTokens: 0.825,
        outputUsdPerMillionTokens: 4.125,
        context: "1M",
      },
      {
        value: "google/gemini-4-hydrogen",
        name: "Gemini 4 Hydrogen",
        inputUsdPerMillionTokens: 1.5,
        outputUsdPerMillionTokens: 7.5,
        context: "1M",
      },
      {
        value: "google/gemini-3.1-pro-preview",
        name: "Gemini 3.1 Pro プレビュー版",
        inputUsdPerMillionTokens: 2,
        outputUsdPerMillionTokens: 12,
        context: "1M",
      },
    ],
  },
  {
    group: "Anthropic Claude",
    models: [
      {
        value: "anthropic/claude-haiku-5.5",
        name: "Claude Haiku 5.5",
        inputUsdPerMillionTokens: 0.1,
        outputUsdPerMillionTokens: 0.5,
        context: "1M",
      },
      {
        value: "anthropic/claude-sonnet-5.5",
        name: "Claude Sonnet 5.5",
        inputUsdPerMillionTokens: 2,
        outputUsdPerMillionTokens: 10,
        context: "1M",
      },
      {
        value: "anthropic/claude-sonnet-4.6",
        name: "Claude Sonnet 4.6",
        inputUsdPerMillionTokens: 3,
        outputUsdPerMillionTokens: 15,
        context: "1M",
      },
      {
        value: "anthropic/claude-opus-5.5",
        name: "Claude Opus 5.5",
        inputUsdPerMillionTokens: 4,
        outputUsdPerMillionTokens: 20,
        context: "1M",
      },
    ],
  },
  {
    group: "OpenAI",
    models: [
      {
        value: "openai/gpt-6-luna",
        name: "GPT-6 Luna",
        inputUsdPerMillionTokens: 0.1,
        outputUsdPerMillionTokens: 0.5,
        context: "1M",
      },
      {
        value: "openai/gpt-6.1-terra",
        name: "GPT-6.1 Terra",
        inputUsdPerMillionTokens: 1,
        outputUsdPerMillionTokens: 5,
        context: "1M",
      },
      {
        value: "openai/gpt-6.2-sol",
        name: "GPT-6.2 Sol",
        inputUsdPerMillionTokens: 2,
        outputUsdPerMillionTokens: 10,
        context: "1M",
      },
    ],
  },
];

/** 指定したモデルIDの一覧の項目を探す（一覧になければ undefined） */
const findModel = (modelId: string): AvailableModel | undefined =>
  AVAILABLE_MODELS.flatMap((group) => group.models).find(
    (m) => m.value === modelId
  );

/** 指定したモデルIDが AVAILABLE_MODELS に含まれているか判定する */
const isKnownModel = (modelId: string): boolean =>
  findModel(modelId) !== undefined;

/**
 * モデルの100万トークンあたりの単価を返す
 *
 * @returns 一覧にないモデルは単価が分からないため null
 */
export const findModelPricing = (modelId: string): ModelPricing | null => {
  const model = findModel(modelId);
  if (model === undefined) {
    return null;
  }
  return {
    name: model.name,
    inputUsdPerMillionTokens: model.inputUsdPerMillionTokens,
    outputUsdPerMillionTokens: model.outputUsdPerMillionTokens,
  };
};

/**
 * 単価を表示用の文字列にする（例: 2 → "$2"、1.5 → "$1.50"、0.825 → "$0.825"）
 */
const formatUsd = (value: number): string => {
  if (Number.isInteger(value)) {
    return `$${value}`;
  }
  const twoDecimals = value.toFixed(2);
  return Number(twoDecimals) === value ? `$${twoDecimals}` : `$${value}`;
};

/** 選択肢の表示（例: Gemini 3.1 Flash Lite ($0.25/$1.50/M, 1Mctx)） */
const toOptionLabel = (model: AvailableModel): string =>
  `${model.name} (${formatUsd(model.inputUsdPerMillionTokens)}/${formatUsd(model.outputUsdPerMillionTokens)}/M, ${model.context}ctx)`;

/** テーマで選ばず、システム設定に従うことを表す選択肢の値 */
const FOLLOW_SYSTEM_CONFIG = "";

interface ModelOptionsProps {
  /** 選択中のモデルID。一覧にない場合は「(カスタム)」として先頭に加える */
  currentModel: string;
}

/** <select> の中に置くモデルの選択肢 */
const ModelOptions: FC<ModelOptionsProps> = ({ currentModel }) => (
  <>
    <option value={FOLLOW_SYSTEM_CONFIG}>システム設定に従う</option>
    {currentModel && !isKnownModel(currentModel) && (
      <option value={currentModel}>{currentModel} (カスタム)</option>
    )}
    {AVAILABLE_MODELS.map((group) => (
      <optgroup key={group.group} label={group.group}>
        {group.models.map((m) => (
          <option key={m.value} value={m.value}>
            {toOptionLabel(m)}
          </option>
        ))}
      </optgroup>
    ))}
  </>
);

export default ModelOptions;
