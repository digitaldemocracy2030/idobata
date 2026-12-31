/**
 * 抽出ワーカー
 *
 * 目的: チャット会話またはインポートテキストから課題（Problem）と解決策（Solution）を LLM で抽出し、
 *       DB に保存してリンキングをトリガーする。
 * 注意: チャット抽出は additions（新規）と updates（既存更新）の両方を処理する。
 *       インポート抽出は additions のみを処理し、ImportedItem のステータスを更新する。
 *       自分の意見を「この意見を直す・足す」で起点にした対話（issue #186）では、起点の項目が別のスレッドから
 *       抽出したものでも既存項目として LLM に渡し、updates で書き換えられるようにする。
 *       動的モデル選択（Problem/Solution）は typeof Problem | typeof Solution で型付け。
 */

import { type Types, isValidObjectId } from "mongoose";
import {
  EXTRACTION_ASSISTANT_STATEMENT_RULE,
  EXTRACTION_GROUNDING_RULE,
  IMPORT_EXTRACTION_GROUNDING_RULE,
  buildExtractionThemeScopeRule,
} from "../constants/defaultPrompts.js";
import {
  type OpinionVisibility,
  isOpinionShownToParticipants,
  notShownOpinionCondition,
  shownOpinionCondition,
} from "../constants/opinionVisibility.js";
import ChatThread from "../models/ChatThread.js";
import ImportedItem from "../models/ImportedItem.js";
import Problem from "../models/Problem.js";
import Solution from "../models/Solution.js";
import { callLLM } from "../services/llmService.js";
import { findActiveOrigin } from "../services/opinionOrigin.js";
import {
  notifyOpinionsChanged,
  requiresOpinionReview,
} from "../services/opinionReviewService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import {
  emitExtractionAwaitingReview,
  emitNewExtraction,
} from "../services/socketService.js";
import type { IChatMessage, IOpinionOriginRef } from "../types/index.js";
import { contentForLog } from "../utils/llmContentLog.js";
import { linkItemToQuestions } from "./linkingWorker.js";

/** 抽出アイテムの型（additions 配列の要素） */
interface ExtractionItem {
  type: "problem" | "solution";
  statement: string;
}

/** 更新アイテムの型（updates 配列の要素） */
interface UpdateItem {
  id: string;
  type: "problem" | "solution";
  statement: string;
}

/** チャット抽出 LLM レスポンスの型 */
interface ChatExtractionResponse {
  additions?: ExtractionItem[];
  updates?: UpdateItem[];
}

/** インポート抽出 LLM レスポンスの型 */
interface ImportExtractionResponse {
  additions?: ExtractionItem[];
}

/** ジョブデータの型 */
interface ExtractionJobData {
  sourceType: string;
  sourceOriginId: string;
  content?: string;
  metadata?: object;
  themeId?: string;
  /** 会話の抽出で、新しい意見を探す発言の送信時刻。無ければ、読んだ時点で最後の発言から探す */
  messageSentAt?: Date;
}

/**
 * 抽出用のプロンプトを組み立てる。
 *
 * 管理画面で編集できる「指針」（guidelines）と、コードが動作に必要とする部分
 * （会話履歴・既存項目・入力テキスト・ルール・出力 JSON 形式）を分けて埋め込む。
 * 指針が編集されても、出力形式の指定が失われてパースが壊れることはない。
 *
 * @param sourceType - 抽出元の種別（"chat" またはインポート種別）
 * @param data - 会話履歴・既存項目・入力テキスト
 * @param guidelines - パイプライン設定で解決済みの指針（空文字は不可）
 * @param theme - エスケープ済みの、テーマの題名と説明（チャットだけで使う。無ければテーマのルールを加えない）
 * @throws 指針が空の場合
 */
function buildExtractionPrompt(
  sourceType: string,
  data: {
    messages?: Array<{ role: string; content: string }>;
    existingProblems?: Array<{ _id: unknown; statement: string }>;
    existingSolutions?: Array<{ _id: unknown; statement: string }>;
    content?: string;
  },
  guidelines: string,
  theme?: { title: string; description: string }
): Array<{ role: "user" | "assistant" | "system"; content: string }> {
  if (!guidelines.trim()) {
    throw new Error(
      `[ExtractionWorker] 抽出プロンプト（指針）が空です。パイプライン設定を確認してください。sourceType=${sourceType}`
    );
  }
  let prompt = "";

  if (sourceType === "chat") {
    const {
      messages = [],
      existingProblems = [],
      existingSolutions = [],
    } = data;
    // Find the latest user message index
    const latestUserIndex = [...messages]
      .reverse()
      .findIndex((msg) => msg.role === "user");
    const latestUserPosition =
      latestUserIndex >= 0 ? messages.length - 1 - latestUserIndex : -1;

    // Get the latest user message content
    const latestUserMessage =
      latestUserPosition >= 0
        ? messages[latestUserPosition].content
        : "No user message found";

    // Format messages with special marking for the latest user message
    const history = messages
      .map((msg, index) => {
        const isLatestUser = index === latestUserPosition;
        return `${msg.role}${isLatestUser ? " [LATEST USER MESSAGE]" : ""}: ${msg.content}`;
      })
      .join("\n");

    // Prepare existing data summaries
    const existingProblemSummary =
      existingProblems.length > 0
        ? existingProblems
            .map((p) => `- ID: ${p._id}, Statement: ${p.statement}`)
            .join("\n")
        : "None";
    const existingSolutionSummary =
      existingSolutions.length > 0
        ? existingSolutions
            .map((s) => `- ID: ${s._id}, Statement: ${s.statement}`)
            .join("\n")
        : "None";

    // Construct the prompt for chat
    // AI の発言の扱いのルール（EXTRACTION_ASSISTANT_STATEMENT_RULE、issue #209）と、細部を補わないルール
    // （EXTRACTION_GROUNDING_RULE、issue #219）は Rules に入れ、管理者が編集する Guidelines より優先させる
    // （ルールの文面でも優先を明示している）
    prompt = `
Conversation History:
---
${history}
---

Existing Extracted Problems (for context, focus on user turns below for *new* problems):
---
${existingProblemSummary}
---

Existing Extracted Solutions (for context, focus on user turns below for *new* solutions):
---
${existingSolutionSummary}
---

Latest User Message:
---
${latestUserMessage}
---

Instructions:
Analyze the **latest user message** (marked with [LATEST USER MESSAGE]) in the Conversation History above.
Identify and extract the following, ensuring the output is in **Japanese**:
1.  **New Problems:** If a user message introduces a new problem (an unmet need or challenge), describe it. Provide:
    *   statement (A concise description of the problem, Japanese)
2.  **New Solutions:** If a user message proposes a specific solution or approach, describe it. Provide:
    *   statement (The core solution, Japanese)
3.  **Updates to Existing Items:** If a user message refines or clarifies an *existing* problem or solution (listed above), provide its ID and the updated Japanese statement.

Guidelines (editable by the administrator):
${guidelines}


Rules:
- Focus *only* on the contributions from the 'user' role marked with [LATEST USER MESSAGE] in the conversation history for identifying *new* problems or solutions.
- The message marked with [LATEST USER MESSAGE] is the most recent user message that you should analyze.
- Ensure all generated statements are in **Japanese**.
- If no new problems/solutions or updates are found, return empty arrays.
- Refer to existing items by their provided IDs when suggesting updates.
- **重要**: 情報が不足している場合は、無理に問題や解決策を生成しないでください。良質なstatementを作成するための十分な情報がない場合は、空の配列を返してください。不確かな推測や曖昧な表現は避け、明確に表現できる場合のみ抽出してください。
${EXTRACTION_ASSISTANT_STATEMENT_RULE}
${EXTRACTION_GROUNDING_RULE}
${theme ? buildExtractionThemeScopeRule(theme) : ""}

Output Format: Respond ONLY in JSON format with the following structure:
{
  "additions": [
    { "type": "problem", "statement": "課題の説明..." },
    { "type": "solution", "statement": "具体的な解決策..." }
  ],
  "updates": [
    { "id": "existing_problem_id", "type": "problem", "statement": "更新された課題の説明..." },
    { "id": "existing_solution_id", "type": "solution", "statement": "更新された解決策..." }
  ]
}
`;
  } else if (
    sourceType === "tweet" ||
    sourceType === "other_import" ||
    sourceType !== "chat"
  ) {
    const { content = "" } = data;
    // Construct the prompt for single text import
    // 入力テキストに書かれていない細部を補わないルール（IMPORT_EXTRACTION_GROUNDING_RULE、issue #224）は Rules に入れ、
    // 管理者が編集する Guidelines より優先させる（ルールの文面でも優先を明示している）。
    // 推測での補いを許さないため、抽出の対象は入力テキストに書かれた課題・解決策だけにし、暗に示されただけのものは抽出しない。
    // 出力形式の例では二文構成を求めない（二文目に書ける内容がなければ一文で終えてよいとするルールと矛盾させないため）
    prompt = `
Input Text:
---
${content}
---

Instructions:
Analyze the Input Text above.
Identify and extract the following, ensuring the output is in **Japanese**:
1.  **Problems:** If the text describes a problem (an unmet need or challenge), describe it. Provide:
    *   statement (A concise description of the problem, Japanese)
2.  **Solutions:** If the text proposes a specific solution or approach, describe it. Provide:
    *   statement (The core solution, Japanese)

Guidelines (editable by the administrator):
${guidelines}


Rules:
- Extract only problems and solutions explicitly stated in the Input Text. Do not infer problems or solutions that the text does not state.
- Ensure all generated statements are in **Japanese**.
- If no problems or solutions are found, return an empty array for "additions".
- **重要**: 情報が不足している場合は、無理に問題や解決策を生成しないでください。良質なstatementを作成するための十分な情報がない場合は、空の配列を返してください。不確かな推測や曖昧な表現は避け、明確に表現できる場合のみ抽出してください。
${IMPORT_EXTRACTION_GROUNDING_RULE}

Output Format: Respond ONLY in JSON format with the following structure:
{
  "additions": [
    { "type": "problem", "statement": "課題の説明..." },
    { "type": "solution", "statement": "具体的な解決策..." }
  ]
}
`;
  }

  return [{ role: "user", content: prompt }];
}

/**
 * LLM が返した追加の項目が、保存できる形か
 *
 * 注意: LLM は、文が空の項目や、項目の代わりに null を返すことがある。そのまま保存しようとすると
 *       例外になり、同じ返事の残りの追加・更新まで止まる。形の崩れた項目は、呼び出し元で飛ばす
 *       （更新の項目は isReadableUpdate で確かめる）。
 */
const isSavableAddition = (item: unknown): item is ExtractionItem => {
  if (typeof item !== "object" || item === null) return false;
  const { type, statement } = item as Record<string, unknown>;
  return (
    (type === "problem" || type === "solution") &&
    typeof statement === "string" &&
    statement.trim() !== ""
  );
};

/**
 * LLM が返した更新の項目が、読める形か（ID が ObjectId の形の文字列であること）
 *
 * 注意: LLM は、ID を崩して返したり、項目の代わりに null を返したりすることがある。そのまま読むと
 *       例外になり、残りの更新まで止まる。種類と文は、呼び出し元で 1 件ずつ確かめる。
 */
const isReadableUpdate = (item: unknown): item is UpdateItem => {
  if (typeof item !== "object" || item === null) return false;
  const { id } = item as Record<string, unknown>;
  return typeof id === "string" && isValidObjectId(id);
};

/** 保存済みドキュメントの最小型定義 */
interface SavedDocument {
  _id: unknown;
  visibility?: OpinionVisibility | null;
}

/**
 * 抽出した意見を画面に知らせる。確認待ちの意見（Issue #512）は、書いた本人にだけ知らせる
 */
async function notifyExtraction(
  themeId: string,
  sourceOriginId: string,
  type: ExtractionItem["type"],
  savedItem: SavedDocument
): Promise<void> {
  if (isOpinionShownToParticipants(savedItem)) {
    await emitNewExtraction(themeId, sourceOriginId, type, savedItem);
  } else {
    emitExtractionAwaitingReview(sourceOriginId, type, savedItem);
  }
}

/**
 * 新しい課題・解決策を保存し、重要論点への紐付けを起動する
 *
 * @param originOpinion 他の人の意見を起点に始めた対話から抽出した場合の、起点の意見への参照（issue #177）。
 *                      起点のない対話・自分の意見を直す・足す対話・インポートでは undefined
 */
async function saveAndLinkItem(
  itemData: ExtractionItem,
  sourceOriginId: string,
  sourceType: string,
  sourceMetadata: object | undefined,
  themeId: Types.ObjectId | string,
  originOpinion?: IOpinionOriginRef
): Promise<SavedDocument | null> {
  let savedItem: SavedDocument | null = null;
  // 起点のない場合はフィールド自体を持たせない
  const originFields = originOpinion ? { originOpinion } : {};
  // 保存の直前に読む。AI の応答を待つ間に、管理者が公開のしかたを切り替えることがあるため（Issue #512）
  const visibilityFields = (await requiresOpinionReview(String(themeId)))
    ? { visibility: "pending" as const }
    : {};
  if (itemData.type === "problem") {
    const newProblem = new Problem({
      statement: itemData.statement,
      sourceOriginId: sourceOriginId,
      sourceType: sourceType,
      sourceMetadata: sourceMetadata || {},
      version: 1,
      themeId: themeId,
      ...originFields,
      ...visibilityFields,
    });
    savedItem = await newProblem.save();
    console.log(
      `[ExtractionWorker] Added Problem: ${savedItem._id} from ${sourceType} ${sourceOriginId} for theme ${themeId}`
    );
  } else if (itemData.type === "solution") {
    const newSolution = new Solution({
      statement: itemData.statement,
      sourceOriginId: sourceOriginId,
      sourceType: sourceType,
      sourceMetadata: sourceMetadata || {},
      version: 1,
      themeId: themeId,
      ...originFields,
      ...visibilityFields,
    });
    savedItem = await newSolution.save();
    console.log(
      `[ExtractionWorker] Added Solution: ${savedItem._id} from ${sourceType} ${sourceOriginId} for theme ${themeId}`
    );
  }

  if (savedItem) {
    // Trigger linking asynchronously
    setTimeout(
      () => linkItemToQuestions(String(savedItem._id), itemData.type),
      0
    );
    return savedItem;
  }
  return null;
}

/**
 * 抽出済みの意見の文を書き換える
 *
 * 仕様: 管理者が確かめてから公開するテーマ（Issue #512）では、公開中の意見を確認待ちに戻す。戻さないと、
 *       確かめた後に会話を続けるだけで、管理者が読んでいない文が公開されてしまう。
 *       確認待ち・非公開の意見は、その状態のまま文だけを変える。
 * @param threadId いま話している会話。確認待ちに戻したことを、書いた本人に知らせる
 * @param observedVersion AI に見せた文の版。変わっていたら書き換えない
 * @returns 書き換えた意見。版が変わっていた・見つからない場合は null
 */
async function rewriteOpinion(
  Model: typeof Problem | typeof Solution,
  id: string,
  observedVersion: number,
  statement: string,
  themeId: string,
  threadId: string
) {
  const observed = { _id: id, version: observedVersion };
  const $inc = { version: 1 };
  const options = { returnDocument: "after" } as const;
  if (!(await requiresOpinionReview(themeId))) {
    return Model.findOneAndUpdate(
      observed,
      { $set: { statement }, $inc },
      options
    );
  }
  // 状態を条件にした 2 つの更新の間に、管理者が公開・非公開を切り替えると、どちらにも当たらない。
  // 文の版は変わっていないので、もう 1 回だけ試し、本人の修正を捨てないようにする
  for (let attempt = 0; attempt < 2; attempt++) {
    const returned = await Model.findOneAndUpdate(
      { ...observed, ...shownOpinionCondition },
      { $set: { statement, visibility: "pending" }, $inc },
      options
    );
    if (returned) {
      notifyOpinionsChanged(themeId);
      // 一覧から消えた理由が本人に分かるよう、いまの会話で知らせる
      emitExtractionAwaitingReview(
        threadId,
        Model === Problem ? "problem" : "solution",
        returned
      );
      return returned;
    }
    // 条件に状態も入れる。上の更新の後に管理者が公開した場合に、公開中の文を書き換えないため
    const rewritten = await Model.findOneAndUpdate(
      { ...observed, ...notShownOpinionCondition },
      { $set: { statement }, $inc },
      options
    );
    if (rewritten) return rewritten;
  }
  return null;
}

/** 会話ごとの、最後に始めた（または順番を待っている）抽出 */
const lastChatExtractions = new Map<string, Promise<void>>();

/**
 * 課題・解決策を抽出する。同じ会話の抽出は、呼ばれた順に 1 つずつ行う
 *
 * 目的: 参加者が続けて発言すると、前の抽出が LLM の応答を待つ間に、次の抽出が始まる。前の抽出の結果が
 *       まだ会話に記録されておらず、「抽出済み」として渡せないため、前の発言の続きや言い直しから、同じ意見が
 *       もう 1 つできる。片方を非公開にしても（Issue #512）、もう片方が残る。
 * 注意: 待つ抽出を 1 つにまとめない。1 回の抽出が新しい意見を探すのは 1 つの発言だけなので、間の発言の意見が抜ける。
 *       1 つのサーバーのプロセスの中だけで効く。複数のプロセスで動かす場合は、DB などでの排他が要る。
 */
async function processExtraction(job: {
  data: ExtractionJobData;
}): Promise<void> {
  if (job.data.sourceType !== "chat") {
    return runExtraction(job);
  }
  const threadId = job.data.sourceOriginId;
  const previous = lastChatExtractions.get(threadId) ?? Promise.resolve();
  const extraction = previous.then(() => runExtraction(job));
  // runExtraction は失敗しても例外を投げないが、投げても次の抽出を止めない
  const settled = extraction.catch(() => undefined);
  lastChatExtractions.set(threadId, settled);
  await settled;
  if (lastChatExtractions.get(threadId) === settled) {
    lastChatExtractions.delete(threadId);
  }
  return extraction;
}

/**
 * 会話のうち、指定した発言と、それへの AI の返事までを返す
 *
 * 目的: 順番を待つ間に次の発言が届いても、この抽出が担当する発言を「最新の発言」として LLM に渡す。
 * @param sentAt 担当する発言の送信時刻。無い・見つからない場合は、会話の全体を返す
 */
function takeUntilMessage(
  messages: IChatMessage[],
  sentAt: Date | undefined
): IChatMessage[] {
  const target = messages.findIndex(
    ({ role, timestamp }) =>
      role === "user" && timestamp?.getTime() === sentAt?.getTime()
  );
  if (sentAt === undefined || target < 0) return messages;
  const next = messages.findIndex(
    ({ role }, index) => index > target && role === "user"
  );
  return next < 0 ? messages : messages.slice(0, next);
}

/** 抽出を 1 回行う */
async function runExtraction(job: { data: ExtractionJobData }): Promise<void> {
  const { sourceType, sourceOriginId } = job.data;
  console.log(
    `[ExtractionWorker] Starting extraction for ${sourceType}: ${sourceOriginId}`
  );

  try {
    const addedProblemIds: unknown[] = [];
    const addedSolutionIds: unknown[] = [];

    if (sourceType === "chat") {
      // --- Chat Processing Logic ---
      const thread = await ChatThread.findById(sourceOriginId);
      if (!thread) {
        console.error(
          `[ExtractionWorker] ChatThread not found: ${sourceOriginId}`
        );
        return;
      }

      const messages = takeUntilMessage(
        thread.messages,
        job.data.messageSentAt
      );
      const existingProblemIds = thread.extractedProblemIds || [];
      const existingSolutionIds = thread.extractedSolutionIds || [];

      // 非公開にした意見（Issue #512）も、ここでは除かない。抽出は会話の全体を毎回読み直すため、
      // 「抽出済み」として見せないと、同じ文が新しい公開の意見としてもう一度抽出されてしまう。
      // LLM が更新しても公開の状態は変わらず、参加者への通知も linkItemToQuestions が送らない
      const [existingProblems, existingSolutions] = await Promise.all([
        Problem.find({ _id: { $in: existingProblemIds } }),
        Solution.find({ _id: { $in: existingSolutionIds } }),
      ]);

      // このスレッドで直した自分の意見のうち非公開のものは、別のスレッドから抽出したもので、いまの起点で
      // なくなっていても、上と同じ理由で「抽出済み」に加える（Issue #512）
      const amendedIds = thread.messages.flatMap(({ role, origin }) =>
        role === "user" && origin?.reaction === "amend" ? [origin.id] : []
      );
      if (amendedIds.length > 0) {
        const condition = {
          _id: { $in: amendedIds },
          ...notShownOpinionCondition,
        };
        const isNew = (item: { _id: Types.ObjectId }) =>
          ![...existingProblemIds, ...existingSolutionIds].some(
            (id) => String(id) === String(item._id)
          );
        existingProblems.push(...(await Problem.find(condition)).filter(isNew));
        existingSolutions.push(
          ...(await Solution.find(condition)).filter(isNew)
        );
      }

      const activeOrigin = findActiveOrigin(messages);
      // 自分の意見を直す・足す対話では、起点の項目を更新できる既存項目に加える（issue #186）。
      // 起点が送信者自身の意見であることは、送信 API で確かめてからスレッドに記録している
      if (
        activeOrigin?.reaction === "amend" &&
        (activeOrigin.type === "problem" || activeOrigin.type === "solution")
      ) {
        const existingItems =
          activeOrigin.type === "problem"
            ? existingProblems
            : existingSolutions;
        const amendedItem =
          activeOrigin.type === "problem"
            ? await Problem.findById(activeOrigin.id)
            : await Solution.findById(activeOrigin.id);
        if (
          amendedItem &&
          !existingItems.some(
            (item) => String(item._id) === String(amendedItem._id)
          )
        ) {
          existingItems.push(amendedItem);
        }
      }

      // プロンプトに見せた既存項目の版。更新はこの版を条件にする。
      // LLM の応答を待つ間に別の抽出（同じ自分の意見を直す・足す別のスレッドなど）が更新していた場合に、
      // 古い文をもとにした更新で上書きしないため
      const observedVersions = new Map<string, number>();
      for (const [type, items] of [
        ["problem", existingProblems],
        ["solution", existingSolutions],
      ] as const) {
        for (const existing of items) {
          observedVersions.set(
            `${type}:${String(existing._id)}`,
            existing.version
          );
        }
      }

      // 2. Build prompt and call LLM for chat
      // チャット抽出のパイプライン設定（モデル・指針）を解決
      const {
        model: chatExtractionModel,
        prompt: chatExtractionGuidelines,
        theme: extractionTheme,
      } = await resolveStageConfig(
        thread.themeId.toString(),
        "extraction_chat"
      );
      const extractionPromptMessages = buildExtractionPrompt(
        "chat",
        {
          messages,
          existingProblems,
          existingSolutions,
        },
        chatExtractionGuidelines,
        extractionTheme
      );
      const llmResponse = (await callLLM(
        extractionPromptMessages,
        true,
        chatExtractionModel,
        { purpose: "extraction_chat" }
      )) as ChatExtractionResponse;

      if (
        !llmResponse ||
        typeof llmResponse !== "object" ||
        (!llmResponse.additions && !llmResponse.updates)
      ) {
        console.warn(
          "[ExtractionWorker] LLM did not return valid JSON or expected structure for chat %s. Response:",
          sourceOriginId,
          contentForLog(llmResponse)
        );
        return;
      }

      const additions = llmResponse.additions || [];
      const updates = llmResponse.updates || [];

      // 他の人の意見を起点に始めた対話なら、新しく抽出したものに起点への参照を付ける（issue #177）。
      // 自分の意見を直す・足す対話では付けない。付けると自分の意見の重複として集計で扱われるため（issue #186）
      const originOpinion =
        activeOrigin && activeOrigin.reaction !== "amend"
          ? { type: activeOrigin.type, id: activeOrigin.id }
          : undefined;

      // 3. Process additions for chat
      const totalAdditions = additions.length;
      console.log(
        `[ExtractionWorker] Processing ${totalAdditions} new items for chat ${sourceOriginId}`
      );

      for (let i = 0; i < additions.length; i++) {
        const item: unknown = additions[i];
        if (!isSavableAddition(item)) {
          console.warn(
            "[ExtractionWorker] Invalid addition item received from LLM for chat %s:",
            sourceOriginId,
            contentForLog(item)
          );
          continue;
        }
        console.log(
          `[ExtractionWorker] Processing item ${i + 1}/${totalAdditions} (${item.type}) for chat ${sourceOriginId}`
        );
        const savedItem = await saveAndLinkItem(
          item,
          sourceOriginId,
          "chat",
          {},
          thread.themeId,
          originOpinion
        );
        if (savedItem) {
          // 保存した意見は、その場で会話に記録する。残りの追加・更新の途中で失敗しても、次の抽出に
          // 「抽出済み」として渡せるようにするため（渡せないと、言い直しから同じ意見がもう 1 つできる）
          await ChatThread.updateOne(
            { _id: sourceOriginId },
            {
              $addToSet:
                item.type === "problem"
                  ? { extractedProblemIds: savedItem._id }
                  : { extractedSolutionIds: savedItem._id },
            }
          );
          await notifyExtraction(
            thread.themeId.toString(),
            sourceOriginId,
            item.type,
            savedItem
          );
        }
      }

      // 4. Process updates for chat (existing logic adapted)
      const totalUpdates = updates.length;
      console.log(
        `[ExtractionWorker] Processing ${totalUpdates} updates for chat ${sourceOriginId}`
      );

      for (let i = 0; i < updates.length; i++) {
        const item: unknown = updates[i];
        // LLM が ID を崩して返すことがある。findById は不正な ObjectId で例外を投げ、
        // 残りの更新まで止めるため、形式が不正な項目はここで飛ばす
        if (!isReadableUpdate(item)) {
          console.warn(
            "[ExtractionWorker] Invalid update item received from LLM for chat %s:",
            sourceOriginId,
            contentForLog(item)
          );
          continue;
        }
        console.log(
          `[ExtractionWorker] Processing update ${i + 1}/${totalUpdates} (${item.type}) for chat ${sourceOriginId}`
        );
        // 書き換えるのは文だけにする。参加者の発言は LLM の入力になるため、LLM の返した項目をそのまま使うと、
        // 属するテーマ（themeId）など、更新させるつもりのない項目まで書き換えられてしまう
        if (typeof item.statement !== "string" || !item.statement.trim()) {
          console.warn(
            `[ExtractionWorker] Skipped update without a statement for chat ${sourceOriginId}.`
          );
          continue;
        }

        // 動的モデル選択: typeof Problem | typeof Solution で型付け
        let Model: typeof Problem | typeof Solution;
        if (item.type === "problem") Model = Problem;
        else if (item.type === "solution") Model = Solution;
        else continue;

        // 更新できるのは、プロンプトに既存項目として見せた項目だけにする（issue #191）。
        // 参加者の発言は LLM の入力になるため、他の参加者や別テーマの項目の ID を発言に含めて
        // LLM に返させれば、見せていない項目を書き換えられてしまう
        // ObjectId の16進数は大文字でも同じ項目を指すため、見せた項目の ID（小文字）にそろえて照合する
        const observedVersion = observedVersions.get(
          `${item.type}:${item.id.toLowerCase()}`
        );
        if (observedVersion === undefined) {
          console.warn(
            `[ExtractionWorker] Skipped update of ${item.type} ${item.id} not shown in the prompt (chat ${sourceOriginId}).`
          );
          continue;
        }

        // LLM は、変えていない文を更新として返すことがある。書き換えると、確かめた文のまま確認待ちに戻ってしまう
        const observedItem = (
          item.type === "problem" ? existingProblems : existingSolutions
        ).find(({ _id }) => String(_id) === item.id.toLowerCase());
        if (observedItem?.statement === item.statement) {
          console.log(
            `[ExtractionWorker] Skipped unchanged ${item.type} ${item.id} (chat ${sourceOriginId}).`
          );
          continue;
        }

        const result = await rewriteOpinion(
          Model,
          item.id,
          observedVersion,
          item.statement,
          thread.themeId.toString(),
          sourceOriginId
        );
        if (result) {
          console.log(
            `[ExtractionWorker] Updated ${item.type}: ${item.id} to version ${result.version} (chat ${sourceOriginId})`
          );
          setTimeout(
            () => linkItemToQuestions(item.id.toString(), item.type),
            0
          );
        } else {
          console.warn(
            `[ExtractionWorker] Failed to update ${item.type} ${item.id} (chat ${sourceOriginId}). Version mismatch or not found.`
          );
        }
      }
    } else if (
      sourceType === "tweet" ||
      sourceType === "other_import" ||
      sourceType !== "chat"
    ) {
      // --- Import Processing Logic ---
      const importItem = await ImportedItem.findById(sourceOriginId);
      if (!importItem) {
        console.error(
          `[ExtractionWorker] ImportedItem not found: ${sourceOriginId}`
        );
        return;
      }
      if (importItem.status !== "pending") {
        console.warn(
          `[ExtractionWorker] ImportedItem ${sourceOriginId} is not pending, skipping. Status: ${importItem.status}`
        );
        return;
      }

      // Mark as processing
      importItem.status = "processing";
      await importItem.save();

      // 2. Build prompt and call LLM for import
      // インポート抽出のパイプライン設定（モデル・指針）を解決
      const {
        model: importExtractionModel,
        prompt: importExtractionGuidelines,
      } = await resolveStageConfig(
        importItem.themeId.toString(),
        "extraction_import"
      );
      const extractionPromptMessages = buildExtractionPrompt(
        sourceType,
        {
          content: importItem.content,
        },
        importExtractionGuidelines
      );
      const llmResponse = (await callLLM(
        extractionPromptMessages,
        true,
        importExtractionModel,
        { purpose: "extraction_import" }
      )) as ImportExtractionResponse;

      if (
        !llmResponse ||
        typeof llmResponse !== "object" ||
        !llmResponse.additions
      ) {
        console.warn(
          "[ExtractionWorker] LLM did not return valid JSON or expected structure for import %s. Response:",
          sourceOriginId,
          contentForLog(llmResponse)
        );
        importItem.status = "failed";
        importItem.errorMessage = "LLM response invalid";
        await importItem.save();
        return;
      }

      const additions = llmResponse.additions || [];

      // 3. Process additions for import
      const totalAdditions = additions.length;
      console.log(
        `[ExtractionWorker] Processing ${totalAdditions} new items for ${sourceType} ${sourceOriginId}`
      );
      let skippedCount = 0;

      for (let i = 0; i < additions.length; i++) {
        const item: unknown = additions[i];
        if (!isSavableAddition(item)) {
          console.warn(
            "[ExtractionWorker] Invalid addition item received from LLM for %s %s:",
            sourceType,
            sourceOriginId,
            contentForLog(item)
          );
          skippedCount += 1;
          continue;
        }
        console.log(
          `[ExtractionWorker] Processing item ${i + 1}/${totalAdditions} (${item.type}) for ${sourceType} ${sourceOriginId}`
        );
        const savedItem = await saveAndLinkItem(
          item,
          sourceOriginId,
          sourceType,
          importItem.metadata,
          importItem.themeId
        );
        if (savedItem) {
          if (item.type === "problem") {
            addedProblemIds.push(savedItem._id);
            await notifyExtraction(
              importItem.themeId.toString(),
              sourceOriginId,
              "problem",
              savedItem
            );
          }
          if (item.type === "solution") {
            addedSolutionIds.push(savedItem._id);
            await notifyExtraction(
              importItem.themeId.toString(),
              sourceOriginId,
              "solution",
              savedItem
            );
          }
        }
      }

      // 返った項目がすべて崩れていたら、0 件の成功にせず、行を失敗にする（下の catch で記録する）。
      // 管理者が、意見の無かった行と見分けられるようにするため
      if (totalAdditions > 0 && skippedCount === totalAdditions) {
        throw new Error("LLM の返した項目が、すべて保存できない形でした");
      }

      // 4. Update ImportedItem status and IDs
      importItem.status = "completed";
      importItem.extractedProblemIds = addedProblemIds as Types.ObjectId[];
      importItem.extractedSolutionIds = addedSolutionIds as Types.ObjectId[];
      importItem.processedAt = new Date();
      importItem.errorMessage = undefined;
      await importItem.save();
      console.log(
        `[ExtractionWorker] Updated imported item ${sourceOriginId} with status 'completed' and extraction IDs.`
      );
    }

    // Common success log
    console.log(
      `[ExtractionWorker] Successfully processed extraction for ${sourceType}: ${sourceOriginId}`
    );
  } catch (error) {
    console.error(
      "[ExtractionWorker] Error processing extraction for %s %s:",
      sourceType,
      sourceOriginId,
      error
    );

    // Attempt to mark ImportedItem as failed if applicable
    if (
      sourceType === "tweet" ||
      sourceType === "other_import" ||
      sourceType !== "chat"
    ) {
      try {
        await ImportedItem.updateOne(
          { _id: sourceOriginId, status: "processing" },
          {
            $set: {
              status: "failed",
              errorMessage:
                error instanceof Error ? error.message : "Unknown error",
            },
          }
        );
      } catch (updateError) {
        console.error(
          "[ExtractionWorker] Failed to mark ImportedItem %s as failed:",
          sourceOriginId,
          updateError
        );
      }
    }
  }
}

export { processExtraction };
