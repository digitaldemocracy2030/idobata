/**
 * リンキングワーカー
 *
 * 目的: 課題・解決策と重要論点（SharpQuestion）の関連性を LLM で判定し、QuestionLink を生成する。
 * 仕様: LLM が関連あり（is_relevant: true）とした紐付けは、関連度（relevanceScore）に関係なく保存する。
 *       「関連あり」として使う関連度の基準は、読む側が constants/questionLinkRelevance.ts の基準でかける（issue #263）。
 *       判定の形（真偽値・関係の種類・関連度）は JSON Schema で LLM に指定し、受け取った応答も検証する（関連度が 0〜1 かは応答の検証で確かめる）。
 *       形が不正な応答は保存せず、理由をログに残す（スキーマの守られ方がプロバイダーによって異なるため）。
 *       紐付けは、意見のいまの文での判定に合わせる。判定の途中で文が直されたら、その判定は使わない
 *       （文を直すと、新しい文での紐付けが別に始まる）。文を直したことのある意見は、
 *       関連なしと判定したら、前の文で作った紐付けを消す。
 * 注意: linkQuestionToAllItems は DB アクセスをループ外に集約し、N+1 問題を回避している。
 *       linkSpecificQuestionToItem は外部から呼び出されるため既存シグネチャを維持し、
 *       内部で DB 取得後に _executeLinking を呼ぶ。
 */

import type { Types } from "mongoose";
import pLimit from "p-limit";
import {
  type OpinionVisibility,
  isOpinionShownToParticipants,
  shownOpinionCondition,
} from "../constants/opinionVisibility.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import { type LLMJsonSchema, callLLM } from "../services/llmService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import { emitExtractionUpdate } from "../services/socketService.js";

const DEFAULT_CONCURRENCY_LIMIT = 10;

/** 紐付けの関係の種類（QuestionLink.linkType の値） */
const LINK_TYPES = ["prompts_question", "answers_question"] as const;
type LinkType = (typeof LINK_TYPES)[number];

/**
 * 意見の種類ごとの、紐付けの関係の種類
 *
 * 関係の種類は課題か解決策かで決まるため、LLM の返す link_type ではなくこの対応で決める。
 * 実際の LLM は、課題にも answers_question を返すことがあった（issue #263 の検証）。
 */
const LINK_TYPE_BY_ITEM_TYPE = {
  problem: "prompts_question",
  solution: "answers_question",
} as const satisfies Record<"problem" | "solution", LinkType>;

/**
 * LLM に指定する、リンキング判定の出力の形
 *
 * 注意: Gemini・OpenAI・Anthropic のどのプロバイダーでも受け付けられる書き方に限る（issue #269）。
 *       - null を許す enum は、type の配列（["string", "null"]）ではなく anyOf で書く。
 *         Anthropic は type の配列と enum の組み合わせを 400 エラーで拒否する。
 *       - 関連度の範囲（0〜1）は minimum / maximum で書かない。Anthropic は数値の制約を受け付けないため、
 *         範囲はプロンプトで指示し、parseLinkingJudgement で検証する。
 */
const LINKING_JUDGEMENT_SCHEMA: LLMJsonSchema = {
  name: "linking_judgement",
  schema: {
    type: "object",
    properties: {
      is_relevant: { type: "boolean" },
      link_type: {
        anyOf: [{ type: "string", enum: [...LINK_TYPES] }, { type: "null" }],
      },
      rationale: { type: "string" },
      relevanceScore: { type: "number" },
    },
    required: ["is_relevant", "link_type", "rationale", "relevanceScore"],
    additionalProperties: false,
  },
};

/** 検証済みのリンキング判定（関連ありの場合だけ、保存に使う項目を持つ） */
type LinkingJudgement =
  | { isRelevant: false }
  | { isRelevant: true; relevanceScore: number; rationale: string };

/**
 * LLM の応答を、リンキング判定として検証する
 *
 * @param response - callLLM が返した、JSON をパースした値
 * @returns 検証済みの判定
 * @throws 形が不正な場合（is_relevant が真偽値でない。関連ありなのに関連度が 0〜1 の数値でない）
 * 注意: 関連なしの判定は保存しないため、関連度などの他の項目は検証しない。
 *       link_type は使わない（関係の種類は LINK_TYPE_BY_ITEM_TYPE で決める）ため、検証しない。
 */
const parseLinkingJudgement = (response: unknown): LinkingJudgement => {
  if (typeof response !== "object" || response === null) {
    throw new Error(
      `リンキング判定の応答がオブジェクトではありません: ${JSON.stringify(response)}`
    );
  }
  const { is_relevant, relevanceScore, rationale } = response as Record<
    string,
    unknown
  >;
  if (typeof is_relevant !== "boolean") {
    throw new Error(
      `is_relevant が真偽値ではありません: ${JSON.stringify(is_relevant)}`
    );
  }
  if (!is_relevant) {
    return { isRelevant: false };
  }
  if (
    typeof relevanceScore !== "number" ||
    !Number.isFinite(relevanceScore) ||
    relevanceScore < 0 ||
    relevanceScore > 1
  ) {
    throw new Error(
      `relevanceScore が 0〜1 の数値ではありません: ${JSON.stringify(relevanceScore)}`
    );
  }
  return {
    isRelevant: true,
    relevanceScore,
    rationale: typeof rationale === "string" && rationale ? rationale : "N/A",
  };
};

/** リンキング対象アイテムの最小限の型 */
interface LinkableItem {
  _id: Types.ObjectId;
  statement: string;
  themeId?: Types.ObjectId;
  /** 抽出元の種類（"chat" ならチャットのスレッドから抽出した項目） */
  sourceType?: string;
  /** 抽出元の ID（sourceType が "chat" ならスレッド ID） */
  sourceOriginId?: unknown;
  /** 文の版。1 から始まり、文を直すたびに 1 増える */
  version?: number;
  /** 公開の状態（Issue #512） */
  visibility?: OpinionVisibility;
}

/**
 * 読み込んだ項目が、いまも同じ文で、参加者に見せるもの（Issue #512）かを、DB で確かめ直す
 *
 * 目的: LLM の応答や順番を待つ間に、本人が文を直したり、管理者が非公開にしたりするため。
 */
const isItemCurrent = async (
  item: LinkableItem,
  itemType: "problem" | "solution"
): Promise<boolean> => {
  const condition = {
    _id: item._id,
    statement: item.statement,
    ...shownOpinionCondition,
  };
  const current =
    itemType === "problem"
      ? await Problem.exists(condition)
      : await Solution.exists(condition);
  return current !== null;
};

/**
 * 論点が、いま取り下げられているか（issue #272）
 *
 * 注意: 呼び出し元が持っている論点は、結び付けを始めたときに読んだもの。順番や LLM の判定を待つ間に
 *       管理者が取り下げることがあるので、DB で確かめ直す。
 */
const isQuestionWithdrawn = async (
  questionId: Types.ObjectId
): Promise<boolean> =>
  (await SharpQuestion.exists({ _id: questionId, status: "withdrawn" })) !==
  null;

/**
 * LLM 呼び出しと QuestionLink 保存のみを行う内部ヘルパー。
 * 論点と項目は、呼び出し元で取得済みのオブジェクトを受け取る。
 * 注意: 件数が多いと順番を待つ間が長いため、その間に非公開になった意見（Issue #512）や、直す前の文を
 *       AI に渡さないよう、直前に DB で確かめ直す。
 *       その間に取り下げられた論点（issue #272）には、紐付けを足しも消しもしない
 *       （取り下げ時点の記録を変えないため）。
 */
async function _executeLinking(
  question: { _id: Types.ObjectId; questionText: string },
  item: LinkableItem,
  itemType: "problem" | "solution",
  linkingModel: string,
  linkingPrompt: string
): Promise<void> {
  const promptMessages = [
    {
      role: "system" as const,
      content: linkingPrompt,
    },
    {
      role: "user" as const,
      content: `Sharp Question: "${question.questionText}"

Statement (${itemType}): "${item.statement}"

Analyze the relationship and provide the JSON output.`,
    },
  ];

  try {
    if (!(await isItemCurrent(item, itemType))) {
      return;
    }
    if (await isQuestionWithdrawn(question._id)) {
      return;
    }
    const judgement = parseLinkingJudgement(
      await callLLM(promptMessages, true, linkingModel, {
        purpose: "linking",
        jsonSchema: LINKING_JUDGEMENT_SCHEMA,
      })
    );

    // LLM の判定を待つ間に文が直されていたら、古い文での判定で、新しい文での判定を上書きしない。
    // 非公開になっていた場合は、元に戻したときに結び付け直す
    if (!(await isItemCurrent(item, itemType))) {
      return;
    }
    // LLM の判定を待つ間に論点が取り下げられていたら、取り下げ時点の紐付けのままにする
    if (await isQuestionWithdrawn(question._id)) {
      return;
    }

    if (!judgement.isRelevant) {
      // 直す前の文で作った紐付けが残っていれば消す。文を直したことのない意見では消さない。
      // 非公開から元に戻したときにも判定し直すため、LLM の答えの揺れで、もとの紐付けが失われてしまう
      if ((item.version ?? 1) > 1) {
        await QuestionLink.deleteOne({
          questionId: question._id,
          linkedItemId: item._id,
        });
      }
    } else {
      console.log(
        `[LinkingWorker] Found relevant link: Question ${question._id} <-> ${itemType} ${item._id} (Type: ${LINK_TYPE_BY_ITEM_TYPE[itemType]})`
      );
      await QuestionLink.findOneAndUpdate(
        { questionId: question._id, linkedItemId: item._id },
        {
          questionId: question._id,
          linkedItemId: item._id,
          linkedItemType: itemType,
          linkType: LINK_TYPE_BY_ITEM_TYPE[itemType],
          relevanceScore: judgement.relevanceScore,
          rationale: judgement.rationale,
        },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      );
      // LLM の判定を待つ間に論点が削除されていたら（issue #276）、保存したリンクが孤立するため消す。
      // 削除処理は、論点に削除の印（deletionStartedAt）を付けてからリンクを消し、最後に論点を消す。
      // 印の付いた論点も削除済みとみなすことで、リンクを消し終えた後・論点を消す前に保存したリンクも取りこぼさない
      const questionRemains = await SharpQuestion.exists({
        _id: question._id,
        deletionStartedAt: { $exists: false },
      });
      if (!questionRemains) {
        await QuestionLink.deleteOne({
          questionId: question._id,
          linkedItemId: item._id,
        });
      }
    }
  } catch (llmError) {
    console.error(
      "[LinkingWorker] Linking judgement failed (LLM call or response validation) for Question %s and %s %s:",
      question._id,
      itemType,
      item._id,
      llmError
    );
  }
}

/**
 * Links a specific Problem or Solution item to relevant SharpQuestions using LLM.
 * @param itemId - The ID of the Problem or Solution item.
 * @param itemType - The type of the item ('problem' or 'solution').
 */
async function linkItemToQuestions(
  itemId: string,
  itemType: "problem" | "solution"
): Promise<void> {
  console.log(`[LinkingWorker] Starting linking for ${itemType} ID: ${itemId}`);
  try {
    let item: LinkableItem | null;
    if (itemType === "problem") {
      item = await Problem.findById(itemId);
    } else if (itemType === "solution") {
      item = await Solution.findById(itemId);
    } else {
      console.error(`[LinkingWorker] Invalid itemType: ${itemType}`);
      return;
    }

    if (!item) {
      console.error(`[LinkingWorker] ${itemType} not found with ID: ${itemId}`);
      return;
    }

    // 非公開にした意見（Issue #512）は、AI に渡さず、参加者にも知らせない。元に戻したときに結び付ける
    if (!isOpinionShownToParticipants(item)) {
      console.log(
        `[LinkingWorker] ${itemType} ${itemId} is not shown to participants. Skipping linking.`
      );
      return;
    }

    if (!item.statement) {
      console.warn(
        `[LinkingWorker] Statement is empty for ${itemType} ID: ${itemId}. Skipping linking.`
      );
      return;
    }

    const itemThemeId = item.themeId;
    if (!itemThemeId) {
      console.error(
        `[LinkingWorker] ${itemType} ${itemId} does not have a themeId. Cannot proceed with linking.`
      );
      return;
    }

    // 取り下げた論点（issue #272）には、新しい意見を結び付けない（取り下げ時点の記録を変えないため）
    const questions = (
      await SharpQuestion.find({ themeId: itemThemeId })
    ).filter((question) => question.status !== "withdrawn");
    // 結び付ける論点が無くても（論点が未作成・すべて取り下げ済み）、更新した項目の通知は送る（issue #284）
    if (questions.length === 0) {
      console.log(
        `[LinkingWorker] No sharp questions found in theme ${itemThemeId} to link against.`
      );
    } else {
      console.log(
        `[LinkingWorker] Found ${questions.length} questions in theme ${itemThemeId}. Checking links for ${itemType} ID: ${itemId}`
      );

      // テーマのパイプライン設定からリンキングステージのモデルとプロンプトを解決
      const { model: linkingModel, prompt: linkingPrompt } =
        await resolveStageConfig(itemThemeId.toString(), "linking");

      for (const question of questions) {
        await _executeLinking(
          question,
          item,
          itemType,
          linkingModel,
          linkingPrompt
        );
      }

      console.log(
        `[LinkingWorker] Finished linking for ${itemType} ID: ${itemId}`
      );
    }

    // 結び付けの途中で非公開になった意見（Issue #512）の文や、直す前の文を、テーマのルームに送らない
    if (!(await isItemCurrent(item, itemType))) {
      return;
    }

    // チャットから抽出した項目は、抽出元のスレッドにも更新を通知する。
    // 本人の画面が自分の発言からの抽出だと見分けられるよう、スレッドのルームにも届ける（services/socketService.ts）
    const sourceThreadId =
      item.sourceType === "chat" && item.sourceOriginId
        ? String(item.sourceOriginId)
        : null;
    await emitExtractionUpdate(
      itemThemeId.toString(),
      sourceThreadId,
      itemType,
      item
    );
  } catch (error) {
    console.error(
      "[LinkingWorker] Error processing linking for %s ID %s:",
      itemType,
      itemId,
      error
    );
  }
}

/**
 * Links a specific SharpQuestion to a specific Problem or Solution item using LLM.
 * @param questionId - The ID of the SharpQuestion.
 * @param itemId - The ID of the Problem or Solution item.
 * @param itemType - The type of the item ('problem' or 'solution').
 */
async function linkSpecificQuestionToItem(
  questionId: string,
  itemId: string,
  itemType: "problem" | "solution"
): Promise<void> {
  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      console.error(
        `[LinkingWorker] SharpQuestion not found with ID: ${questionId}`
      );
      return;
    }

    let item: LinkableItem | null;
    if (itemType === "problem") {
      item = await Problem.findById(itemId);
    } else if (itemType === "solution") {
      item = await Solution.findById(itemId);
    } else {
      console.error(`[LinkingWorker] Invalid itemType: ${itemType}`);
      return;
    }

    if (!item) {
      console.error(`[LinkingWorker] ${itemType} not found with ID: ${itemId}`);
      return;
    }

    // 非公開にした意見（Issue #512）は、AI に渡さず、参加者にも知らせない。元に戻したときに結び付ける
    if (!isOpinionShownToParticipants(item)) {
      console.log(
        `[LinkingWorker] ${itemType} ${itemId} is not shown to participants. Skipping linking.`
      );
      return;
    }

    if (!item.statement) {
      console.warn(
        `[LinkingWorker] Statement is empty for ${itemType} ID: ${itemId}. Skipping linking.`
      );
      return;
    }

    // SharpQuestion の themeId からパイプライン設定を解決
    const questionThemeId = question.themeId?.toString();
    if (!questionThemeId) {
      console.warn(
        `[LinkingWorker] Question ${questionId} does not have a themeId. Skipping linking.`
      );
      return;
    }
    const { model: linkingModel, prompt: linkingPrompt } =
      await resolveStageConfig(questionThemeId, "linking");

    await _executeLinking(
      question,
      item,
      itemType,
      linkingModel,
      linkingPrompt
    );
  } catch (error) {
    console.error(
      "[LinkingWorker] Error processing specific linking for Question %s and %s %s:",
      questionId,
      itemType,
      itemId,
      error
    );
  }
}

/**
 * Links all existing Problems and Solutions to a specific SharpQuestion.
 * Typically called after a new question is generated.
 * @param questionId - The ID of the newly generated SharpQuestion.
 */
async function linkQuestionToAllItems(questionId: string): Promise<void> {
  const concurrencyLimit = DEFAULT_CONCURRENCY_LIMIT;
  console.log(
    `[LinkingWorker] Starting linking for new Question ID: ${questionId} with concurrency ${concurrencyLimit}`
  );
  const limit = pLimit(concurrencyLimit);
  let completedTasks = 0;
  let totalTasks = 0;

  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      console.error(
        `[LinkingWorker] SharpQuestion not found with ID: ${questionId}`
      );
      return;
    }

    // 取り下げた論点（issue #272）には、意見を結び付けない（取り下げ時点の記録を変えないため）
    if (question.status === "withdrawn") {
      console.log(
        `[LinkingWorker] Question ${questionId} has been withdrawn. Skipping linking.`
      );
      return;
    }

    const themeId = question.themeId;
    if (!themeId) {
      console.error(
        `[LinkingWorker] Question ${questionId} does not have a themeId. Cannot proceed with linking.`
      );
      return;
    }

    // リンキング設定をループ前に1回だけ解決（N+1 回避）
    const { model: linkingModel, prompt: linkingPrompt } =
      await resolveStageConfig(themeId.toString(), "linking");

    // 取得済みの problems/solutions を再利用（N+1 回避）
    // 非公開にした意見（Issue #512）は結び付けない。元に戻したときに結び付ける
    const condition = { themeId, ...shownOpinionCondition };
    const problems = await Problem.find(condition);
    const solutions = await Solution.find(condition);

    totalTasks = problems.length + solutions.length;
    console.log(
      `[LinkingWorker] Linking Question ${questionId} to ${problems.length} problems and ${solutions.length} solutions from theme ${themeId}. Total tasks: ${totalTasks}`
    );

    const tasks: Promise<void>[] = [];

    for (const problem of problems) {
      tasks.push(
        limit(async () => {
          try {
            await _executeLinking(
              question,
              problem as LinkableItem,
              "problem",
              linkingModel,
              linkingPrompt
            );
          } finally {
            completedTasks++;
            const progress =
              totalTasks > 0
                ? Math.round((completedTasks / totalTasks) * 100)
                : 100;
            console.log(
              `[LinkingWorker] Progress for Q ${questionId}: ${completedTasks}/${totalTasks} (${progress}%)`
            );
          }
        })
      );
    }

    for (const solution of solutions) {
      tasks.push(
        limit(async () => {
          try {
            await _executeLinking(
              question,
              solution as LinkableItem,
              "solution",
              linkingModel,
              linkingPrompt
            );
          } finally {
            completedTasks++;
            const progress =
              totalTasks > 0
                ? Math.round((completedTasks / totalTasks) * 100)
                : 100;
            console.log(
              `[LinkingWorker] Progress for Q ${questionId}: ${completedTasks}/${totalTasks} (${progress}%)`
            );
          }
        })
      );
    }

    await Promise.all(tasks);

    console.log(
      `[LinkingWorker] Finished linking for new Question ID: ${questionId}`
    );
  } catch (error) {
    console.error(
      "[LinkingWorker] Error processing linking for Question ID %s:",
      questionId,
      error
    );
  }
}

export {
  linkItemToQuestions,
  linkQuestionToAllItems,
  linkSpecificQuestionToItem,
};
