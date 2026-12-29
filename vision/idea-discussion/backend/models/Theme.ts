/**
 * テーマモデル
 *
 * 目的: いどばたビジョンのテーマ（議題）を管理する。
 *       status フィールド（draft/active/closed/archived）でライフサイクルを管理する。
 *       - draft: 準備中。全フィールド編集可能。ユーザーからは非表示
 *       - active: 意見募集中。pipelineConfig/customPrompt の通常編集不可
 *       - closed: 募集終了。チャット不可・閲覧可能。プロンプト完全ロック。active に戻せる
 *       - archived: 完全非公開。一般ユーザーからはアクセス不可（404）。closed に戻せる
 * 注意: status が唯一の真実の源。isActive/disableNewComment は廃止済み。
 *       一度 active になったテーマは draft に戻せない（過去の議論と整合性が取れなくなるため）。
 */

import mongoose from "mongoose";
import { OPINION_PUBLICATION_MODES } from "../constants/opinionPublicationModes.js";
import { ALLOWED_EMBEDDING_MODELS } from "../constants/pipelineStages.js";
import { QUESTION_GENERATION_METHODS } from "../constants/questionGenerationMethods.js";
import { THEME_STATUSES } from "../constants/themeStatuses.js";
import type { IPipelineStageConfig, ITheme } from "../types/index.js";

const pipelineStageConfigSchema = new mongoose.Schema<IPipelineStageConfig>(
  {
    model: { type: String, required: false },
    prompt: { type: String, required: false },
  },
  { _id: false }
);

const themeSchema = new mongoose.Schema<ITheme>(
  {
    title: {
      type: String,
      required: true,
      unique: true,
    },
    description: {
      type: String,
      required: false,
    },
    // 結果の使い道の約束と、終わった後の主催者からの返事（Issue #638）。どちらも任意で、どのステータスでも直せる。
    // 参加者に見せる文で、AI のプロンプトには入れない。日時は、文が変わったときだけ更新する（utils/hostMessages.ts）
    resultUsage: { type: String, required: false },
    resultUsageUpdatedAt: { type: Date, required: false },
    hostReply: { type: String, required: false },
    hostReplyUpdatedAt: { type: Date, required: false },
    // テーマのライフサイクルステータス（唯一の真実の源）
    // draft → active ⇄ closed ⇄ archived（draft への逆遷移は不可）
    status: {
      type: String,
      enum: THEME_STATUSES,
      default: "draft",
    },
    tags: {
      type: [{ type: String, trim: true, maxlength: 50 }],
      default: [],
    },
    customPrompt: {
      type: String,
      required: false,
    },
    // 透明性表示のON/OFFフラグ。nullの場合はSiteConfigの設定に従う
    showTransparency: {
      type: Boolean,
      default: null,
    },
    // 重要論点のセットの操作中の印（操作を始めた時刻、issue #293）。null は操作中でない。
    // 作り直し・まとめての公開・まとめての破棄を同時に走らせないために使う。期限を過ぎた印は無いものとして扱う
    // （services/questionSetService.ts）
    questionSetLockedAt: {
      type: Date,
      default: null,
    },
    clusteringResults: {
      type: Map,
      of: Object,
      default: {},
    },
    // パイプラインステージ別のモデル/プロンプト設定
    // Map<stageId, { model?, prompt? }> 形式。未設定のステージはエントリなし
    pipelineConfig: {
      type: Map,
      of: pipelineStageConfigSchema,
      default: {},
    },
    // 埋め込みベクトル生成に使用するモデル。未設定時は DEFAULT_EMBEDDING_MODEL を使用
    embeddingModel: {
      type: String,
      required: false,
      enum: {
        values: ALLOWED_EMBEDDING_MODELS,
        message: `embeddingModel は次のいずれかを指定してください: ${ALLOWED_EMBEDDING_MODELS.join(", ")}`,
      },
    },
    // 重要論点の生成方法（issue #296）。未設定時は DEFAULT_QUESTION_GENERATION_METHOD を使用
    questionGenerationMethod: {
      type: String,
      required: false,
      enum: {
        values: QUESTION_GENERATION_METHODS,
        message: `questionGenerationMethod は次のいずれかを指定してください: ${QUESTION_GENERATION_METHODS.join(", ")}`,
      },
    },
    // 抽出した意見をいつ参加者に見せるか（Issue #512）。未設定時は automatic（すぐに見せる）として扱う
    opinionPublicationMode: {
      type: String,
      required: false,
      enum: OPINION_PUBLICATION_MODES,
    },
    // モデル別に生成済みの ChromaDB コレクション情報
    availableEmbeddingCollections: {
      type: [
        {
          model: { type: String, required: true },
          collectionName: { type: String, required: true },
          generatedAt: { type: Date, required: true },
          itemCount: { type: Number, required: true },
          _id: false,
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);

const Theme = mongoose.model<ITheme>("Theme", themeSchema);

export default Theme;
