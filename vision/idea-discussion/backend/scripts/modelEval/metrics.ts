/**
 * 候補モデルの出力の自動採点
 *
 * 目的: 候補モデルの比較（issue #268）で、機械的に数えられる観点を採点する。
 *       - リンキング判定: 正解の紐付けとの一致（適合率・再現率・F1）
 *       - 重要論点生成: 件数・文字数・タグの長さの決まりを守っているか
 *       - チャット対話: 応答の文の数（プロンプトの「最大でも4文以内」を守っているか）
 * 注意: 内容の良し悪し（論点の網羅性、レポートの事実の正しさなど）はここでは採点しない。
 *       それらは出力を並べたレポートを人が読んで判断する。
 */
import { MIN_QUESTION_LINK_RELEVANCE_SCORE } from "../../constants/questionLinkRelevance.js";
import type { EvalDataset } from "./dataset/types.js";
import type { LlmCallRecord } from "./llmCallRecorder.js";

/** ワーカーが保存した紐付けを、データセットの ID で表したもの */
interface PredictedLink {
  questionId: string;
  statementId: string;
  linkType: string;
  relevanceScore: number | null;
}

/** 紐付けの一致の集計 */
interface LinkingScore {
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  /** 紐付けが1件もなければ null */
  precision: number | null;
  recall: number;
  /** 適合率が null か、適合率と再現率がともに 0 なら null */
  f1: number | null;
  /** 組み合わせは正解と合うが、紐付けの種類が違う件数 */
  linkTypeMismatches: number;
  /** 正解にない紐付け（「論点 × 課題・解決策」の形） */
  falsePositivePairs: string[];
  /** 正解なのに紐付かなかったもの（「論点 × 課題・解決策」の形） */
  falseNegativePairs: string[];
}

/**
 * リンキング判定の出力を、正解の紐付けと比べる
 *
 * @param dataset - 正解の紐付けを含むデータセット
 * @param predicted - ワーカーが保存した紐付け
 * @returns saved: 保存されたすべての紐付けの一致 / used: 関連度が閾値以上で、レポート系ステージが実際に使う紐付けの一致
 */
export function scoreLinking(
  dataset: EvalDataset,
  predicted: PredictedLink[]
): { saved: LinkingScore; used: LinkingScore } {
  const usedLinks = predicted.filter(
    (link) =>
      link.relevanceScore !== null &&
      link.relevanceScore >= MIN_QUESTION_LINK_RELEVANCE_SCORE
  );
  return {
    saved: compareWithGold(dataset, predicted),
    used: compareWithGold(dataset, usedLinks),
  };
}

/** 紐付けの組み合わせを表す文字列を作る */
function pairKey(questionId: string, statementId: string): string {
  return `${questionId} × ${statementId}`;
}

/** 予測した紐付けと正解の紐付けを突き合わせて集計する */
function compareWithGold(
  dataset: EvalDataset,
  predicted: PredictedLink[]
): LinkingScore {
  const goldLinkTypes = new Map(
    dataset.goldLinks.map((link) => [
      pairKey(link.questionId, link.statementId),
      link.linkType,
    ])
  );
  const predictedKeys = new Set<string>();
  const falsePositivePairs: string[] = [];
  let truePositives = 0;
  let linkTypeMismatches = 0;

  for (const link of predicted) {
    const key = pairKey(link.questionId, link.statementId);
    predictedKeys.add(key);
    const goldLinkType = goldLinkTypes.get(key);
    if (goldLinkType === undefined) {
      falsePositivePairs.push(key);
      continue;
    }
    truePositives++;
    if (goldLinkType !== link.linkType) {
      linkTypeMismatches++;
    }
  }

  const falseNegativePairs = [...goldLinkTypes.keys()].filter(
    (key) => !predictedKeys.has(key)
  );
  const precision =
    predicted.length === 0 ? null : truePositives / predicted.length;
  const recall =
    goldLinkTypes.size === 0 ? 0 : truePositives / goldLinkTypes.size;
  const f1 =
    precision === null || precision + recall === 0
      ? null
      : (2 * precision * recall) / (precision + recall);

  return {
    truePositives,
    falsePositives: falsePositivePairs.length,
    falseNegatives: falseNegativePairs.length,
    precision,
    recall,
    f1,
    linkTypeMismatches,
    falsePositivePairs,
    falseNegativePairs,
  };
}

/** 重要論点生成のプロンプト（constants/pipelineStages.ts）が求める件数の範囲 */
const QUESTION_COUNT_RANGE = { min: 1, max: 6 } as const;
/** 論点の文字数の範囲（プロンプトの「50-100文字」） */
const QUESTION_LENGTH_RANGE = { min: 50, max: 100 } as const;
/** タグの文字数の範囲（プロンプトの「2-7文字」） */
const TAG_LENGTH_RANGE = { min: 2, max: 7 } as const;

/** 重要論点生成の出力の1件（questionGenerator が LLM から受け取る形） */
interface GeneratedQuestion {
  question: string;
  tagLine: string;
  tags: string[];
}

/**
 * 重要論点生成の出力が、プロンプトの形式の決まりを守っているかを確かめる
 *
 * @returns 件数と、決まりから外れた点の説明
 */
export function checkGeneratedQuestions(questions: GeneratedQuestion[]): {
  count: number;
  issues: string[];
} {
  const issues: string[] = [];
  if (
    questions.length < QUESTION_COUNT_RANGE.min ||
    questions.length > QUESTION_COUNT_RANGE.max
  ) {
    issues.push(
      `論点の件数が ${QUESTION_COUNT_RANGE.min}〜${QUESTION_COUNT_RANGE.max} 件の範囲外です（${questions.length}件）`
    );
  }

  questions.forEach((question, index) => {
    const position = `${index + 1}件目`;
    // 文字数はサロゲートペアを1文字として数える
    const length = [...question.question].length;
    if (
      length < QUESTION_LENGTH_RANGE.min ||
      length > QUESTION_LENGTH_RANGE.max
    ) {
      issues.push(
        `${position}: 論点の文字数が ${QUESTION_LENGTH_RANGE.min}〜${QUESTION_LENGTH_RANGE.max} 文字の範囲外です（${length}文字）`
      );
    }
    for (const tag of question.tags) {
      const tagLength = [...tag].length;
      if (
        tagLength < TAG_LENGTH_RANGE.min ||
        tagLength > TAG_LENGTH_RANGE.max
      ) {
        issues.push(
          `${position}: タグの文字数が ${TAG_LENGTH_RANGE.min}〜${TAG_LENGTH_RANGE.max} 文字の範囲外です（${tag}）`
        );
      }
    }
  });

  return { count: questions.length, issues };
}

/**
 * 文章の文の数を数える
 *
 * 句点・感嘆符・疑問符（全角・半角）で区切る。最後の文が句点で終わらなくても1文と数える。
 */
export function countSentences(text: string): number {
  // 「？！」のように続いた記号は1つの区切りにするため、記号の並びの直後でだけ区切る
  return text
    .split(/(?<=[。！？!?])(?![。！？!?])/)
    .filter((part) => part.trim() !== "").length;
}

/**
 * 1回の検証の LLM 呼び出しを集計する
 *
 * @param targetModel - 検証している候補モデル
 * @param records - その検証の間に記録した呼び出し
 * @returns calls / errors / トークン数 / 費用は止めた呼び出し（blocked）を除いて数える。
 *          unexpectedModelCalls は、止めた呼び出し以外で対象と違うモデルに送られた件数。
 *          callsWithoutCost は、成功したのに応答に費用が含まれなかった件数（費用の合計に入らない）。
 */
export function summarizeCalls(targetModel: string, records: LlmCallRecord[]) {
  const sent = records.filter((record) => record.status !== "blocked");
  const succeeded = sent.filter((record) => record.status === "ok");
  const sum = (values: (number | null)[]) =>
    values.reduce<number>((total, value) => total + (value ?? 0), 0);
  return {
    calls: sent.length,
    errors: sent.filter((record) => record.status === "error").length,
    blocked: records.length - sent.length,
    unexpectedModelCalls: sent.filter((record) => record.model !== targetModel)
      .length,
    promptTokens: sum(sent.map((record) => record.promptTokens)),
    completionTokens: sum(sent.map((record) => record.completionTokens)),
    costUsd: sum(sent.map((record) => record.costUsd)),
    callsWithoutCost: succeeded.filter((record) => record.costUsd === null)
      .length,
  };
}
