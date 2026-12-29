/**
 * idobata-idea-discussion-backend 共通型定義
 *
 * 目的: バックエンド全体で使用するMongooseドキュメント・API応答・サブ型を一元管理する。
 * 注意: 各interfaceは対応する.jsモデルのスキーマを正として定義している。
 *       .js版スキーマを変更した場合はこのファイルも合わせて更新すること。
 */

import { Document, Types } from "mongoose";
import type { Model } from "mongoose";
import type { AdminUserRole } from "../constants/adminUserRoles.js";
import type { LikeTargetType } from "../constants/likeTargetTypes.js";
import type { LlmProviderKind } from "../constants/llmProviders.js";
import type { OpinionPublicationMode } from "../constants/opinionPublicationModes.js";
import type {
  OpinionHidingReason,
  OpinionVisibility,
} from "../constants/opinionVisibility.js";
import type { QuestionGenerationMethod } from "../constants/questionGenerationMethods.js";
import type {
  THEME_DOCUMENT_CHANGE_ACTIONS,
  THEME_DOCUMENT_SOURCE_GUIDE_STATUSES,
  ThemeDocumentFileType,
} from "../constants/themeDocuments.js";
import type { QuestionForm, StanceLabel } from "../services/clusterStance.js";

/** Mongooseの timestamps: true オプションで自動付与されるフィールド */
export interface BaseDocument extends Document {
  createdAt: Date;
  updatedAt: Date;
}

// =====================
// Theme
// =====================

/** Theme.pipelineConfig の各エントリ型 */
export interface IPipelineStageConfig {
  model?: string;
  prompt?: string;
}

/** 生成済みEmbeddingコレクション情報 */
export interface IEmbeddingCollection {
  /** Embeddingモデルのフルパス（例: "openai/text-embedding-3-small"） */
  model: string;
  /** ChromaDB コレクション名（例: "{themeId}_openai_text-embedding-3-small"） */
  collectionName: string;
  /** 最終生成日時 */
  generatedAt: Date;
  /** 生成済みアイテム数 */
  itemCount: number;
}

/** テーマモデル（draft/active/closed/archived のライフサイクルを管理） */
export interface ITheme extends BaseDocument {
  title: string;
  description?: string;
  /** 結果の使い道（主催者の約束、Issue #638）。AI には渡さない */
  resultUsage?: string;
  /** 結果の使い道の文が最後に変わった日時。欄が空なら null */
  resultUsageUpdatedAt?: Date | null;
  /** 主催者からの返事（Issue #638）。AI には渡さない */
  hostReply?: string;
  /** 主催者からの返事の文が最後に変わった日時。欄が空なら null */
  hostReplyUpdatedAt?: Date | null;
  status: "draft" | "active" | "closed" | "archived";
  tags: string[];
  customPrompt?: string;
  /** 透明性表示フラグ。null の場合は SiteConfig の設定に従う */
  showTransparency: boolean | null;
  /** 重要論点のセットの操作中の印（操作を始めた時刻）。null は操作中でない（issue #293） */
  questionSetLockedAt?: Date | null;
  /** クラスタリング結果 Map<stageId, Object> */
  clusteringResults: Map<string, object>;
  /** パイプラインステージ別設定 Map<stageId, IPipelineStageConfig> */
  pipelineConfig: Map<string, IPipelineStageConfig>;
  /** 埋め込みベクトル生成に使用するモデル。未設定時は DEFAULT_EMBEDDING_MODEL を使用 */
  embeddingModel?: string;
  /** 重要論点の生成方法（issue #296）。未設定時は DEFAULT_QUESTION_GENERATION_METHOD を使用 */
  questionGenerationMethod?: QuestionGenerationMethod;
  /** 抽出した意見をいつ参加者に見せるか（Issue #512）。未設定時は automatic として扱う */
  opinionPublicationMode?: OpinionPublicationMode;
  /** 生成済みEmbeddingコレクション一覧（モデル別） */
  availableEmbeddingCollections: IEmbeddingCollection[];
}

// =====================
// SharpQuestion
// =====================

/** 重要論点モデル */
/** 重要論点の取り下げの記録（issue #272） */
export interface IQuestionWithdrawal {
  /** 管理者が書いた取り下げの理由（参加者にも表示する） */
  reason: string;
  /** 取り下げた日時 */
  withdrawnAt: Date;
  /**
   * 取り下げた管理者（AdminUser の ID）。参加者には表示しない。
   * 注意: テーマのインポートで取り込んだ論点では、インポート先で再現できないため持たない
   */
  withdrawnBy?: Types.ObjectId;
}

/**
 * 取り下げた重要論点の文を伏せた記録（Issue #596）
 *
 * 注意: 元に戻しても記録は消さず、戻した日時と管理者を足す。restoredAt を持つ記録は、いまは伏せていない。
 *       もう一度伏せると、新しい記録で置き換える
 */
export interface IQuestionRedaction {
  /** 管理者が書いた、伏せた理由（参加者にも表示する） */
  reason: string;
  /** 伏せた日時 */
  redactedAt: Date;
  /** 伏せた管理者（AdminUser の ID）。参加者には表示しない。インポートで取り込んだ論点では持たない */
  redactedBy?: Types.ObjectId;
  /** 元に戻した日時 */
  restoredAt?: Date;
  /** 元に戻した管理者（AdminUser の ID）。インポートで取り込んだ論点では持たない */
  restoredBy?: Types.ObjectId;
}

export interface ISharpQuestion extends BaseDocument {
  questionText: string;
  /**
   * 公開の状態（issue #272）。draft は参加者に見せない。
   * 状態を持たない既存の論点は公開中として扱う（constants/questionStatuses.ts）
   */
  status?: "draft" | "published" | "withdrawn";
  /** 下書きの削除を始めた日時（issue #272）。この印がある論点は公開できない */
  deletionStartedAt?: Date;
  /** 取り下げの記録（issue #272）。status が withdrawn の論点だけが持つ */
  withdrawal?: IQuestionWithdrawal;
  /** 文を伏せた記録（Issue #596）。いま伏せているかは isQuestionRedacted で判定する */
  redaction?: IQuestionRedaction;
  tagLine?: string;
  tags: string[];
  sourceProblemIds: Types.ObjectId[];
  themeId: Types.ObjectId;
  clusteringResults: Map<string, object>;
}

// =====================
// Problem
// =====================

/**
 * 課題・解決策を、管理者が非公開にした記録（Issue #512）
 *
 * 注意: 元に戻しても記録は消さず、戻した日時と管理者を足す。もう一度非公開にすると、新しい記録で置き換える
 */
interface IOpinionHiding {
  /** 理由の区分（参加者には、区分ごとの件数だけを表示する） */
  reason: OpinionHidingReason;
  /** 非公開にした日時 */
  hiddenAt: Date;
  /** 非公開にした管理者（AdminUser の ID）。インポートで取り込んだ意見では持たない */
  hiddenBy?: Types.ObjectId;
  /** 元に戻した日時 */
  restoredAt?: Date;
  /** 元に戻した管理者（AdminUser の ID）。インポートで取り込んだ意見では持たない */
  restoredBy?: Types.ObjectId;
  /**
   * 非公開にしたときの、文の版（version）。元に戻すときに、非公開の間に文が変わったかを確かめるために使う。
   * この項目を加える前に非公開にした意見には無い（変わったかが分からないため、変わったものとして扱う）
   */
  hiddenVersion?: number;
}

/** 課題モデル */
export interface IProblem extends BaseDocument {
  statement: string;
  sourceOriginId: Types.ObjectId;
  sourceType: string;
  originalSnippets: string[];
  sourceMetadata: object;
  version: number;
  themeId: Types.ObjectId;
  embeddingGeneratedCollections: string[];
  /** 他の人の意見を起点に始めた対話から抽出した場合の、起点の意見への参照（issue #177） */
  originOpinion?: IOpinionOriginRef;
  /** 公開の状態（Issue #512）。持たない既存の意見は公開として扱う（constants/opinionVisibility.ts） */
  visibility?: OpinionVisibility;
  /** 管理者が非公開にした記録（Issue #512）。いま非公開かは visibility で判定する */
  hiding?: IOpinionHiding;
  /**
   * この日時までに作った生成物は、この意見のいまと違う文を材料にしている（services/opinionOutputs.ts）。
   * 非公開の間に文が変わった意見を、元に戻したときに記録する。もう一度非公開にしても消さない
   */
  outputsStaleBefore?: Date;
}

// =====================
// Solution
// =====================

/** 解決策モデル */
export interface ISolution extends BaseDocument {
  statement: string;
  sourceOriginId: Types.ObjectId;
  sourceType: string;
  originalSnippets: string[];
  sourceMetadata: object;
  version: number;
  themeId: Types.ObjectId;
  embeddingGeneratedCollections: string[];
  /** 他の人の意見を起点に始めた対話から抽出した場合の、起点の意見への参照（issue #177） */
  originOpinion?: IOpinionOriginRef;
  /** 公開の状態（Issue #512）。持たない既存の意見は公開として扱う（constants/opinionVisibility.ts） */
  visibility?: OpinionVisibility;
  /** 管理者が非公開にした記録（Issue #512）。いま非公開かは visibility で判定する */
  hiding?: IOpinionHiding;
  /**
   * この日時までに作った生成物は、この意見のいまと違う文を材料にしている（services/opinionOutputs.ts）。
   * 非公開の間に文が変わった意見を、元に戻したときに記録する。もう一度非公開にしても消さない
   */
  outputsStaleBefore?: Date;
}

// =====================
// ChatThread
// =====================

/**
 * 対話の起点にできる他の人の意見の種類（issue #177）
 *
 * - problem / solution: 個々の参加者の課題・解決策（原文）
 * - question: 重要論点の文（複数の参加者の意見から作った問い）
 * - otherOpinion: 「その他の意見」のグループの要約（複数の参加者の意見をまとめたもの）。id はグループの ID
 */
export const OPINION_ORIGIN_TYPES = [
  "problem",
  "solution",
  "question",
  "otherOpinion",
] as const;
export type OpinionOriginType = (typeof OPINION_ORIGIN_TYPES)[number];

/**
 * 起点の意見への反応の種類
 *
 * - agree: 「私もそう思う」（他の人の意見への反応）
 * - differ: 「自分の場合は少し違う」（他の人の意見への反応）
 * - amend: 「この意見を直す・足す」（参加者自身の課題・解決策への反応。issue #186）
 */
export const OPINION_REACTIONS = ["agree", "differ", "amend"] as const;
export type OpinionReaction = (typeof OPINION_REACTIONS)[number];

/** 起点にした意見への参照（課題・解決策に保存する。集計で重複を扱うために使う） */
export interface IOpinionOriginRef {
  type: OpinionOriginType;
  id: Types.ObjectId;
}

/** 参加者の発言に記録する起点（どの意見に、どう反応して始めたか） */
export interface IChatMessageOrigin extends IOpinionOriginRef {
  reaction: OpinionReaction;
}

/**
 * AI の発言が根拠にした参考資料の段落（引用、issue #273）
 *
 * 注意: 段落番号は、textRevision の版の本文を段落に分けたときの番号である。
 *       資料の本文が編集されて版が変わったら、この段落番号を新しい本文に当てはめないこと
 */
export interface IChatMessageReferenceCitation {
  /** 発言の中のラベル（角括弧を除いたもの。例: 資料1-段落12） */
  label: string;
  documentId: string;
  fileName: string;
  textRevision: number;
  paragraphIndex: number;
}

/** チャットメッセージのサブドキュメント型 */
export interface IChatMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
  /** 他の人の意見を起点に始めた発言の場合だけ設定する（issue #177） */
  origin?: IChatMessageOrigin;
  /** 検索方式の参考資料を使ったターンの、AI の発言の引用。それ以外の発言では設定しない（issue #273） */
  referenceCitations?: IChatMessageReferenceCitation[];
}

/** チャットスレッドモデル */
export interface IChatThread extends BaseDocument {
  userId: string;
  messages: IChatMessage[];
  extractedProblemIds: Types.ObjectId[];
  extractedSolutionIds: Types.ObjectId[];
  themeId: Types.ObjectId;
  questionId?: Types.ObjectId;
  /** 一時的なセッション識別子（オプション） */
  sessionId?: string;
}

// =====================
// User
// =====================

/** ユーザーモデル */
export interface IUser extends BaseDocument {
  userId: string;
  displayName: string | null;
  profileImagePath: string | null;
}

// =====================
// AdminUser
// =====================

/** AdminUser インスタンスメソッド型 */
export interface IAdminUserMethods {
  comparePassword(candidatePassword: string): Promise<boolean>;
}

/** 管理者ユーザーモデル */
export interface IAdminUser extends BaseDocument {
  name: string;
  email: string;
  password: string;
  role: AdminUserRole;
  googleId: string | null;
  lastLogin: Date | null;
}

/** AdminUser の Model 型（メソッド付き） */
export type IAdminUserModel = Model<IAdminUser, object, IAdminUserMethods>;

// =====================
// SiteConfig
// =====================

/** サイト設定モデル */
export interface ISiteConfig extends BaseDocument {
  title: string;
  aboutMessage?: string;
  showTransparency: boolean;
  /** 利用者画面の利用にログインを必須にするかどうか */
  requireLogin: boolean;
}

// =====================
// SystemConfig
// =====================

/** システム設定モデル（APIキーなどの機密情報を管理する） */
export interface ISystemConfig extends BaseDocument {
  /**
   * 暗号化された LLM の接続先の API キー（hex 文字列）
   * 注意: 名前は以前の版（OpenRouter に固定だった版）のまま。llmProvider が OpenRouter 以外なら、その接続先のキー
   */
  openrouterApiKey?: string;
  /** AES-256-GCMの初期化ベクトル（hex文字列） */
  openrouterApiKeyIv?: string;
  /** AES-256-GCMの認証タグ（hex文字列） */
  openrouterApiKeyTag?: string;
  /** LLM の接続先の種類。無ければ OpenRouter（以前の版で保存した設定） */
  llmProvider?: LlmProviderKind;
  /** LLM の接続先の URL（OpenAI 互換・Azure OpenAI のとき） */
  llmBaseUrl?: string;
  /** 段ごとのモデル名（Azure OpenAI ならデプロイ名）。無い段はステージの既定（OpenRouter のときだけ） */
  llmModelStandard?: string;
  llmModelPro?: string;
  llmModelVisual?: string;
  /** 埋め込みに LLM と別の接続先を使うか */
  embeddingUseSeparateConnection?: boolean;
  /** 埋め込みの別の接続先の種類・URL・暗号化した API キー */
  embeddingProvider?: LlmProviderKind;
  embeddingBaseUrl?: string;
  embeddingApiKey?: string;
  embeddingApiKeyIv?: string;
  embeddingApiKeyTag?: string;
  /** 埋め込みのモデル名。OpenRouter 以外の接続先では必須 */
  embeddingModel?: string;
  /** 起動時に .env の LLM・埋め込みの設定を取り込んだ日時（Issue #552。1回だけ取り込む） */
  envImportedAt?: Date;
}

// =====================
// ImportedItem
// =====================

/** インポートアイテムモデル（スキーマに timestamps が無く、updatedAt は保存されない） */
export interface IImportedItem extends Document {
  createdAt: Date;
  sourceType: string;
  content: string;
  metadata?: object;
  status: "pending" | "processing" | "completed" | "failed";
  extractedProblemIds: Types.ObjectId[];
  extractedSolutionIds: Types.ObjectId[];
  themeId: Types.ObjectId;
  processedAt?: Date;
  errorMessage?: string;
}

// =====================
// Like
// =====================

/** いいねモデル */
export interface ILike extends BaseDocument {
  userId: string;
  targetId: Types.ObjectId;
  targetType: LikeTargetType;
}

// =====================
// QuestionLink
// =====================

/** 重要論点とアイテムの関連付けモデル */
export interface IQuestionLink extends BaseDocument {
  questionId: Types.ObjectId;
  linkedItemId: Types.ObjectId;
  linkedItemType: "problem" | "solution";
  linkedItemTypeModel: "Problem" | "Solution";
  linkType: "prompts_question" | "answers_question";
  relevanceScore?: number;
  rationale?: string;
}

// =====================
// DebateAnalysis
// =====================

/** 議論の軸オプション型 */
export interface IDebateAxisOption {
  label: string;
  description: string;
}

/** 議論の軸型 */
export interface IDebateAxis {
  title: string;
  options: IDebateAxisOption[];
}

/** 議論分析モデル */
export interface IDebateAnalysis extends BaseDocument {
  questionId: Types.ObjectId;
  questionText: string;
  axes: IDebateAxis[];
  agreementPoints: string[];
  disagreementPoints: string[];
  sourceProblemIds: Types.ObjectId[];
  sourceSolutionIds: Types.ObjectId[];
  version: number;
}

// =====================
// DigestDraft
// =====================

/** ダイジェストドラフトモデル */
export interface IDigestDraft extends BaseDocument {
  questionId: Types.ObjectId;
  policyDraftId: Types.ObjectId;
  title: string;
  content: string;
  sourceProblemIds: Types.ObjectId[];
  sourceSolutionIds: Types.ObjectId[];
  version: number;
}

// =====================
// PolicyDraft
// =====================

/** 政策ドラフトモデル */
export interface IPolicyDraft extends BaseDocument {
  questionId: Types.ObjectId;
  title: string;
  content: string;
  sourceProblemIds: Types.ObjectId[];
  sourceSolutionIds: Types.ObjectId[];
  version: number;
}

// =====================
// ReportExample
// =====================

/** レポートサンプルのissueアイテム型 */
export interface IReportIssue {
  title: string;
  description: string;
}

/** レポートサンプルモデル */
export interface IReportExample extends BaseDocument {
  questionId: Types.ObjectId;
  introduction: string;
  issues: IReportIssue[];
  /** 材料にした課題・解決策の ID（Issue #512）。記録を加える前に作ったレポートでは空 */
  sourceProblemIds: Types.ObjectId[];
  sourceSolutionIds: Types.ObjectId[];
  version: number;
}

// =====================
// OtherOpinions
// =====================

/** 「その他の意見」の1グループ（趣旨が近い意見をまとめた要約） */
export interface IOtherOpinionGroup {
  /** サブドキュメントの ID。保存時に Mongoose が付ける（要約を起点にした対話から参照する。issue #177） */
  _id: Types.ObjectId;
  summary: string;
  /** 要約の材料にした課題の ID（画面では使わないため参加者・管理者に返さない） */
  problemIds: Types.ObjectId[];
  /** 要約の材料にした解決策の ID（同上）。解決策を材料に加える前の版（v2.0.0 まで）には無い */
  solutionIds?: Types.ObjectId[];
}

/** 重要論点に拾われなかった意見を、テーマごとにまとめたもの（issue #147） */
export interface IOtherOpinions extends BaseDocument {
  themeId: Types.ObjectId;
  groups: IOtherOpinionGroup[];
  /**
   * 各グループの problemIds・solutionIds に、要約の材料をすべて記録したか（Issue #512）。
   * 注意: v2.0.0 までの版には無い。2つのグループに入った意見を、前のグループにだけ記録しているため、
   *       材料は services/otherOpinionSources.ts で読む
   */
  recordsAllSources?: boolean;
  /**
   * LLM に渡した課題・解決策の ID のすべて。どのグループにも入らなかった意見も含む。
   * 注意: この項目を加える前の版には無い。LLM は渡された意見をすべて読んで要約を書くため、
   *       LLM の返した ID から作るグループごとの記録（problemIds・solutionIds）は、要約の中身とずれることがある。
   *       材料は services/otherOpinionSources.ts で読む
   */
  sourceProblemIds?: Types.ObjectId[];
  sourceSolutionIds?: Types.ObjectId[];
  version: number;
}

/** 散布図の意見の点（issue #301） */
interface IQuestionClusterMapPoint {
  problemId: Types.ObjectId;
  x: number;
  y: number;
  /** 属するクラスタの label */
  label: number;
}

/** クラスタの立場の判定の結果（issue #277） */
interface IQuestionClusterMapStance {
  /** 争点になる具体的な案。無ければ null */
  proposal: string | null;
  /** 論点の形（争点提示型・方向型） */
  form: QuestionForm;
  /** 立場を判定した意見（課題を重心に近い順に並べ、そのあとに割り当てた解決策） */
  items: {
    itemId: Types.ObjectId;
    itemType: "problem" | "solution";
    stance: StanceLabel;
  }[];
}

/** 散布図のクラスタ（issue #301） */
interface IQuestionClusterMapCluster {
  label: number;
  problemCount: number;
  writerCount: number;
  /** このクラスタから作った論点。下限に届かず論点にしなかったクラスタは null */
  questionId: Types.ObjectId | null;
  /**
   * 立場の判定の結果。論点の候補にならなかったクラスタは null。
   * 立場の判定を加える前（issue #277）の記録には無い
   */
  stance?: IQuestionClusterMapStance | null;
}

/** クラスタリング方式で重要論点を作ったときの、意見の散布図の記録（issue #301） */
export interface IQuestionClusterMap extends BaseDocument {
  themeId: Types.ObjectId;
  embeddingModel: string;
  seed: number;
  /** 論点にする下限（意見の件数） */
  threshold: { kind: "opinions"; min: number };
  /** 立場の判定に使ったモデル（ステージ cluster_stance）。立場の判定を加える前（issue #277）の記録には無い */
  stanceModel?: string | null;
  points: IQuestionClusterMapPoint[];
  clusters: IQuestionClusterMapCluster[];
}

// =====================
// QuestionVisualReport
// =====================

/** 重要論点ビジュアルレポートモデル */
export interface IQuestionVisualReport extends BaseDocument {
  questionId: Types.ObjectId;
  questionText: string;
  overallAnalysis: string;
  sourceProblemIds: Types.ObjectId[];
  sourceSolutionIds: Types.ObjectId[];
  version: number;
}

// =====================
// PipelineConfigChangeLog
// =====================

/** パイプライン設定変更ログモデル */
export interface IPipelineConfigChangeLog extends BaseDocument {
  themeId: Types.ObjectId;
  stageId: string;
  /**
   * システム設定からの変更なら "system"（モデルの欄は、実際に使うモデル。未登録なら持たない）。
   * 緊急修正では持たない（モデルの欄は、テーマで選んだモデル。選んでいなければ持たない）
   */
  origin?: "system";
  previousModel?: string;
  previousPrompt?: string;
  newModel?: string;
  newPrompt?: string;
  reason: string;
  changedBy?: Types.ObjectId;
  changedAt: Date;
}

// =====================
// ThemeDocument（テーマの参考資料。issue #200）
// =====================

/** 参考資料のソースガイド（LLM が生成し、管理者が編集できる要約と主なトピック） */
export interface ThemeDocumentSourceGuide {
  summary: string;
  topics: string[];
}

/**
 * ソースガイドの生成の状態
 * - none: まだ生成していない（準備中のテーマで登録した資料・インポートした資料など）
 * - generating: 生成中
 * - ready: 生成済み（参加者に公開する）
 * - failed: 生成に失敗した
 * - stale: 準備中のテーマで本文を編集したため、ソースガイドが本文と食い違っている。
 *          管理者の確認用に古いソースガイドを残すが、参加者には公開しない（issue #273）
 */
export type ThemeDocumentSourceGuideStatus =
  (typeof THEME_DOCUMENT_SOURCE_GUIDE_STATUSES)[number];

/** テーマの参考資料モデル。原本は保存せず、抽出（または管理者が編集）したテキストだけを持つ */
export interface IThemeDocument extends BaseDocument {
  themeId: Types.ObjectId;
  fileName: string;
  fileType: ThemeDocumentFileType;
  text: string;
  sourceGuide: ThemeDocumentSourceGuide | null;
  sourceGuideStatus: ThemeDocumentSourceGuideStatus;
  /**
   * ソースガイドの版。生成の開始・テキストの編集・ソースガイドの編集のたびに1つ進める。
   * 生成の結果・編集・取り消しは、読んだ（書いた）版のままの資料にだけ書き込む（同時の操作で上書きしないため）
   */
  sourceGuideRevision: number;
  /**
   * 本文の版（issue #273）。本文が変わるたび（編集と、変更履歴の保存に失敗したときの取り消し）に1つ進める。
   * AI が引用した箇所（段落番号）が、どの本文に対するものかを見分けるために使う
   */
  textRevision: number;
  createdBy?: Types.ObjectId;
}

/** 参考資料の変更の種類 */
export type ThemeDocumentChangeAction =
  (typeof THEME_DOCUMENT_CHANGE_ACTIONS)[number];

/** 公開中テーマの参考資料の変更履歴モデル */
export interface IThemeDocumentChangeLog extends BaseDocument {
  themeId: Types.ObjectId;
  documentId: Types.ObjectId;
  action: ThemeDocumentChangeAction;
  fileName: string;
  previousText?: string;
  newText?: string;
  reason: string;
  changedBy?: Types.ObjectId;
  changedAt: Date;
}

// =====================
// API応答型
// =====================

/** 汎用API応答型 */
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

/** ページネーション付きAPI応答型 */
export interface PaginatedResponse<T> extends ApiResponse<T[]> {
  total: number;
  page: number;
  limit: number;
}

/** いいね操作の応答型 */
export interface LikeResponse {
  liked: boolean;
  count: number;
}
