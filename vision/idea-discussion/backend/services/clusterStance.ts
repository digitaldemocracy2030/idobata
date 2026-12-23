import type { LLMJsonSchema } from "./llmService.js";
/**
 * クラスタごとの立場の判定（issue #277）
 *
 * 目的: クラスタリング方式で重要論点を作るとき、クラスタの中で意見の立場が分かれているかを、
 *       LLM の判断に任せず、分類した件数から決まった規則で決める。
 *       LLM（ステージ cluster_stance）の役割は、争点になる具体的な案を見つけ、意見1件ごとの立場を
 *       分類することだけにする。結果は、論点の形（争点提示型・方向型）を決めるのに使う。
 *       - CLUSTER_STANCE_SCHEMA: LLM に指定する出力の形
 *       - parseStanceClassification: LLM の応答を検証し、意見の順に並べた立場にする
 *       - decideQuestionForm: 立場の件数から論点の形を決める
 * 注意: 「〜は望ましいだろうか？」型の論点は作らない。重要論点は参加者に考えを広げてもらう入口であり、
 *       賛否を集める道具ではないため。立場が分かれているときは、両方の声を示し、
 *       どうしていくか・何を得て何を手放すかを問う争点提示型にする（Kettering 財団の Naming and Framing に倣う）。
 *       DB や外部サービスに依存しない処理だけを置く。
 */

/** 争点提示型にするために、推進・慎重のそれぞれに求める意見の件数の下限（仮の値。issue #277） */
export const MIN_STANCE_OPINIONS = 2;

/** 争点提示型にするために、少ない側に求める割合の下限（推進＋慎重に占める割合。仮の値。issue #277） */
export const MIN_MINORITY_SHARE = 0.25;

/** 意見の立場の一覧（推進・慎重・どちらでもない） */
export const STANCE_LABELS = ["support", "concern", "neutral"] as const;

/** 意見の立場。争点になる案に対する向き */
export type StanceLabel = (typeof STANCE_LABELS)[number];

/**
 * 論点の形
 *
 * - contested: 争点提示型。立場が分かれているので、両方の声を示して、どうしていくかを問う
 * - directional: 方向型。目指す方向を「どうすれば〜できるか」の形で問う
 */
export type QuestionForm = "contested" | "directional";

/**
 * 論点を作る依頼文で指定する、形の名前
 *
 * 注意: ステージ question_generation_cluster の既定プロンプトは、この名前で書き方を説明している。
 *       名前を変えるときはプロンプトも変える（tests/clusterStancePrompt.test.ts で検証する）。
 */
export const QUESTION_FORM_NAMES: Record<QuestionForm, string> = {
  contested: "争点提示型",
  directional: "方向型",
};

/** 立場を判定する意見（クラスタの課題と、クラスタに割り当てた解決策） */
export interface StanceItem {
  id: string;
  type: "problem" | "solution";
  /** LLM に渡す文（最初の1文） */
  text: string;
}

/** LLM が判定した、クラスタの争点と意見ごとの立場 */
export interface StanceClassification {
  /** 争点になる具体的な案。無ければ null */
  proposal: string | null;
  /** 意見ごとの立場（StanceItem と同じ順） */
  stances: StanceLabel[];
}

/**
 * 論点の形の判定の結果
 *
 * 争点提示型のときだけ、争点になる案（proposal）を持つ。案が無いのに争点提示型になることは無い。
 */
export type QuestionFormDecision =
  | {
      form: "contested";
      /** 争点になる具体的な案 */
      proposal: string;
      /** 推進の意見の ID（意見の順） */
      supportIds: string[];
      /** 慎重の意見の ID（意見の順） */
      concernIds: string[];
    }
  | {
      form: "directional";
      supportIds: string[];
      concernIds: string[];
    };

/**
 * LLM に指定する、立場の判定の出力の形
 *
 * 注意: どのプロバイダーでも受け付けられるよう、null を許す型は使わず、案が無いときは空の文字列にさせる。
 *       すべての意見にちょうど1つの立場があるかは、parseStanceClassification で検証する。
 */
export const CLUSTER_STANCE_SCHEMA: LLMJsonSchema = {
  name: "cluster_stance",
  schema: {
    type: "object",
    properties: {
      proposal: { type: "string" },
      labels: {
        type: "array",
        items: {
          type: "object",
          properties: {
            index: { type: "integer" },
            stance: { type: "string", enum: [...STANCE_LABELS] },
          },
          required: ["index", "stance"],
          additionalProperties: false,
        },
      },
    },
    required: ["proposal", "labels"],
    additionalProperties: false,
  },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStanceLabel = (value: unknown): value is StanceLabel =>
  STANCE_LABELS.some((label) => label === value);

/**
 * LLM の応答を検証し、意見の順に並べた立場にする
 *
 * @param response - callLLM が返した、JSON をパースした値
 * @param itemCount - LLM に渡した意見の件数（番号は 1 から itemCount まで）
 * @throws 形が不正な場合、立場の無い意見・立場が2つある意見・範囲外の番号がある場合
 * 注意: 一部の意見の立場が欠けると件数による判定が偏るため、1つでも合わなければ全体を不正として扱う。
 */
export const parseStanceClassification = (
  response: unknown,
  itemCount: number
): StanceClassification => {
  if (
    !isRecord(response) ||
    typeof response.proposal !== "string" ||
    !Array.isArray(response.labels)
  ) {
    throw new Error(
      `立場の判定の応答の形が不正です: ${JSON.stringify(response)}`
    );
  }
  const stanceByIndex = new Map<number, StanceLabel>();
  for (const label of response.labels) {
    if (
      !isRecord(label) ||
      typeof label.index !== "number" ||
      !isStanceLabel(label.stance)
    ) {
      throw new Error(`立場の形が不正です: ${JSON.stringify(label)}`);
    }
    if (
      !Number.isInteger(label.index) ||
      label.index < 1 ||
      label.index > itemCount
    ) {
      throw new Error(`範囲外の番号の立場があります: ${label.index}`);
    }
    if (stanceByIndex.has(label.index)) {
      throw new Error(`同じ意見に立場が2つあります: ${label.index}`);
    }
    stanceByIndex.set(label.index, label.stance);
  }

  const stances: StanceLabel[] = [];
  const missing: number[] = [];
  for (let index = 1; index <= itemCount; index++) {
    const stance = stanceByIndex.get(index);
    if (stance === undefined) {
      missing.push(index);
    } else {
      stances.push(stance);
    }
  }
  if (missing.length > 0) {
    throw new Error(`立場が無い意見があります: ${missing.join(", ")}`);
  }

  const proposal = response.proposal.trim();
  return { proposal: proposal === "" ? null : proposal, stances };
};

/**
 * 立場の件数から、論点の形を決める
 *
 * 争点提示型にするのは、次のすべてを満たすときだけ。それ以外は方向型にする。
 * - 争点になる案がある
 * - 推進・慎重のどちらも MIN_STANCE_OPINIONS 件以上
 * - 少ない側が、推進＋慎重の MIN_MINORITY_SHARE 以上（どちらでもない意見は割合に数えない）
 *
 * @param params.items - 立場を判定した意見
 * @param params.classification - LLM が判定した争点と立場（items と同じ順）
 * @throws 意見の件数と立場の件数が合わない場合
 */
export const decideQuestionForm = (params: {
  items: StanceItem[];
  classification: StanceClassification;
}): QuestionFormDecision => {
  const { items, classification } = params;
  if (items.length !== classification.stances.length) {
    throw new Error(
      `意見の件数（${items.length}）と立場の件数（${classification.stances.length}）が合いません`
    );
  }
  const idsOf = (stance: StanceLabel) =>
    items
      .filter((_, i) => classification.stances[i] === stance)
      .map((item) => item.id);
  const supportIds = idsOf("support");
  const concernIds = idsOf("concern");

  const minority = Math.min(supportIds.length, concernIds.length);
  const divided = supportIds.length + concernIds.length;
  const { proposal } = classification;
  if (
    proposal !== null &&
    minority >= MIN_STANCE_OPINIONS &&
    minority >= divided * MIN_MINORITY_SHARE
  ) {
    return { form: "contested", proposal, supportIds, concernIds };
  }
  return { form: "directional", supportIds, concernIds };
};
