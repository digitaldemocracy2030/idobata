/**
 * チャットコントローラー
 *
 * 目的: テーマ別チャットメッセージ処理・スレッド取得APIを提供する。
 *       LLM を利用した AI 応答生成と非同期の課題・解決策抽出を行う。
 * 注意: 参加者はログインしない匿名利用のため、スレッドの読み書きはスレッドの持ち主の userId
 *       （端末ごとに生成される秘密の識別子）と一致する場合だけ許可する。スレッドIDは公開の
 *       課題データなどから推測されうるため、スレッドIDだけでは会話にアクセスさせない。
 *       参加者は他の人の意見（課題・解決策）に反応して対話を始められる（origin、issue #177）。
 *       参加者自身の課題・解決策は「この意見を直す・足す」（reaction: amend）で起点にできる（issue #186）。
 *       amend は、起点が送信した参加者自身のスレッドから抽出した課題・解決策である場合だけ受け付ける。
 */

import type { Request, Response } from "express";
import type { HydratedDocument } from "mongoose";
import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";
import { MAX_CHAT_MESSAGE_LENGTH } from "../constants/chatMessage.js";
import {
  OPINION_REACTION_MESSAGES,
  PARTICIPANT_ADDRESS_INSTRUCTION,
  QUESTION_CHAT_INSTRUCTION,
  QUESTION_OPINIONS_INSTRUCTION,
  buildThemeScopeInstruction,
} from "../constants/defaultPrompts.js";
import { relevantQuestionLinkCondition } from "../constants/questionLinkRelevance.js";
import {
  isActiveQuestion,
  isQuestionRedacted,
} from "../constants/questionStatuses.js";
import { MAX_REFERENCE_TOOL_ROUNDS } from "../constants/themeDocuments.js";
import ChatThread from "../models/ChatThread.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import {
  AI_CREDIT_LIMIT_EXCEEDED_CODE,
  LlmCreditLimitExceededError,
} from "../services/llmErrors.js";
import { callLLM, callLLMWithTools } from "../services/llmService.js";
import {
  buildOriginContext,
  findActiveOrigin,
  findOriginStatement,
  isOwnOpinion,
  parseOpinionOrigin,
} from "../services/opinionOrigin.js";
import { findOpinionIdsNotShown } from "../services/opinionVisibilityService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import { buildReferenceDocumentsContext } from "../services/themeDocumentContext.js";
import { isThemeConfirmedDeleted } from "../services/themeExistence.js";
import type { IChatThread } from "../types/index.js";
import { processExtraction } from "../workers/extractionWorker.js";

/** MongoDB の一意インデックス違反（E11000）かどうか */
const MONGO_DUPLICATE_KEY_ERROR_CODE = 11000;

/**
 * 新規スレッドに入れる questionId を決める
 *
 * 目的: 論点チャット（context === "question"）で、論点が実在し、
 *       送信先のテーマに属する場合だけ questionId を返す。それ以外は undefined（テーマ全体のスレッド）。
 * 注意: 別のテーマの論点 ID が渡されても、そのテーマのスレッドに紐づけない。
 */
const resolveThreadQuestionId = async (
  context: unknown,
  questionId: unknown,
  themeId: string
): Promise<string | undefined> => {
  if (
    context !== "question" ||
    typeof questionId !== "string" ||
    !mongoose.Types.ObjectId.isValid(questionId)
  ) {
    return undefined;
  }
  const question = await SharpQuestion.findById(questionId).lean();
  // 下書きの論点（issue #272）は参加者に見せていないため、存在しない論点と同じく扱う
  if (
    !question ||
    String(question.themeId) !== themeId ||
    !isActiveQuestion(question)
  ) {
    return undefined;
  }
  return questionId;
};

/** 取り下げた論点への送信を断るときの応答（issue #272） */
const WITHDRAWN_QUESTION_CHAT_ERROR =
  "This question has been withdrawn and no longer accepts new messages.";

/**
 * 指定した ID の論点が、取り下げた論点かを確かめる（issue #272）
 *
 * 目的: 取り下げた論点のページは読むだけにするため、その論点での新しい会話を断る。
 * 注意: 送信先のテーマに属さない論点は、無い論点と同じく扱う。テーマを見ないと、ほかのテーマ
 *       （準備中・アーカイブ済みを含む）の論点の ID を付けて送るだけで、その論点があることと、
 *       取り下げ済みであることが応答から分かる。
 * @returns 送信先のテーマの、取り下げた論点なら true。ID の形式が不正・論点が無い・ほかのテーマの論点の場合は
 *          false（後続の処理に任せる）
 */
const isWithdrawnQuestionId = async (
  questionId: unknown,
  themeId: string
): Promise<boolean> => {
  if (
    typeof questionId !== "string" ||
    !mongoose.Types.ObjectId.isValid(questionId)
  ) {
    return false;
  }
  const question = await SharpQuestion.findById(questionId).lean();
  // ObjectId の16進数は大文字・小文字を区別しない。DB の値は小文字なので、URL の値も小文字にそろえて比べる
  return (
    question?.status === "withdrawn" &&
    String(question.themeId) === themeId.toLowerCase()
  );
};

/**
 * スレッドを読めない・続けられないときの応答
 *
 * 注意: 無いスレッド・ほかのテーマのスレッド・他人のスレッドのどれにも、同じ状態コード（404）と
 *       この文を返す。応答を分けると、ID を順に試すだけで、他人のスレッドがあることと、
 *       どのテーマのものかが分かる。
 */
const CHAT_THREAD_NOT_FOUND_ERROR = "Chat thread not found.";

/** スレッドが、URL のテーマのもので、かつ要求した参加者のものかを確かめる */
const isThreadOfThemeAndUser = (
  chatThread: Pick<IChatThread, "themeId" | "userId">,
  themeId: string,
  userId: unknown
): boolean =>
  !!chatThread.themeId &&
  chatThread.themeId.toString() === themeId &&
  chatThread.userId === userId;

/**
 * スレッドを保存する。新規スレッドが二重作成で一意インデックスに違反した場合は、
 * 先に作られていたスレッドを取り直し、今回のメッセージをそこへ追記して保存する。
 *
 * 目的: フロントの再試行などで同じユーザー・同じ論点のスレッドが同時に作られても、
 *       1つのスレッドにまとめる（issue #169）。
 * 注意: E11000 以外のエラーは握りつぶさず再送出する。取り直したスレッドの履歴は
 *       今回の AI 応答の文脈には含まれていない（二重作成は稀なため許容する）。
 */
const saveThreadOrMergeIntoExisting = async (
  chatThread: HydratedDocument<IChatThread>
): Promise<HydratedDocument<IChatThread>> => {
  try {
    await chatThread.save();
    return chatThread;
  } catch (error) {
    const isDuplicateKey =
      chatThread.isNew &&
      (error as { code?: number }).code === MONGO_DUPLICATE_KEY_ERROR_CODE;
    if (!isDuplicateKey) {
      throw error;
    }
    const existingThread = await ChatThread.findOne({
      userId: chatThread.userId,
      themeId: chatThread.themeId,
      questionId: chatThread.questionId ?? null,
    });
    if (!existingThread) {
      throw error;
    }
    existingThread.messages.push(...chatThread.messages);
    await existingThread.save();
    return existingThread;
  }
};

// Controller function for handling new chat messages by theme
const handleNewMessageByTheme = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ error: "Invalid theme ID format" });
  }

  try {
    let { userId, message, threadId, questionId, context } = req.body;

    // 他の人の意見を起点に始める送信（issue #177）。発言の本文はサーバーが反応のラベルから決めるため、
    // 本文と一緒に送られた場合は食い違いを避けるために拒否する
    const hasOrigin = req.body.origin !== undefined;
    const origin = hasOrigin ? parseOpinionOrigin(req.body.origin) : null;
    if (hasOrigin && !origin) {
      return res.status(400).json({ error: "Invalid origin." });
    }
    if (origin && message) {
      return res
        .status(400)
        .json({ error: "Message must not be sent together with origin." });
    }

    // Validate input
    if (!origin && !message) {
      return res.status(400).json({ error: "Message content is required." });
    }
    // 配列などを送って文字数の上限を逃れられないよう、文字列だけを受け付ける（issue #653）
    if (!origin && typeof message !== "string") {
      return res.status(400).json({ error: "Message must be a string." });
    }
    if (!origin && message.length > MAX_CHAT_MESSAGE_LENGTH) {
      return res.status(400).json({
        error: `Message must be at most ${MAX_CHAT_MESSAGE_LENGTH} characters.`,
      });
    }

    // userId は DB の検索条件に使うため、文字列以外（{ $ne: null } などのクエリ演算子）は拒否する
    if (userId !== undefined && typeof userId !== "string") {
      return res.status(400).json({ error: "User ID must be a string." });
    }

    // テーマの題名は、話題をテーマの中に留める指示（buildThemeScopeInstruction）に使う
    const theme = await Theme.findById(themeId).select("title").lean();

    if (origin) {
      // 重要論点を起点にした対話は、その論点のスレッドで行う（抽出した意見がその論点の対話に入るように）
      if (
        origin.type === "question" &&
        (context !== "question" || questionId !== origin.id)
      ) {
        return res.status(400).json({
          error:
            "A question origin must be sent to the thread of the question.",
        });
      }
      const originStatement = await findOriginStatement(origin, themeId, {
        acceptedOrigin: false,
      });
      if (originStatement === null) {
        return res.status(404).json({ error: "Origin opinion not found." });
      }
      if (origin.reaction === "amend") {
        // 直す・足す対象は、参加者自身の課題・解決策だけ（重要論点・「その他の意見」は集約したもので、本人のものではない）
        if (origin.type !== "problem" && origin.type !== "solution") {
          return res.status(400).json({
            error: "Only problems and solutions can be amended.",
          });
        }
        // 他の参加者の意見を直す・足す対話にさせない。抽出時に起点の項目を書き換えうるため
        if (
          typeof userId !== "string" ||
          !(await isOwnOpinion(
            { type: origin.type, id: origin.id },
            userId,
            themeId
          ))
        ) {
          return res.status(403).json({
            error: "Only your own opinions can be amended.",
          });
        }
      }
      message = OPINION_REACTION_MESSAGES[origin.reaction];
    }

    // Generate a temporary userId if not provided
    if (!userId) {
      userId = `temp_${uuidv4()}`;
      console.log(`Generated temporary userId: ${userId}`);
    }

    let chatThread: HydratedDocument<IChatThread> | null | undefined;

    if (threadId) {
      // If threadId is provided, find the existing thread
      console.log(`Looking for existing chat thread with ID: ${threadId}`);
      chatThread = await ChatThread.findById(threadId);
      // 持ち主以外の追記を拒否する。許すと他人の会話履歴を文脈にしたAI応答が返り、本音が漏れる。
      // ほかのテーマのスレッド・他人のスレッドは、無いスレッドと同じ応答にする
      if (!chatThread || !isThreadOfThemeAndUser(chatThread, themeId, userId)) {
        console.error(
          `Chat thread with ID ${threadId} not found for this theme and user.`
        );
        return res.status(404).json({ error: CHAT_THREAD_NOT_FOUND_ERROR });
      }
      console.log(`Found existing chat thread with ID: ${threadId}`);
      // 取り下げた論点のスレッドには、取り下げる前の会話があっても追記させない（issue #272）
      if (
        chatThread.questionId &&
        (await isWithdrawnQuestionId(String(chatThread.questionId), themeId))
      ) {
        return res.status(409).json({ error: WITHDRAWN_QUESTION_CHAT_ERROR });
      }
    } else {
      // 取り下げた論点での新しい会話は、テーマ全体のスレッドにも回さずに断る（issue #272）
      if (
        context === "question" &&
        (await isWithdrawnQuestionId(questionId, themeId))
      ) {
        return res.status(409).json({ error: WITHDRAWN_QUESTION_CHAT_ERROR });
      }
      // threadId がない場合は、同じユーザー・同じ論点（またはテーマ）の既存スレッドを探し、
      // 無ければ新規作成する。論点チャットで、論点が同じテーマのものであれば questionId を入れる
      const threadQuestionId = await resolveThreadQuestionId(
        context,
        questionId,
        themeId
      );
      const existingThread = await ChatThread.findOne({
        userId: String(userId),
        themeId: themeId,
        questionId: threadQuestionId ?? null,
      });
      if (existingThread) {
        console.log(`Reusing existing chat thread: ${existingThread._id}`);
        chatThread = existingThread;
      } else {
        console.log(
          `Creating new chat thread for userId: ${userId} in theme: ${themeId}`
        );
        chatThread = new ChatThread({
          userId: userId,
          messages: [],
          extractedProblemIds: [],
          extractedSolutionIds: [],
          themeId: themeId,
          ...(threadQuestionId ? { questionId: threadQuestionId } : {}),
        });
      }
    }

    // 既存のスレッドを指定された場合も、重要論点の起点はその論点のスレッドに限る
    if (
      origin?.type === "question" &&
      String(chatThread.questionId) !== origin.id
    ) {
      return res.status(400).json({
        error: "A question origin must be sent to the thread of the question.",
      });
    }

    // Add user message to the thread
    const messageSentAt = new Date();
    chatThread.messages.push({
      role: "user",
      content: message,
      timestamp: messageSentAt,
      ...(origin
        ? {
            origin: {
              type: origin.type,
              id: new mongoose.Types.ObjectId(origin.id),
              reaction: origin.reaction,
            },
          }
        : {}),
    });

    // --- Fetch Reference Opinions (Sharp Questions and related Problems/Solutions) ---
    let referenceOpinions = "";
    // 非公開にした意見（Issue #512）は AI に渡さない。件数の上限の枠も使わないよう、紐付けを読む条件で除く
    const opinionIdsNotShown = await findOpinionIdsNotShown([themeId]);

    if (
      context === "question" &&
      questionId &&
      mongoose.Types.ObjectId.isValid(questionId)
    ) {
      try {
        const question = await SharpQuestion.findById(questionId).lean();
        // 別のテーマの論点は、論点の文も渡さない
        // 下書きの論点（issue #272）も、参加者に見せていないため渡さない
        const isQuestionVisible =
          question !== null &&
          String(question.themeId) === themeId &&
          isActiveQuestion(question);
        if (question && isQuestionVisible) {
          referenceOpinions +=
            "現在の議論対象となっている「重要論点」について:\n\n";
          referenceOpinions += `重要論点: ${question.questionText}\n`;
          if (question.tagLine) {
            referenceOpinions += `概要: ${question.tagLine}\n`;
          }
          referenceOpinions += `\n${QUESTION_CHAT_INSTRUCTION}\n\n`;

          const problemLinks = await QuestionLink.aggregate([
            {
              $match: {
                questionId: question._id,
                linkedItemType: "problem",
                linkedItemId: { $nin: opinionIdsNotShown },
                linkType: "prompts_question",
                ...relevantQuestionLinkCondition,
              },
            },
            { $sort: { relevanceScore: -1 } },
            { $limit: 15 },
            {
              $lookup: {
                from: "problems",
                localField: "linkedItemId",
                foreignField: "_id",
                as: "linkedProblem",
              },
            },
            {
              $unwind: {
                path: "$linkedProblem",
                preserveNullAndEmptyArrays: true,
              },
            },
          ]);

          if (
            problemLinks.length > 0 &&
            problemLinks.some((link) => link.linkedProblem)
          ) {
            referenceOpinions +=
              "この重要論点に関連性の高い課題 (関連度 >=80%):\n";
            for (const link of problemLinks) {
              if (link.linkedProblem) {
                const problem = link.linkedProblem;
                if (problem.themeId && problem.themeId.toString() === themeId) {
                  const statement =
                    problem.statement ||
                    problem.combinedStatement ||
                    problem.statementA ||
                    problem.statementB ||
                    "N/A";
                  const relevancePercent = Math.round(
                    link.relevanceScore * 100
                  );
                  referenceOpinions += `  - ${statement} (関連度: ${relevancePercent}%)\n`;
                }
              }
            }
          } else {
            referenceOpinions +=
              "この重要論点に関連性の高い課題: (ありません)\n";
          }

          const solutionLinks = await QuestionLink.aggregate([
            {
              $match: {
                questionId: question._id,
                linkedItemType: "solution",
                linkedItemId: { $nin: opinionIdsNotShown },
                linkType: "answers_question",
                ...relevantQuestionLinkCondition,
              },
            },
            { $sort: { relevanceScore: -1 } },
            { $limit: 15 },
            {
              $lookup: {
                from: "solutions",
                localField: "linkedItemId",
                foreignField: "_id",
                as: "linkedSolution",
              },
            },
            {
              $unwind: {
                path: "$linkedSolution",
                preserveNullAndEmptyArrays: true,
              },
            },
          ]);

          if (
            solutionLinks.length > 0 &&
            solutionLinks.some((link) => link.linkedSolution)
          ) {
            referenceOpinions +=
              "この重要論点に関連性の高い解決策 (関連度 >=80%):\n";
            for (const link of solutionLinks) {
              if (link.linkedSolution) {
                const solution = link.linkedSolution;
                if (
                  solution.themeId &&
                  solution.themeId.toString() === themeId
                ) {
                  const relevancePercent = Math.round(
                    link.relevanceScore * 100
                  );
                  referenceOpinions += `  - ${solution.statement || "N/A"} (関連度: ${relevancePercent}%)\n`;
                }
              }
            }
          } else {
            referenceOpinions +=
              "この重要論点に関連性の高い解決策: (ありません)\n";
          }

          referenceOpinions += `\n${QUESTION_OPINIONS_INSTRUCTION}\n`;

          referenceOpinions +=
            "\n---\nこの特定の「重要論点」と関連する課題・解決策を踏まえ、ユーザーとの対話を深めてください。\n";
        }
      } catch (dbError) {
        console.error(
          "Error fetching question-specific context for question %s:",
          questionId,
          dbError
        );
        // Fall back to theme-level context if question-specific fetch fails
      }
    } else {
      try {
        // 下書きの論点（issue #272）は参加者に見せていないため、AI にも渡さない
        const themeQuestions = (
          await SharpQuestion.find({ themeId }).lean()
        ).filter(isActiveQuestion);

        if (themeQuestions.length > 0) {
          referenceOpinions +=
            "参考情報として、システム内で議論されている主要な「重要論点」と、それに関連する意見の一部を紹介します:\n\n";

          for (const question of themeQuestions) {
            referenceOpinions += `重要論点: ${question.questionText}\n`;

            // Find up to 10 random related problems with relevance > 0.8
            const problemLinks = await QuestionLink.aggregate([
              {
                $match: {
                  questionId: question._id,
                  linkedItemType: "problem",
                  linkedItemId: { $nin: opinionIdsNotShown },
                  linkType: "prompts_question",
                  ...relevantQuestionLinkCondition,
                },
              },
              { $sample: { size: 10 } },
              {
                $lookup: {
                  from: "problems",
                  localField: "linkedItemId",
                  foreignField: "_id",
                  as: "linkedProblem",
                },
              },
              {
                $unwind: {
                  path: "$linkedProblem",
                  preserveNullAndEmptyArrays: true,
                },
              },
            ]);

            if (
              problemLinks.length > 0 &&
              problemLinks.some((link) => link.linkedProblem)
            ) {
              referenceOpinions += "  関連性の高い課題:\n";
              for (const link of problemLinks) {
                if (link.linkedProblem) {
                  const problem = link.linkedProblem;
                  if (
                    problem.themeId &&
                    problem.themeId.toString() === themeId
                  ) {
                    const statement =
                      problem.statement ||
                      problem.combinedStatement ||
                      problem.statementA ||
                      problem.statementB ||
                      "N/A";
                    referenceOpinions += `    - ${statement})\n`;
                  }
                }
              }
            } else {
              referenceOpinions += "  関連性の高い課題: (ありません)\n";
            }

            // Find up to 10 random related solutions with relevance > 0.8
            const solutionLinks = await QuestionLink.aggregate([
              {
                $match: {
                  questionId: question._id,
                  linkedItemType: "solution",
                  linkedItemId: { $nin: opinionIdsNotShown },
                  linkType: "answers_question",
                  ...relevantQuestionLinkCondition,
                },
              },
              { $sample: { size: 10 } },
              {
                $lookup: {
                  from: "solutions",
                  localField: "linkedItemId",
                  foreignField: "_id",
                  as: "linkedSolution",
                },
              },
              {
                $unwind: {
                  path: "$linkedSolution",
                  preserveNullAndEmptyArrays: true,
                },
              },
            ]);

            if (
              solutionLinks.length > 0 &&
              solutionLinks.some((link) => link.linkedSolution)
            ) {
              referenceOpinions +=
                "  関連性の高い解決策 (最大10件, 関連度 >80%):\n";
              for (const link of solutionLinks) {
                if (link.linkedSolution) {
                  const solution = link.linkedSolution;
                  if (
                    solution.themeId &&
                    solution.themeId.toString() === themeId
                  ) {
                    referenceOpinions += `    - ${solution.statement || "N/A"})\n`;
                  }
                }
              }
            } else {
              referenceOpinions += "  関連性の高い解決策: (ありません)\n";
            }
            referenceOpinions += "\n"; // Add space between questions
          }
          referenceOpinions +=
            "---\nこれらの「重要論点」や関連意見も踏まえ、ユーザーとの対話を深めてください。\n";
        }
      } catch (dbError) {
        console.error(
          "Error fetching reference opinions for theme %s:",
          themeId,
          dbError
        );
        // Continue without reference opinions if DB fetch fails
      }
    }
    // --- End Fetch Reference Opinions ---

    // 他の人の意見を起点に始めた対話では、起点の文と反応別の指示を毎回渡す（issue #177）。
    // スレッドには反応のラベルしか保存していないため、渡さないと後続の発言で AI が起点を見失う。
    const activeOrigin = findActiveOrigin(chatThread.messages);
    if (activeOrigin) {
      const activeOriginStatement = await findOriginStatement(
        activeOrigin,
        themeId,
        { acceptedOrigin: true }
      );
      if (activeOriginStatement !== null) {
        referenceOpinions += `\n${buildOriginContext(activeOriginStatement, activeOrigin)}`;
      }
    }

    // --- Call LLM for AI Response ---
    const llmMessages: Array<{
      role: "system" | "user" | "assistant";
      content: string;
    }> = [];

    // --- テーマのパイプライン設定からシステムプロンプトとモデルを解決（変数置換済み） ---
    const { model: chatModel, prompt: systemPrompt } = await resolveStageConfig(
      themeId,
      "chat"
    );

    llmMessages.push({ role: "system", content: systemPrompt });
    // --- End core system prompt ---

    // テーマの参考資料（issue #200, #273）は、システムプロンプトの直後に置く。
    // ターンごとに変わる参考意見より前に置き、プロンプトの先頭部分を固定するため
    const referenceDocuments = await buildReferenceDocumentsContext(themeId);
    if (referenceDocuments.kind === "full_text") {
      llmMessages.push({ role: "system", content: referenceDocuments.message });
    } else if (referenceDocuments.kind === "search") {
      llmMessages.push({
        role: "system",
        content: referenceDocuments.session.message,
      });
    }

    // Add the reference opinions as a system message
    if (referenceOpinions) {
      llmMessages.push({ role: "system", content: referenceOpinions });
    }

    // 話題をテーマの中に留める指示（「テーマを変える」ボタンの意味を含む。issue #264）は、
    // テーマ単位で上書きできるプロンプトとは別に、常に加える。上書きしたプロンプトに書かれていないことがあるため。
    // 参考資料・参考意見で示したテーマと重要論点の中から観点を選ばせるため、それらの後、会話履歴の直前に置く
    if (theme !== null) {
      llmMessages.push({
        role: "system",
        content: buildThemeScopeInstruction(theme.title),
      });
    }

    // 参加者を知らない名前で呼ばせない指示（issue #262）も、同じ理由で、すべてのチャットに常に加える
    llmMessages.push({
      role: "system",
      content: PARTICIPANT_ADDRESS_INSTRUCTION,
    });

    // Add actual chat history
    llmMessages.push(
      ...chatThread.messages.map((msg) => ({
        role: msg.role as "user" | "assistant",
        content: msg.content,
      }))
    );

    // Call the LLM service
    // 検索方式の参考資料（issue #273）では、AI に資料の検索・読み取りのツールを持たせる。
    // ツールの結果（資料の本文）は会話履歴に保存しない（意見の抽出に資料の内容が混ざらないようにするため）
    const aiResponseContent =
      referenceDocuments.kind === "search"
        ? await callLLMWithTools(llmMessages, chatModel, {
            purpose: "chat",
            tools: referenceDocuments.session.tools,
            executeTool: referenceDocuments.session.executeTool,
            maxToolRounds: MAX_REFERENCE_TOOL_ROUNDS,
          })
        : await callLLM(llmMessages, false, chatModel, { purpose: "chat" });

    if (!aiResponseContent) {
      console.error("LLM did not return a response.");
      return res
        .status(500)
        .json({ error: "AI failed to generate a response." });
    }

    // 検索方式では、そのターンでツールが返した段落の引用だけを残し、それ以外のラベルは応答から取り除く
    const finalizedAnswer =
      referenceDocuments.kind === "search"
        ? referenceDocuments.session.finalizeAnswer(aiResponseContent as string)
        : { content: aiResponseContent as string, citations: undefined };

    // Add AI response to the thread
    chatThread.messages.push({
      role: "assistant",
      content: finalizedAnswer.content,
      timestamp: new Date(),
      ...(finalizedAnswer.citations !== undefined && {
        referenceCitations: finalizedAnswer.citations,
      }),
    });
    // --- End LLM Call ---

    // Save the updated thread
    chatThread = await saveThreadOrMergeIntoExisting(chatThread);
    console.log(`Saved chat thread for userId: ${userId} in theme: ${themeId}`);

    // LLM の応答を待つ間に、管理者がテーマを削除していることがある。そのまま残すと、削除したテーマの
    // 会話が DB に残る。テーマの削除は、テーマ本体を消した後にもう一度会話を消すので
    // （services/themeDeletionService.ts）、ここではテーマ本体が無くなった後に保存した会話を消す
    if (await isThemeConfirmedDeleted(themeId)) {
      await ChatThread.deleteOne({ _id: chatThread._id });
      return res.status(404).json({ error: "Theme not found" });
    }

    // --- Trigger asynchronous extraction ---
    setTimeout(() => {
      const job = {
        data: {
          sourceType: "chat",
          sourceOriginId: String(chatThread._id),
          content: undefined,
          metadata: {},
          themeId: themeId,
          messageSentAt,
        },
      };

      processExtraction(job).catch((err) => {
        console.error(
          "[Async Extraction Call] Error for thread %s in theme %s:",
          chatThread._id,
          themeId,
          err
        );
      });
    }, 0);
    // --- End Trigger ---

    // Return the response
    const responsePayload: Record<string, unknown> = {
      response: finalizedAnswer.content,
      threadId: chatThread._id,
      // 検索方式の応答だけ、引用を返す（参加者が送信直後に引用した箇所を開けるようにするため。issue #273）
      ...(finalizedAnswer.citations !== undefined && {
        referenceCitations: finalizedAnswer.citations,
      }),
    };
    if (req.body.userId !== userId) {
      responsePayload.userId = userId;
    }

    res.status(200).json(responsePayload);
  } catch (error) {
    console.error("Error handling new message for theme %s:", themeId, error);
    // LLM の利用上限に到達した場合は、画面側が案内を出せるようエラーコードを付けて返す
    if (error instanceof LlmCreditLimitExceededError) {
      return res.status(503).json({
        error: "AI機能は現在利用できません。",
        code: AI_CREDIT_LIMIT_EXCEEDED_CODE,
      });
    }
    res
      .status(500)
      .json({ error: "Internal server error while processing message." });
  }
};

// Controller function for getting extractions for a specific thread by theme
const getThreadExtractionsByTheme = async (req: Request, res: Response) => {
  const { themeId, threadId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ error: "Invalid theme ID format" });
  }

  if (!threadId) {
    return res.status(400).json({ error: "Thread ID is required." });
  }

  const { userId } = req.query;
  if (typeof userId !== "string" || userId === "") {
    return res.status(400).json({ error: "User ID is required." });
  }

  try {
    // Find the chat thread and populate the extracted problems and solutions
    const chatThread = await ChatThread.findById(threadId)
      .populate("extractedProblemIds")
      .populate("extractedSolutionIds");

    // ほかのテーマのスレッド・他人のスレッドは、無いスレッドと同じ応答にする
    if (!chatThread || !isThreadOfThemeAndUser(chatThread, themeId, userId)) {
      return res.status(404).json({ error: CHAT_THREAD_NOT_FOUND_ERROR });
    }

    // Return the populated problems and solutions
    res.status(200).json({
      problems: chatThread.extractedProblemIds || [],
      solutions: chatThread.extractedSolutionIds || [],
    });
  } catch (error) {
    console.error(
      "Error getting thread extractions for theme %s:",
      themeId,
      error
    );
    if ((error as Error & { name: string }).name === "CastError") {
      return res.status(400).json({ error: "Invalid Thread ID format." });
    }
    res
      .status(500)
      .json({ error: "Internal server error while getting extractions." });
  }
};

/**
 * 管理者がスレッドのメッセージを読む（GET /api/themes/:themeId/chat/admin/threads/:threadId/messages）
 *
 * 注意: 参加者用の getThreadMessagesByTheme と違い、スレッドの持ち主（userId）を確かめない。
 *       必ず protect・admin を通した route だけで使う。
 */
const getAdminThreadMessagesByTheme = async (req: Request, res: Response) => {
  const { themeId, threadId } = req.params;

  if (
    !mongoose.Types.ObjectId.isValid(themeId) ||
    !mongoose.Types.ObjectId.isValid(threadId)
  ) {
    return res.status(400).json({ error: "Invalid theme or thread ID format" });
  }

  try {
    // 別のテーマのスレッドは、存在しないスレッドと同じく扱う
    const chatThread = await ChatThread.findOne({ _id: threadId, themeId });
    if (!chatThread) {
      return res.status(404).json({ error: "Chat thread not found." });
    }

    return res.status(200).json({
      threadId: chatThread._id,
      userId: chatThread.userId,
      themeId: chatThread.themeId,
      messages: chatThread.messages,
    });
  } catch (error) {
    console.error(
      "Error getting thread messages for admin (theme %s):",
      themeId,
      error
    );
    return res
      .status(500)
      .json({ error: "Internal server error while getting thread messages." });
  }
};

// Controller function for getting a thread's messages by theme
const getThreadMessagesByTheme = async (req: Request, res: Response) => {
  const { themeId, threadId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ error: "Invalid theme ID format" });
  }

  if (!threadId) {
    return res.status(400).json({ error: "Thread ID is required." });
  }

  const { userId } = req.query;
  if (typeof userId !== "string" || userId === "") {
    return res.status(400).json({ error: "User ID is required." });
  }

  try {
    // Find the chat thread
    const chatThread = await ChatThread.findById(threadId);

    // ほかのテーマのスレッド・他人のスレッドは、無いスレッドと同じ応答にする
    if (!chatThread || !isThreadOfThemeAndUser(chatThread, themeId, userId)) {
      return res.status(404).json({ error: CHAT_THREAD_NOT_FOUND_ERROR });
    }

    // 文を伏せた論点（Issue #596）での会話は、AI の発言に論点の文が入っていることがあるため返さない。
    // 論点の ID で会話を読む API（getThreadByUserAndQuestion）は、取り下げた論点のすべてで 404 を返す
    if (chatThread.questionId) {
      const question = await SharpQuestion.findById(chatThread.questionId)
        .select("redaction")
        .lean();
      if (question && isQuestionRedacted(question)) {
        return res.status(404).json({ error: "Question not found" });
      }
    }

    // Return the thread's messages
    res.status(200).json({
      threadId: chatThread._id,
      userId: chatThread.userId,
      themeId: chatThread.themeId,
      messages: chatThread.messages || [],
    });
  } catch (error) {
    console.error(
      "Error getting thread messages for theme %s:",
      themeId,
      error
    );
    if ((error as Error & { name: string }).name === "CastError") {
      return res.status(400).json({ error: "Invalid Thread ID format." });
    }
    res
      .status(500)
      .json({ error: "Internal server error while getting thread messages." });
  }
};

// Controller function for getting a thread by user and question
const getThreadByUserAndQuestion = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  const { userId } = req.query;
  const { questionId } = req.query as { questionId?: string };

  // 同じ名前のクエリが2つ以上あると配列になり、そのまま検索に渡すと、どれかに合うスレッドが返る
  if (typeof userId !== "string" || userId === "") {
    return res.status(400).json({ error: "User ID is required" });
  }

  if (!questionId) {
    return res.status(400).json({ error: "Question ID is required" });
  }

  // Validate questionId
  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ error: "Invalid question ID format" });
  }

  try {
    // First, get the question to find the themeId
    const question = await SharpQuestion.findById(questionId);
    // 下書きの論点（issue #272）は参加者に見せていないため、存在しない論点と同じく扱う
    // ルートのガードは URL のテーマの公開状態だけを確かめるため、別のテーマの論点も同じく扱う
    // （ObjectId の16進数は大文字でも同じテーマを指すため、DB の値と同じ小文字にそろえて比べる）
    if (
      !question ||
      !isActiveQuestion(question) ||
      String(question.themeId) !== themeId.toLowerCase()
    ) {
      return res.status(404).json({ error: "Question not found" });
    }

    // Build query object
    const query = {
      userId: userId,
      questionId: questionId,
    };

    const chatThread = await ChatThread.findOne(query);

    // GET ではスレッドを作らない。無ければ threadId: null を返し、最初の送信で作る
    if (!chatThread) {
      return res.status(200).json({
        threadId: null,
        userId: userId,
        themeId: themeId,
        questionId: questionId,
        messages: [],
      });
    }

    return res.status(200).json({
      threadId: chatThread._id,
      userId: chatThread.userId,
      themeId: chatThread.themeId,
      questionId: chatThread.questionId,
      messages: chatThread.messages || [],
    });
  } catch (error) {
    console.error(
      "Error getting thread for user %s and question %s:",
      userId,
      questionId,
      error
    );
    return res.status(500).json({
      error: "Internal server error while getting thread messages.",
    });
  }
};

// Controller function for getting a thread by user and theme (for theme-level chats)
const getThreadByUserAndTheme = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  const { userId } = req.query;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ error: "Invalid theme ID format" });
  }

  if (typeof userId !== "string" || userId === "") {
    return res.status(400).json({ error: "User ID is required" });
  }

  try {
    // For theme-level chats, we don't use questionId
    const query = {
      themeId: themeId,
      userId: userId,
      questionId: null, // Explicitly exclude question-specific threads
    };

    const chatThread = await ChatThread.findOne(query);

    // GET ではスレッドを作らない。無ければ threadId: null を返し、最初の送信で作る
    if (!chatThread) {
      return res.status(200).json({
        threadId: null,
        userId: userId,
        themeId: themeId,
        messages: [],
      });
    }

    return res.status(200).json({
      threadId: chatThread._id,
      userId: chatThread.userId,
      themeId: chatThread.themeId,
      messages: chatThread.messages || [],
    });
  } catch (error) {
    console.error(
      "Error getting thread for user %s and theme %s:",
      userId,
      themeId,
      error
    );
    return res.status(500).json({
      error: "Internal server error while getting thread messages.",
    });
  }
};

/**
 * 管理者用: テーマIDに紐づくチャットスレッド一覧を取得する
 *
 * 目的: 管理者が特定テーマのユーザー会話スレッドを俯瞰・モニタリングするために使用する。
 * 注意: messages 配列全体は返さず、messageCount と lastMessage のみを射影して
 *       パフォーマンスを担保する。認証は protect + admin ミドルウェアで保証済み。
 */
const getAdminThreadsByTheme = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ error: "Invalid theme ID format" });
  }

  // クエリパラメータのパース（デフォルト: page=1, limit=20）
  // NaN になる場合はデフォルト値にフォールバックする
  const rawPage = Number.parseInt((req.query.page as string) || "1", 10);
  const rawLimit = Number.parseInt((req.query.limit as string) || "20", 10);
  const page = Math.max(1, Number.isFinite(rawPage) ? rawPage : 1);
  const limit = Math.max(
    1,
    Math.min(100, Number.isFinite(rawLimit) ? rawLimit : 20)
  );
  const skip = (page - 1) * limit;

  try {
    const themeObjectId = new mongoose.Types.ObjectId(themeId);

    // aggregation pipeline で messages 配列を射影せず、件数と最終メッセージのみ取得
    const [threads, total] = await Promise.all([
      ChatThread.aggregate([
        { $match: { themeId: themeObjectId } },
        {
          $addFields: {
            messageCount: { $size: "$messages" },
            lastMessage: { $arrayElemAt: ["$messages", -1] },
          },
        },
        // メッセージが1件以上のスレッドのみ表示する
        { $match: { messageCount: { $gt: 0 } } },
        {
          // 必要なサマリーフィールドのみを明示的に射影する（messages等の大きなフィールドを除外）
          $project: {
            _id: 1,
            userId: 1,
            themeId: 1,
            questionId: 1,
            sessionId: 1,
            messageCount: 1,
            lastMessage: 1,
            createdAt: 1,
            updatedAt: 1,
          },
        },
        { $sort: { updatedAt: -1 } },
        { $skip: skip },
        { $limit: limit },
      ]),
      ChatThread.aggregate([
        { $match: { themeId: themeObjectId } },
        { $addFields: { messageCount: { $size: "$messages" } } },
        { $match: { messageCount: { $gt: 0 } } },
        { $count: "total" },
      ]).then((result) => result[0]?.total ?? 0),
    ]);

    return res.json({
      threads,
      pagination: {
        total,
        page,
        limit,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error(
      "[getAdminThreadsByTheme] テーマ %s のスレッド一覧取得に失敗:",
      themeId,
      error
    );
    return res
      .status(500)
      .json({ error: "Internal server error while getting admin threads." });
  }
};

export {
  getAdminThreadsByTheme,
  getThreadExtractionsByTheme,
  getAdminThreadMessagesByTheme,
  getThreadMessagesByTheme,
  handleNewMessageByTheme,
  getThreadByUserAndTheme,
  getThreadByUserAndQuestion,
};
