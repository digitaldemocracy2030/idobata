/**
 * テーマコントローラー
 *
 * 目的: テーマの CRUD 操作および緊急パイプライン設定修正・デフォルトプロンプト取得APIを提供する。
 * 注意: ステータス遷移は draft → active ⇄ closed ⇄ archived。closed は active に、archived は closed に戻せる。
 *       draft/active のテーマはプロンプト変更をロックし、緊急修正APIを使用する。
 */

import type { Request, Response } from "express";
import mongoose from "mongoose";
import { DEFAULT_CHAT_SYSTEM_PROMPT } from "../constants/defaultPrompts.js";
import { shownOpinionCondition } from "../constants/opinionVisibility.js";
import { PIPELINE_STAGES } from "../constants/pipelineStages.js";
import { relevantQuestionLinkCondition } from "../constants/questionLinkRelevance.js";
import {
  activeQuestionCondition,
  isActiveQuestion,
  isQuestionRedacted,
  omitQuestionMaterials,
  toParticipantRedaction,
  toParticipantWithdrawal,
} from "../constants/questionStatuses.js";
import { currentSourceGuideStatus } from "../constants/themeDocuments.js";
import {
  type ThemeStatus,
  isHiddenFromParticipants,
} from "../constants/themeStatuses.js";
import ChatThread from "../models/ChatThread.js";
import Like from "../models/Like.js";
import OtherOpinions from "../models/OtherOpinions.js";
import PipelineConfigChangeLog from "../models/PipelineConfigChangeLog.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import ThemeDocument from "../models/ThemeDocument.js";
import { describeThemeModels } from "../services/modelSettingsService.js";
import {
  countPendingOpinions,
  notifyOpinionsChanged,
} from "../services/opinionReviewService.js";
import {
  countHiddenOpinions,
  findOpinionIdsBlockingOutput,
  findOpinionIdsNotShown,
} from "../services/opinionVisibilityService.js";
import {
  findGroupSourceIds,
  findVersionSourceIds,
} from "../services/otherOpinionSources.js";
import { loadOwnThreadIds, toPublicOpinion } from "../services/ownOpinions.js";
import { deleteThemeWithRelatedData } from "../services/themeDeletionService.js";
import type { ThemeDocumentSourceGuideStatus } from "../types/index.js";
import { buildHostMessageChanges } from "../utils/hostMessages.js";
import { parseThemeInput } from "../utils/parseThemeInput.js";

/** MongoDB の一意制約違反のエラーコード */
const DUPLICATE_KEY_ERROR_CODE = 11000;

/** タイトルが別のテーマと重なったときに返す文。管理者が入力し直せるよう理由を伝える */
const DUPLICATE_THEME_TITLE_MESSAGE =
  "同じタイトルのテーマがあります。別のタイトルを入力してください。";

/** 値が MongoDB の一意制約違反のエラーかを判定する */
const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === DUPLICATE_KEY_ERROR_CODE;

/**
 * テーマの最新の「その他の意見」を、画面に返す形で取得する（issue #147）
 *
 * 目的: テーマ詳細で、重要論点に拾われなかった意見の要約を参加者・管理者に届ける。
 * 注意: 材料にした課題・解決策の ID は、画面で使わないため返さない。
 *       非公開にした意見（Issue #512）や、非公開の間に文が変わってから元に戻した意見を材料にした要約は、
 *       元の文が残りうるため、作り直すまで返さない。LLM に渡した意見を記録した版では、1件でも当たれば、
 *       すべての要約を返さない（services/otherOpinionSources.ts）
 * @returns 最新の版の作成日時と要約の一覧。まだ生成されていなければ null
 */
const findLatestOtherOpinions = async (themeId: string) => {
  const latest = await OtherOpinions.findOne({ themeId })
    .sort({ version: -1 })
    .lean();
  if (!latest) {
    return null;
  }
  const blockingIds = await findOpinionIdsBlockingOutput(
    findVersionSourceIds(latest),
    latest.createdAt
  );
  return {
    createdAt: latest.createdAt,
    // グループの ID は、参加者が要約を起点に対話を始めるときに送るため返す（issue #177）。材料の意見の ID は返さない
    groups: latest.groups
      .filter(
        (group) =>
          !findGroupSourceIds(latest, group).some((id) =>
            blockingIds.has(String(id))
          )
      )
      .map(({ _id, summary }) => ({ _id, summary })),
  };
};

/**
 * 許可されたステータス遷移マップ
 * draft → active ⇄ closed ⇄ archived の遷移を許可。
 * 公開後は draft に戻せない（過去の議論と整合性が取れなくなるため）。
 * closed は active に戻せる（意見の受け付けを再開するため。v1.0 の「新規コメントを無効化」を外す操作にあたる）。
 * archived は closed に戻せる（再公開のため）。
 */
const ALLOWED_STATUS_TRANSITIONS: Record<string, string[]> = {
  draft: ["active"],
  active: ["closed"],
  closed: ["active", "archived"],
  archived: ["closed"],
};

/** 公開を止めるときに示す、ソースガイドの状態の言い方 */
const SOURCE_GUIDE_STATUS_LABELS: Record<
  ThemeDocumentSourceGuideStatus,
  string
> = {
  none: "未作成",
  generating: "作成中",
  ready: "作成済み",
  failed: "作成に失敗",
  stale: "本文の編集後に未更新",
};

/**
 * テーマを公開する前に、参考資料のソースガイドがすべて生成済みかを確かめる（issue #273）
 *
 * 目的: 準備中のテーマでは資料の添付・編集でソースガイドを自動では作らないため、作り忘れたまま
 *       公開して、参加者に資料の概要が表示されない・チャットの AI に概要が渡らない状態を防ぐ。
 *       公開時に自動で作らないのは、長い資料では数分かかり公開が待たされるため。
 *
 * @returns 公開できればnull、できなければ管理者に示すメッセージ
 */
const describeSourceGuidesNotReady = async (
  themeId: string
): Promise<string | null> => {
  const notReady = await ThemeDocument.find({
    themeId,
    sourceGuideStatus: { $ne: "ready" },
  })
    .sort({ createdAt: 1 })
    .select("fileName sourceGuideStatus updatedAt")
    .lean();
  if (notReady.length === 0) {
    return null;
  }
  const list = notReady
    .map(
      (doc) =>
        `${doc.fileName}（${SOURCE_GUIDE_STATUS_LABELS[currentSourceGuideStatus(doc)]}）`
    )
    .join("、");
  return `参考資料のソースガイドが作成されていないため、公開できません。参考資料の欄でソースガイドを作成してから公開してください: ${list}`;
};

/**
 * 参加者に返すテーマから、AI のモデルとプロンプトの設定を取り除く
 *
 * 参加者への公開は、テーマ・サイトの「透明性」の設定（showTransparency）に従う
 * GET /api/themes/:themeId/transparency だけで行う。ここで返すと、非公開の設定でも読めてしまうため
 */
const toParticipantTheme = (theme: { toJSON: () => object }): object => {
  const {
    pipelineConfig: _pipelineConfig,
    customPrompt: _customPrompt,
    // クラスタ分けの結果には、非公開にした意見（Issue #512）の ID も入っている。参加者の画面では使っていない
    clusteringResults: _clusteringResults,
    ...rest
  } = theme.toJSON() as Record<string, unknown>;
  return rest;
};

export const getAllThemes = async (req: Request, res: Response) => {
  try {
    // 管理者かつ includeInactive=true の場合のみ全テーマ取得、それ以外は公開中・終了済みのみ
    const isAdmin = req.user?.role === "admin";
    const filter =
      isAdmin && req.query.includeInactive === "true"
        ? {}
        : { status: { $in: ["active", "closed"] satisfies ThemeStatus[] } };
    const themes = await Theme.find(filter).sort({ createdAt: -1 });

    // 全テーマIDを抽出し、集計クエリで件数を一括取得（2N+1 → 3クエリに最適化）
    const themeIds = themes.map((t) => t._id);
    const [questionAgg, threadAgg] = await Promise.all([
      SharpQuestion.aggregate([
        {
          // 論点の数は参加者の画面だけが表示するため、テーマのページと同じく
          // 下書き・取り下げた論点（issue #272）を数えない（管理者が参加者の画面を開いた場合も同じ）
          $match: {
            themeId: { $in: themeIds },
            ...activeQuestionCondition,
          },
        },
        { $group: { _id: "$themeId", count: { $sum: 1 } } },
      ]),
      ChatThread.aggregate([
        { $match: { themeId: { $in: themeIds } } },
        { $group: { _id: "$themeId", count: { $sum: 1 } } },
      ]),
    ]);

    const questionCountMap = new Map(
      questionAgg.map((x) => [String(x._id), x.count])
    );
    const threadCountMap = new Map(
      threadAgg.map((x) => [String(x._id), x.count])
    );

    // 確認待ちの意見の件数（Issue #512）は、管理画面の一覧にだけ返す
    const pendingCounts =
      isAdmin && req.query.includeInactive === "true"
        ? await countPendingOpinions(themeIds)
        : null;

    const enhancedThemes = themes.map((theme) => {
      const key = String(theme._id);
      return {
        _id: theme._id,
        title: theme.title,
        description: theme.description || "",
        status: theme.status,
        tags: theme.tags || [],
        createdAt: theme.createdAt,
        keyQuestionCount: questionCountMap.get(key) ?? 0,
        commentCount: threadCountMap.get(key) ?? 0,
        ...(pendingCounts
          ? { pendingOpinionCount: pendingCounts.get(key) ?? 0 }
          : {}),
      };
    });

    return res.status(200).json(enhancedThemes);
  } catch (error) {
    console.error("Error fetching all themes:", error);
    return res.status(500).json({
      message: "Error fetching themes",
      error: (error as Error).message,
    });
  }
};

export const getThemeById = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    const theme = await Theme.findById(themeId);
    if (!theme) {
      return res.status(404).json({ message: "Theme not found" });
    }

    // 非管理者は draft/archived テーマにアクセス不可
    const isAdmin = req.user?.role === "admin";
    if (!isAdmin && isHiddenFromParticipants(theme.status)) {
      return res.status(404).json({ message: "Theme not found" });
    }

    return res.status(200).json(isAdmin ? theme : toParticipantTheme(theme));
  } catch (error) {
    console.error("Error fetching theme %s:", themeId, error);
    return res.status(500).json({
      message: "Error fetching theme",
      error: (error as Error).message,
    });
  }
};

export const createTheme = async (req: Request, res: Response) => {
  // リクエストボディは型を検証してから使う（未検証の値を DB に渡さないため。issue #149）
  const parsedInput = parseThemeInput(req.body);
  if (parsedInput.isErr()) {
    return res.status(400).json({ message: parsedInput.error });
  }
  const {
    title,
    description,
    status,
    customPrompt,
    tags,
    pipelineConfig,
    embeddingModel,
    questionGenerationMethod,
    opinionPublicationMode,
  } = parsedInput.value;

  if (!title) {
    return res.status(400).json({ message: "Title is required" });
  }

  try {
    const theme = new Theme({
      title,
      description,
      ...buildHostMessageChanges(parsedInput.value, {}, new Date()),
      status: status || "draft",
      customPrompt,
      tags: tags || [],
      pipelineConfig: pipelineConfig || {},
      embeddingModel: embeddingModel ?? undefined,
      questionGenerationMethod,
      opinionPublicationMode,
    });

    const savedTheme = await theme.save();
    return res.status(201).json(savedTheme);
  } catch (error) {
    // タイトルは一意。管理者がタイトルを入力して作るため、重なったときは入力し直せる理由を返す
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ message: DUPLICATE_THEME_TITLE_MESSAGE });
    }
    console.error("Error creating theme:", error);
    return res.status(500).json({
      message: "Error creating theme",
      error: (error as Error).message,
    });
  }
};

export const updateTheme = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  // リクエストボディは型を検証してから使う（未検証の値を更新クエリに入れないため。issue #149）
  const parsedInput = parseThemeInput(req.body);
  if (parsedInput.isErr()) {
    return res.status(400).json({ message: parsedInput.error });
  }
  const {
    title,
    description,
    status,
    customPrompt,
    tags,
    pipelineConfig,
    embeddingModel,
    questionGenerationMethod,
    opinionPublicationMode,
  } = parsedInput.value;

  try {
    const theme = await Theme.findById(themeId);
    if (!theme) {
      return res.status(404).json({ message: "Theme not found" });
    }

    // 設定ロック制御: active/closed/archived（draft 以外）のテーマはプロンプトを変更不可
    // ロック中は pipelineConfig/customPrompt を更新対象から除外する（エラーは返さない）
    // 理由: 管理画面は formData 全体を送信するため、フィールドの存在だけでは拒否できない。
    //       UI 上ですでに編集不可を表示しており、意図的な変更には緊急修正API を使用する。
    const isDraftOnlySettingLocked = theme.status !== "draft";

    // ステータス遷移バリデーション
    if (status !== undefined && status !== theme.status) {
      const allowedNext = ALLOWED_STATUS_TRANSITIONS[theme.status] || [];
      if (!allowedNext.includes(status)) {
        return res.status(400).json({
          message: `ステータスの遷移 "${theme.status}" → "${status}" は許可されていません。`,
        });
      }
    }

    if (status === "active" && theme.status === "draft") {
      const notReadyMessage = await describeSourceGuidesNotReady(themeId);
      if (notReadyMessage !== null) {
        return res.status(409).json({ message: notReadyMessage });
      }
    }

    const updateFields: Record<string, unknown> = {
      title: title || theme.title,
      description: description !== undefined ? description : theme.description,
      status: status !== undefined ? status : theme.status,
      tags: tags !== undefined ? tags : theme.tags,
      // 結果の使い道と主催者からの返事（Issue #638）は、公開中・終了後にも直せる
      ...buildHostMessageChanges(parsedInput.value, theme, new Date()),
    };
    // 埋め込みモデル（issue #291）は、意見募集中・終了後に変えられる。
    // 効くのは管理者向けの検索・クラスタ表示と重要論点の生成だけで、参加者の画面や投稿には影響しないため
    if (embeddingModel !== undefined) {
      if (embeddingModel === null) {
        // テーマの選択を消し、既定の決め方に戻す（Issue #568）
        updateFields.$unset = { embeddingModel: "" };
      } else {
        updateFields.embeddingModel = embeddingModel;
      }
    }
    // 重要論点の生成方法（issue #296）も、意見募集中・終了後に変えられる。
    // 効くのは管理者が重要論点を作り直すときだけで、公開中の論点や参加者の画面には影響しないため
    if (questionGenerationMethod !== undefined) {
      updateFields.questionGenerationMethod = questionGenerationMethod;
    }

    // 抽出した意見の公開のしかた（Issue #512）は、意見募集中にも変えられる。
    // 会の途中で問題のある意見が出たときに、確かめてから公開するように切り替えるため
    if (opinionPublicationMode !== undefined) {
      updateFields.opinionPublicationMode = opinionPublicationMode;
    }

    // ロック中（draft 以外）は pipelineConfig/customPrompt を更新対象から除外する
    if (!isDraftOnlySettingLocked) {
      if (customPrompt !== undefined) {
        updateFields.customPrompt = customPrompt;
      }
      if (pipelineConfig !== undefined) {
        updateFields.pipelineConfig = pipelineConfig;
      }
    }

    const updatedTheme = await Theme.findByIdAndUpdate(themeId, updateFields, {
      returnDocument: "after",
      runValidators: true,
    });

    // 参加者の画面は「管理者が確かめてから載ります」と案内している。公開のしかたを変えたら、
    // 開いたままの画面が古い案内のまま書いてもらうことの無いよう、読み直してもらう（Issue #512）
    if (
      opinionPublicationMode !== undefined &&
      opinionPublicationMode !== (theme.opinionPublicationMode ?? "automatic")
    ) {
      notifyOpinionsChanged(String(theme._id));
    }

    return res.status(200).json(updatedTheme);
  } catch (error) {
    // 別のテーマと同じタイトルに変えようとした（本家 PR #537 と同じ不具合。作成と同じく 409 で返す）
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ message: DUPLICATE_THEME_TITLE_MESSAGE });
    }
    console.error("Error updating theme %s:", themeId, error);
    return res.status(500).json({
      message: "Error updating theme",
      error: (error as Error).message,
    });
  }
};

export const deleteTheme = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  // 環境変数からテーマ削除機能の有効/無効を取得
  // 設定がない場合やfalseの場合は、テーマの削除機能は無効
  const allowDeleteTheme = process.env.ALLOW_DELETE_THEME === "true";

  // テーマ削除機能が無効の場合は400エラーを返す
  if (!allowDeleteTheme) {
    return res.status(400).json({
      message:
        "Theme deletion is disabled. Set ALLOW_DELETE_THEME=true to enable this feature.",
    });
  }

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    const theme = await Theme.findById(themeId);
    if (!theme) {
      return res.status(404).json({ message: "Theme not found" });
    }

    // テーマ本体だけでなく、参加者のチャット・課題などもすべて削除する
    await deleteThemeWithRelatedData(themeId);
    return res.status(200).json({ message: "Theme deleted successfully" });
  } catch (error) {
    console.error("Error deleting theme %s:", themeId, error);
    return res.status(500).json({
      message: "Error deleting theme",
      error: (error as Error).message,
    });
  }
};

export const getThemeDetail = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    // テーマの基本情報を取得
    const theme = await Theme.findById(themeId);
    if (!theme) {
      return res.status(404).json({ message: "Theme not found" });
    }

    // 非管理者は draft/archived テーマにアクセス不可
    const isAdmin = req.user?.role === "admin";
    if (!isAdmin && isHiddenFromParticipants(theme.status)) {
      return res.status(404).json({ message: "Theme not found" });
    }

    // キークエスチョンを取得（関連数でJSソートするためDBソートは行わない）
    // 下書き・取り下げた論点（issue #272）は重要論点に含めない（管理者が参加者の画面を見る場合も同じ）
    const themeQuestions = await SharpQuestion.find({ themeId });
    const keyQuestions = themeQuestions.filter(isActiveQuestion);

    // 取り下げた論点は、論点の文・理由・日時だけを別に返す（issue #272, #593）。
    // 文を伏せた論点（Issue #596）は、文と見出しの代わりに、伏せた理由と日時を返す
    const withdrawnQuestions = themeQuestions.flatMap((question) =>
      question.status === "withdrawn" && question.withdrawal
        ? [
            {
              _id: question._id,
              ...(question.redaction && isQuestionRedacted(question)
                ? { redaction: toParticipantRedaction(question.redaction) }
                : {
                    tagLine: question.tagLine,
                    questionText: question.questionText,
                  }),
              withdrawal: toParticipantWithdrawal(question.withdrawal),
            },
          ]
        : []
    );

    // リクエストした参加者自身の意見に isMine を付けるため、参加者のスレッドを集める（issue #177）
    // .lean() のプレーンオブジェクトはモデルの toJSON を通らないため、toPublicOpinion で抽出元のスレッドIDを取り除く
    const ownThreadIds = await loadOwnThreadIds(req.query.userId, themeId);

    // 非公開にした意見（Issue #512）は、一覧・件数・並び順のどれにも含めず、件数と理由の区分だけを別に返す
    // （管理者が参加者の画面を見る場合も同じ）
    const opinionIdsNotShown = await findOpinionIdsNotShown([themeId]);

    // 課題（問題点）を取得：新しい順で返す
    const issues = (
      await Problem.find({ themeId, ...shownOpinionCondition })
        .sort({ createdAt: -1 })
        .lean()
    ).map((problem) => toPublicOpinion(problem, ownThreadIds));

    // 解決策を取得：新しい順で返す
    const solutions = (
      await Solution.find({ themeId, ...shownOpinionCondition })
        .sort({ createdAt: -1 })
        .lean()
    ).map((solution) => toPublicOpinion(solution, ownThreadIds));

    // 各キークエスチョンに関連する課題と解決策の数を計算
    const keyQuestionsWithCounts = await Promise.all(
      keyQuestions.map(async (question) => {
        const questionId = question._id;

        // このキークエスチョンに関連する課題数を取得
        const issueCount = await QuestionLink.countDocuments({
          questionId,
          linkedItemType: "problem",
          linkedItemId: { $nin: opinionIdsNotShown },
          ...relevantQuestionLinkCondition,
        });

        // このキークエスチョンに関連する解決策数を取得
        const solutionCount = await QuestionLink.countDocuments({
          questionId,
          linkedItemType: "solution",
          linkedItemId: { $nin: opinionIdsNotShown },
          ...relevantQuestionLinkCondition,
        });

        const voteCount = await Like.countDocuments({
          targetId: question._id,
          targetType: "question",
        });

        return {
          ...omitQuestionMaterials(question.toObject()),
          issueCount,
          solutionCount,
          voteCount,
        };
      })
    );

    // 重要論点を関連する課題数＋解決策数の多い順にソート（元配列を変更しないようコピーしてからソート）
    const sortedKeyQuestions = [...keyQuestionsWithCounts].sort(
      (a, b) =>
        b.issueCount + b.solutionCount - (a.issueCount + a.solutionCount)
    );

    const otherOpinions = await findLatestOtherOpinions(themeId);

    // 最適化されたレスポンスを返す
    res.status(200).json({
      theme: isAdmin ? theme : toParticipantTheme(theme),
      keyQuestions: sortedKeyQuestions,
      withdrawnQuestions,
      issues,
      solutions,
      otherOpinions,
      hiddenOpinions: await countHiddenOpinions(themeId),
    });
  } catch (error) {
    console.error("Error fetching theme detail:", error);
    res
      .status(500)
      .json({ message: "Server error", error: (error as Error).message });
  }
};

/**
 * 公開中テーマのパイプライン設定を緊急修正する
 *
 * 目的: status=active の場合のみ使用可能。変更理由を必須とし、
 *       変更前後の差分を PipelineConfigChangeLog に記録する。
 * 注意: 通常の updateTheme ではプロンプト変更がロックされているため、
 *       緊急修正が必要な場合はこのエンドポイントを使用する。
 *       変更履歴を残せない入力（文字列でない理由など）は、テーマを書き換える前に断る。
 *       model に null を送ると、テーマの選択を消してシステム設定に従う状態に戻す（Issue #568）。
 */
export const emergencyUpdatePipelineConfig = async (
  req: Request,
  res: Response
) => {
  const { themeId } = req.params;
  const { stageId, model, prompt, reason } = req.body;

  // 理由は、空でない文字列で受け取る。配列やオブジェクトを通すと、テーマを書き換えた後の
  // 変更履歴の保存だけが失敗し、プロンプトは変わったのに履歴が残らなくなる
  if (typeof reason !== "string" || !reason.trim()) {
    return res.status(400).json({
      message: "緊急修正の理由（reason）は必須です。文字列で指定してください。",
    });
  }

  if (!stageId) {
    return res.status(400).json({ message: "stageId は必須です。" });
  }

  // model と prompt も、文字列（model は null も可）だけを受け取る
  if (prompt !== undefined && typeof prompt !== "string") {
    return res
      .status(400)
      .json({ message: "prompt は文字列で指定してください。" });
  }
  if (model !== undefined && model !== null && typeof model !== "string") {
    return res
      .status(400)
      .json({ message: "model は文字列か null で指定してください。" });
  }

  // model と prompt の少なくとも一方は必須
  if (model === undefined && prompt === undefined) {
    return res.status(400).json({
      message: "model または prompt の少なくとも一方を指定してください。",
    });
  }

  // 空のモデルは実行時にエラーになるので断る。選択を消すときは null を送る
  if (typeof model === "string" && !model.trim()) {
    return res.status(400).json({
      message:
        "model は空にできません。システム設定に従うときは null を指定してください。",
    });
  }

  // stageId が有効なパイプラインステージか検証する
  const validStage = PIPELINE_STAGES.find((s) => s.id === stageId);
  if (!validStage) {
    return res.status(400).json({
      message: `stageId "${stageId}" は有効なパイプラインステージではありません。`,
    });
  }

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    const theme = await Theme.findById(themeId);
    if (!theme) {
      return res.status(404).json({ message: "Theme not found" });
    }

    // 緊急修正は active のテーマのみ使用可能
    if (theme.status !== "active") {
      return res.status(400).json({
        message: "緊急修正APIは status=active のテーマのみ使用できます。",
      });
    }

    // 変更前の設定を取得
    const currentStageConfig = theme.pipelineConfig?.get(stageId) || {};

    // no-op チェック: 少なくとも一方に実際の変更があること。
    // 変更のない緊急修正は透明性ログを汚染するため拒否する。
    // null は「テーマで選ばない」。保存する形（欄を持たない）にそろえてから比べる
    const newModel =
      (model === undefined ? currentStageConfig.model : model) ?? undefined;
    const modelChanged = newModel !== (currentStageConfig.model ?? undefined);
    const promptChanged =
      prompt !== undefined && prompt !== currentStageConfig.prompt;
    if (!modelChanged && !promptChanged) {
      return res.status(400).json({
        message:
          "指定された model または prompt が現在の値と同一です。実際に変更がある場合のみ緊急修正を実行してください。",
      });
    }

    const newPrompt = prompt !== undefined ? prompt : currentStageConfig.prompt;

    // 対象 stageId のみを原子的に更新する（$set で特定パスのみ更新）
    // 理由: pipelineConfig 全体を再保存すると並行した緊急修正で他ステージの変更が失われる
    // 注意: Theme 更新を先に行い、成功後に変更ログを記録する。
    //       逆順にするとテーマ更新失敗時に stale なログが残るリスクがある。
    const updatedTheme = await Theme.findByIdAndUpdate(
      themeId,
      {
        $set: {
          [`pipelineConfig.${stageId}`]: { model: newModel, prompt: newPrompt },
        },
      },
      { returnDocument: "after" }
    );

    if (!updatedTheme) {
      return res.status(404).json({
        message: "テーマの更新に失敗しました。テーマが見つかりません。",
      });
    }

    // 変更ログを記録（Theme 更新成功後に保存して stale ログを防ぐ）
    const changeLog = new PipelineConfigChangeLog({
      themeId: theme._id,
      stageId,
      previousModel: currentStageConfig.model,
      previousPrompt: currentStageConfig.prompt,
      newModel,
      newPrompt,
      reason,
      changedBy: req.user?.id,
    });
    await changeLog.save();

    return res.status(200).json(updatedTheme);
  } catch (error) {
    console.error(
      "Error in emergencyUpdatePipelineConfig for theme %s:",
      themeId,
      error
    );
    return res.status(500).json({
      message: "Error updating pipeline config",
      error: (error as Error).message,
    });
  }
};

/**
 * AIチャットのデフォルトシステムプロンプトを返す
 *
 * 目的: admin画面がテーマ新規作成時にデフォルトプロンプトを表示するために使用する。
 * 注意: このエンドポイントはadmin認証が必要（ルート設定で制御）。
 */
export const getDefaultPrompt = (req: Request, res: Response) => {
  res.status(200).json({ defaultPrompt: DEFAULT_CHAT_SYSTEM_PROMPT });
};

/**
 * テーマで使われるモデルと、それがどこで決まったかを返す（Issue #568）
 *
 * GET /api/themes/:themeId/model-settings
 * 注意: このエンドポイントは admin 認証が必要（ルート設定で制御）。
 */
export const getThemeModelSettings = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }
  try {
    const theme = await Theme.findById(themeId);
    if (!theme) {
      return res.status(404).json({ message: "Theme not found" });
    }
    return res.status(200).json(await describeThemeModels(theme));
  } catch (error) {
    console.error("Error fetching model settings for %s:", themeId, error);
    return res.status(500).json({ message: "Error fetching model settings" });
  }
};

/**
 * 全パイプラインステージのデフォルト設定を返す
 *
 * 目的: admin画面がパイプライン設定UIでデフォルト値を表示するために使用する。
 * 注意: このエンドポイントはadmin認証が必要（ルート設定で制御）。
 */
export const getPipelineDefaults = (req: Request, res: Response) => {
  res.status(200).json({ stages: PIPELINE_STAGES });
};
