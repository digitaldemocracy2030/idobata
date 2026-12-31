export interface PipelineStageConfig {
  model?: string;
  prompt?: string;
}

export interface PipelineStageDefault {
  id: string;
  name: string;
  description: string;
  defaultModel: string;
  defaultPrompt: string;
  order: number;
}

/**
 * 使われるモデルが決まった場所（Issue #568）
 * theme: テーマで選んだ / system: システム設定 / default: 既定 / unset: 未登録（処理はエラーになる）
 */
export type ModelSource = "theme" | "system" | "default" | "unset";

/** 使われるモデルと、それが決まった場所。未登録なら model は null */
export interface ResolvedModel {
  model: string | null;
  source: ModelSource;
}

/** テーマで使われるモデル（GET /api/themes/:themeId/model-settings） */
export interface ThemeModelSettings {
  /** 処理ごと。inherited は、テーマで選ばなかったときに使われるモデル */
  stages: (ResolvedModel & { id: string; inherited: ResolvedModel })[];
  embedding: ResolvedModel & {
    inherited: ResolvedModel;
    /** テーマで選んだモデルが効く接続先か（OpenRouter だけ） */
    selectableInTheme: boolean;
    /** 作成済みの埋め込みのうち、今の設定で検索・クラスタリングに使えるモデル */
    searchableModels: string[];
    /** 前に埋め込みを作った意見に、今使うモデルと接続先のものが無いか */
    needsRebuild: boolean;
  };
}

/** テーマごとのモデルの状況（GET /api/system-config/theme-models） */
export interface ThemeModelsOverview {
  /** 個別にモデルを選んでいるテーマ */
  customizedThemes: {
    id: string;
    title: string;
    stages: { id: string; name: string; model: string }[];
    embeddingModel: string | null;
  }[];
  /** 埋め込みを作ってあるテーマの数 */
  embeddedThemeCount: number;
  /** 埋め込みの作り直しが必要なテーマと、作り直しに使うモデル（未登録なら null） */
  rebuildThemes: { id: string; title: string; model: string | null }[];
}

/**
 * テーマのライフサイクルステータス
 *
 * 遷移ルール: draft → active ⇄ closed ⇄ archived
 * - draft: 下書き。一般ユーザーには非表示。全フィールド編集可能
 * - active: 公開中。意見募集中。プロンプト編集ロック（緊急修正APIを使用）
 * - closed: 募集終了。チャット不可・閲覧可能。プロンプト編集ロック。active に戻せる
 * - archived: 完全非公開。一般ユーザーはアクセス不可（404）。closed に戻せる
 */
export type ThemeStatus = "draft" | "active" | "closed" | "archived";

/** 生成済みEmbeddingコレクション情報 */
export interface EmbeddingCollectionInfo {
  /** Embeddingモデルのフルパス（例: "openai/text-embedding-3-small"） */
  model: string;
  /** ChromaDB コレクション名 */
  collectionName: string;
  /** 最終生成日時 */
  generatedAt: string;
  /** 生成済みアイテム数 */
  itemCount: number;
}

export interface Theme {
  _id: string;
  title: string;
  description?: string;
  /** 結果の使い道（Issue #638）。参加者に見せる。AI には渡さない */
  resultUsage?: string;
  /** 主催者からの返事（Issue #638）。参加者に見せる。AI には渡さない */
  hostReply?: string;
  /** テーマのライフサイクルステータス。draft: 準備中、active: 公開中、closed: 終了、archived: 非公開 */
  status: ThemeStatus;
  customPrompt?: string;
  tags?: string[];
  pipelineConfig?: Record<string, PipelineStageConfig>;
  /** 埋め込みベクトル生成に使用するモデル。未設定時はデフォルトモデルを使用 */
  embeddingModel?: string;
  /** 重要論点の生成方法（issue #296）。未設定のテーマは LLM 方式で生成する */
  questionGenerationMethod?: QuestionGenerationMethod;
  /** 抽出した意見をいつ参加者に見せるか（Issue #512）。未設定のテーマは、すぐに見せる */
  opinionPublicationMode?: OpinionPublicationMode;
  /** 確認待ちの意見の件数（Issue #512）。テーマ一覧の API だけが返す */
  pendingOpinionCount?: number;
  /** 生成済みEmbeddingコレクション一覧（モデル別） */
  availableEmbeddingCollections?: EmbeddingCollectionInfo[];
  createdAt?: string;
  updatedAt?: string;
}

/**
 * テーマ詳細の API が返す「その他の意見」（issue #147）
 *
 * 注意: バックエンドは材料にした課題の ID を返さないため、要約だけを持つ。
 */
export interface OtherOpinions {
  /** 最新の版を作成した日時（ISO 8601 文字列） */
  createdAt: string;
  /** 趣旨が近い意見をまとめた要約の一覧 */
  groups: { summary: string }[];
}

/**
 * 抽出した意見をいつ参加者に見せるか（Issue #512）
 *
 * - automatic: すぐに見せる（既定）
 * - after_review: 管理者が確かめて公開するまで見せない
 */
export type OpinionPublicationMode = "automatic" | "after_review";

/** 意見の公開の状態（hidden は、管理者が非公開にした。pending は、管理者の確認を待っている。Issue #512） */
export type OpinionVisibility = "public" | "hidden" | "pending";

/** 意見を非公開にする理由の区分（Issue #512）。参加者には、区分ごとの件数だけを見せる */
export type OpinionHidingReason =
  | "personal_info"
  | "defamation"
  | "author_request"
  | "other";

/** 管理者が見る、テーマの意見（課題・解決策）（Issue #512） */
export interface Opinion {
  _id: string;
  type: "problem" | "solution";
  statement: string;
  /** 意見の作成日時（ISO 8601 文字列） */
  createdAt: string;
  /** 文の版。確認待ちの意見を公開するときに送り、読んだ後に文が変わっていないかを確かめてもらう */
  version: number;
  visibility: OpinionVisibility;
  /** いま非公開の意見だけが持つ */
  hiding?: { reason: OpinionHidingReason; hiddenAt: string };
}

/**
 * 作り直すまで参加者に見えない生成物（Issue #512）
 *
 * 非公開にした意見を材料にしたものと、非公開の間に文が変わった意見を元に戻したときの、戻す前に作ったものが当たる。
 */
export interface StaleOutputs {
  /** 公開中の論点ごと。debate: 論点まとめ / report: 市民意見レポート / visual: イラストまとめ */
  staleOutputs: {
    questionId: string;
    questionText: string;
    debate: boolean;
    report: boolean;
    visual: boolean;
  }[];
  /** 「その他の意見」の作り直しが要るか */
  otherOpinionsStale: boolean;
}

/** 確認待ちの意見をまとめて公開する API の応答（Issue #512） */
export interface ApprovedOpinionsResult {
  approvedIds: string[];
  /** 公開しなかった意見。読んだ後に文が変わった、すでに確認待ちでない、のいずれか */
  skippedIds: string[];
}

/** 意見を非公開にする API の応答（Issue #512） */
export type HiddenOpinionResult = Opinion &
  StaleOutputs & {
    /** この意見への反応から始めた対話で抽出した、公開中の意見。同じ内容が残っていることがある */
    derivedOpinions: Opinion[];
  };

/** 意見を元に戻す API の応答（Issue #512）。非公開の間に文が変わっていなければ、作り直しが要るものは無い */
export type RestoredOpinionResult = Opinion & StaleOutputs;

/** 参加者の反応が付いた意見と、その件数（Issue #275） */
export interface OpinionReactionSummary {
  /** 意見の種類（otherOpinion は「その他の意見」の要約） */
  type: "problem" | "solution" | "otherOpinion";
  id: string;
  statement: string;
  /** 意見の作成日時（ISO 8601 文字列） */
  createdAt: string;
  /** 「私もそう思う」の件数。端末ごとに数えたもので、正確な人数ではない */
  agreeCount: number;
  /** 「自分の場合は少し違う」の件数。数え方は agreeCount と同じ */
  differCount: number;
  /** 公開の状態（Issue #512）。「その他の意見」の要約は持たない */
  visibility?: OpinionVisibility;
}

/**
 * テーマ設定の下書き・今の内容の形（タイトル・説明・タグ）（issue #201, #241）
 *
 * AI が作った下書きと、下書きを頼むときに送るフォームの今の内容の両方に使う。
 * 注意: 下書きは返されるだけで保存されていない。管理者が確認してフォームに反映し、「更新」で保存する。
 */
export interface ThemeDraft {
  title: string;
  description: string;
  tags: string[];
}

/**
 * 重要論点の生成方法（issue #296）
 *
 * - llm: 課題の全件をまとめて AI に渡して論点を作る（既定）
 * - clustering: 内容の近い課題のグループごとに論点を作り、もとになった課題を記録する（issue #277）
 */
export type QuestionGenerationMethod = "llm" | "clustering";

export interface UpdateThemePayload {
  title?: string;
  description?: string;
  /** 結果の使い道（Issue #638）。どのステータスでも変更できる */
  resultUsage?: string;
  /** 主催者からの返事（Issue #638）。どのステータスでも変更できる */
  hostReply?: string;
  /** テーマのライフサイクルステータス。許可される遷移は ThemeStatus を参照 */
  status?: ThemeStatus;
  customPrompt?: string;
  tags?: string[];
  pipelineConfig?: Record<string, PipelineStageConfig>;
  /** 埋め込みベクトル生成に使用するモデル。null は、テーマの選択を消す（Issue #568） */
  embeddingModel?: string | null;
  /** 重要論点の生成方法（issue #296）。どのステータスでも変更できる */
  questionGenerationMethod?: QuestionGenerationMethod;
  /** 抽出した意見をいつ参加者に見せるか（Issue #512）。どのステータスでも変更できる */
  opinionPublicationMode?: OpinionPublicationMode;
}

/** パイプライン設定の緊急修正リクエスト */
export interface EmergencyUpdatePipelineConfigPayload {
  stageId: string;
  /** null は、テーマの選択を消してシステム設定に従う（Issue #568） */
  model?: string | null;
  prompt?: string;
  /** 変更理由（必須） */
  reason: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface LoginResponse {
  token: string;
  user: User;
}

export interface UserResponse {
  user: User;
}

export interface CreateUserPayload {
  name: string;
  email: string;
  password: string;
  role?: string;
}

/** 管理者ユーザー一覧（GET /auth/users）の1件。パスワードは含まれない */
export interface AdminUserListItem extends User {
  /** 最終ログイン日時（ISO 8601）。一度もログインしていなければ null */
  lastLogin: string | null;
  /** 作成日時（ISO 8601） */
  createdAt: string;
}

export interface AdminUserListResponse {
  users: AdminUserListItem[];
}

/** 管理者ユーザーの更新内容（PUT /auth/users/:id）。password は変更するときだけ含める */
export interface UpdateUserPayload {
  name: string;
  email: string;
  role: string;
  password?: string;
}

export interface SetupStatusResponse {
  needsSetup: boolean;
}

export interface InitializeAdminResponse {
  message: string;
  user: User;
}

export interface SiteConfig {
  _id: string;
  title: string;
  aboutMessage: string;
  /** 利用者画面の利用にログインを必須にするかどうか */
  requireLogin: boolean;
  /** AI のプロンプトとモデル、その変更履歴を、参加者に見せるかどうか */
  showTransparency: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateSiteConfigPayload {
  title: string;
  aboutMessage: string;
  requireLogin: boolean;
  showTransparency: boolean;
}

/** システム設定レスポンス（APIキーは実値を返さずマスク表示のみ） */
/** OpenRouter の APIキーの利用上限の状態（GET /api/system-config/credit-status） */
export interface CreditStatus {
  /** 利用上限が設定されており、残りが 0 以下なら true */
  creditLimitReached: boolean;
}

/** OpenRouter の上限のリセット周期 */
export type LimitReset = "daily" | "weekly" | "monthly";

/** OpenRouter の APIキーの利用額と上限（GET /api/system-config/usage、金額は USD） */
export interface OpenRouterUsage {
  /** 上限。未設定なら null */
  limitUsd: number | null;
  /** 上限までの残り。上限が未設定なら null */
  limitRemainingUsd: number | null;
  /** 上限のリセット周期。リセットしない、または上限が未設定なら null */
  limitReset: LimitReset | null;
  /** 当月（UTC の暦月）の利用額 */
  usageMonthlyUsd: number;
  /** 次に上限がリセットされる日時（ISO 8601、UTC）。リセットしないなら null */
  nextResetAt: string | null;
}

/** LLM・埋め込みの接続先の種類（Issue #552） */
export type LlmProviderKind =
  | "openrouter"
  | "openai-compatible"
  | "azure-openai";

/** LLM のモデルの段（標準・上位・図表） */
export type LlmModelTier = "standard" | "pro" | "visual";

/** 保存済みの接続先（API キーは実値を返さず、末尾だけを見せる） */
interface SavedConnection {
  kind: LlmProviderKind;
  /** OpenAI 互換・Azure OpenAI の URL。OpenRouter なら null */
  baseUrl: string | null;
  hasApiKey: boolean;
  /** キーを保存しているが復号できない（SYSTEM_CONFIG_ENCRYPTION_KEY が変わったなど）。入れ直してもらう */
  apiKeyUnreadable: boolean;
  /** API キーの末尾（例: "...cdef"）。未登録か復号できなければ null */
  apiKeyMasked: string | null;
}

/** システム設定（GET /api/system-config） */
export interface SystemConfig {
  llm: SavedConnection;
  /** 段ごとのモデル。未登録なら null */
  models: Record<LlmModelTier, string | null>;
  embedding: {
    /** LLM と同じ接続先を使うなら true */
    useLlmConnection: boolean;
    /** 別の接続先の種類。LLM と同じ接続先なら null */
    kind: LlmProviderKind | null;
    baseUrl: string | null;
    hasApiKey: boolean;
    /** キーを保存しているが復号できない */
    apiKeyUnreadable: boolean;
    apiKeyMasked: string | null;
    /** 埋め込みのモデル（OpenRouter では、テーマで選んでいないときに使う）。未登録なら null */
    model: string | null;
  };
  /** 起動時に .env の設定を取り込んだ日時（ISO 8601）。取り込んでいなければ null */
  envImportedAt: string | null;
  /** .env に残っている、使われていない LLM・埋め込みの設定の名前 */
  unusedEnvNames: string[];
}

/** 接続先の入力（API キーを省くと、保存済みのキーを変えない） */
export interface ConnectionPayload {
  kind: LlmProviderKind;
  baseUrl?: string | null;
  apiKey?: string;
}

/** システム設定更新リクエスト（省いた項目は変えない） */
export interface UpdateSystemConfigPayload {
  llm?: ConnectionPayload;
  models?: Partial<Record<LlmModelTier, string | null>>;
  embedding?:
    | { useLlmConnection: true; model?: string | null }
    | ({ useLlmConnection: false; model?: string | null } & ConnectionPayload);
}

/** 接続先のモデルの一覧の取得リクエスト（POST /api/system-config/models） */
export interface ListProviderModelsPayload extends ConnectionPayload {
  target: "llm" | "embedding";
}

/** モデルの情報（OpenRouter だけ） */
export interface ProviderModelDetail {
  name: string;
  /** 100万トークンあたりの単価（米ドル）。分からなければ null */
  inputUsdPerMillionTokens: number | null;
  outputUsdPerMillionTokens: number | null;
  contextLength: number | null;
  /** 提供終了の予定日（YYYY-MM-DD）。決まっていなければ null */
  expirationDate: string | null;
  /** 選択欄の候補に出すか */
  isCandidate: boolean;
}

/** 接続先のモデルの一覧 */
export interface ProviderModels {
  models: string[];
  /** モデルごとの情報（OpenRouter だけ） */
  details?: Record<string, ProviderModelDetail>;
  /** 推奨のモデル（OpenRouter だけ） */
  recommended?: { id: string; usage: string }[];
}

export interface VectorSearchResult {
  id: string;
  text: string;
  createdAt: string;
  updatedAt: string;
  similarity: number;
  /** 公開の状態（Issue #512） */
  visibility: OpinionVisibility;
}

export interface VectorSearchParams {
  queryText: string;
  itemType: "problem" | "solution";
  k?: number;
  /** 使用するEmbeddingモデル。省略時はテーマ設定のモデルを使用 */
  model?: string;
}

export interface ClusteringParams {
  itemType: "problem" | "solution";
  method?: "kmeans" | "hierarchical";
  params?: {
    // For K-Means and optionally Hierarchical
    n_clusters?: number;
    // Specifically for Hierarchical
    distance_threshold?: number;
    // Linkage method could also be added here if needed
    // linkage?: 'ward' | 'complete' | 'average' | 'single';
  };
  /** 使用するEmbeddingモデル。省略時はテーマ設定のモデルを使用 */
  model?: string;
}

// Represents a single item with its assigned cluster ID from the clustering API
export interface ClusteredItem {
  id: string; // ID of the item (e.g., problem ID, solution ID)
  cluster: number; // The index of the cluster this item belongs to
  text?: string; // Optional text content of the item (may not be present depending on API)
  visibility?: OpinionVisibility; // 公開の状態（Issue #512）
}

// Define the hierarchical node structure (matches backend enrichment)
export interface HierarchicalClusterNode {
  is_leaf: boolean;
  count: number;
  // For leaf nodes
  id?: string;
  text?: string;
  visibility?: OpinionVisibility; // 公開の状態（Issue #512）
  // For internal nodes
  children?: HierarchicalClusterNode[];
  // Optional: distance if provided by backend
  // distance?: number;
}

// Represents the overall result from the clustering API
export interface ClusteringResult {
  // clusters can now be an array (kmeans) or a single root node object (hierarchical), or null if empty
  clusters: ClusteredItem[] | HierarchicalClusterNode | null;
  message?: string; // Optional message from backend
}

/** 論点まとめの最新の結果の要約 */
export interface DebateAnalysisSummary {
  /** 対立軸・合意点・対立点が1つも無いか */
  isEmpty: boolean;
  /** まとめの材料にした意見（課題と解決策）の数 */
  opinionCount: number;
  createdAt: string;
}

export interface Question {
  _id: string;
  themeId: string;
  questionText: string;
  tagLine?: string;
  tags?: string[];
  /**
   * 公開状態（issue #272）。下書きは参加者に表示されない。取り下げた論点は、参加者に読むだけの形で表示される。
   * 注意: 下書きの仕組みより前に生成した論点は持たず、公開中として扱う
   */
  status?: "draft" | "published" | "withdrawn";
  /** 取り下げの記録（issue #272）。取り下げた論点だけが持つ */
  withdrawal?: QuestionWithdrawal;
  /** 文を伏せた記録（Issue #596）。restoredAt があれば、いまは伏せていない */
  redaction?: QuestionRedaction;
  createdAt: string;
  updatedAt: string;
}

/** 散布図のクラスタから作った論点の、いまの状態（issue #301） */
type ClusterMapQuestion =
  /** 下限に届かず、論点にしなかった */
  | { kind: "none" }
  /** 論点を作ったが、その後に破棄された */
  | { kind: "deleted" }
  | {
      kind: "exists";
      id: string;
      questionText: string;
      /** 論点の見出し。まとまりの表題として使う。見出しを持たない論点では null（issue #277） */
      tagLine: string | null;
      status: NonNullable<Question["status"]>;
    };

/**
 * クラスタの立場の判定の結果の要約（issue #277）
 *
 * form は論点の形。contested は争点提示型（立場が分かれている）、directional は方向型（分かれていない）。
 * 件数は、立場を判定した意見（課題と、クラスタに割り当てた解決策）の数。
 */
export interface ClusterMapStance {
  form: "contested" | "directional";
  /** 争点になる具体的な案。無ければ null */
  proposal: string | null;
  supportCount: number;
  concernCount: number;
  neutralCount: number;
}

/** 散布図の1つのクラスタ（issue #301） */
export interface ClusterMapCluster {
  label: number;
  problemCount: number;
  writerCount: number;
  question: ClusterMapQuestion;
  /** 立場の判定の結果。論点の候補にならなかったクラスタ・判定を加える前の記録では null（issue #277） */
  stance: ClusterMapStance | null;
}

/**
 * クラスタリング方式で重要論点を作ったときの、意見の散布図（issue #301）
 *
 * 注意: 座標はクラスタ分けに使った UMAP の座標で、縦横の軸そのものに意味は無い（近いほど内容が近い）。
 */
export interface QuestionClusterMap {
  createdAt: string;
  embeddingModel: string;
  /** 論点にする下限（意見の件数） */
  threshold: { kind: "opinions"; min: number };
  clusters: ClusterMapCluster[];
  /** text は課題文の最初の1文、visibility は課題の公開の状態（Issue #512）。どちらも、削除された課題では null */
  points: {
    x: number;
    y: number;
    label: number;
    text: string | null;
    visibility: OpinionVisibility | null;
  }[];
}

/** 重要論点の取り下げの記録（issue #272） */
interface QuestionWithdrawal {
  /** 管理者が書いた取り下げの理由（参加者にも表示される） */
  reason: string;
  /** 取り下げた日時（ISO 8601 形式） */
  withdrawnAt: string;
  /** 取り下げた管理者の ID。テーマのインポートで取り込んだ論点では持たない */
  withdrawnBy?: string;
}

/** 取り下げた重要論点の文を伏せた記録（Issue #596）。管理者の ID は、インポートで取り込んだ論点では持たない */
interface QuestionRedaction {
  /** 管理者が書いた、伏せた理由（参加者にも表示される） */
  reason: string;
  /** 伏せた日時（ISO 8601 形式） */
  redactedAt: string;
  redactedBy?: string;
  /** 元に戻した日時（ISO 8601 形式） */
  restoredAt?: string;
  restoredBy?: string;
}

/** 下書きをまとめて公開するときの、公開中の論点の扱い（add: 残して追加する / replace: 取り下げて入れ替える） */
export type DraftPublicationMode = "add" | "replace";

/** 下書きのセットのまとめての公開 API の応答（issue #293） */
export interface DraftQuestionsPublicationResponse {
  message: string;
  /** 公開した下書きの数 */
  publishedCount: number;
  /** まとめて取り下げた公開中の論点の数 */
  withdrawnCount: number;
}

/** 下書きのセットのまとめての破棄 API の応答（issue #293） */
export interface DraftQuestionsDiscardResponse {
  message: string;
  /** 破棄した下書きの数 */
  discardedCount: number;
}

/** 重要論点の作り直し API の応答（issue #293） */
export interface QuestionRegenerationResponse {
  message: string;
  /** 今回保存した論点の数 */
  savedCount: number;
  /** 新しい論点に置き換えた（削除した）古い下書きの数 */
  replacedDraftCount: number;
}

export interface Problem {
  _id: string;
  statement: string;
  themeId: string;
  sourceType: string;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionWithProblems extends Question {
  relatedProblems?: Problem[];
}

/** テーマインポートの件数統計 */
export interface ImportCounts {
  chatThreads: number;
  importedItems: number;
  problems: number;
  solutions: number;
  sharpQuestions: number;
  pipelineConfigChangeLogs: number;
  policyDrafts: number;
  digestDrafts: number;
  debateAnalyses: number;
  questionVisualReports: number;
  questionLinks: number;
  reportExamples: number;
  likes: number;
  /** 「その他の意見」の版の数 */
  otherOpinions: number;
  /** テーマの参考資料の数（issue #200） */
  themeDocuments: number;
}

/** テーマの参考資料の形式（issue #200） */
export type ThemeDocumentFileType = "pdf" | "docx" | "txt" | "md";

/** 参考資料のソースガイド（LLM が生成し、管理者が編集できる要約と主なトピック） */
export interface ThemeDocumentSourceGuide {
  summary: string;
  topics: string[];
}

/**
 * ソースガイドの生成の状態
 * - none: まだ生成していない（準備中のテーマで登録した資料・インポートした資料など）
 * - generating: 生成中
 * - ready: 生成済み（参加者に公開している）
 * - failed: 生成に失敗した
 * - stale: 準備中のテーマで本文を編集したため、ソースガイドが本文と食い違っている（参加者には公開しない。issue #273）
 */
export type ThemeDocumentSourceGuideStatus =
  | "none"
  | "generating"
  | "ready"
  | "failed"
  | "stale";

/** ソースガイドを作るときの LLM の呼び出しの見積もり（日本語の1文字を1トークンと置いた目安。issue #273） */
export interface SourceGuideGenerationEstimate {
  /** LLM の呼び出し回数 */
  llmCalls: number;
  /** 入力のトークン数の目安 */
  inputTokens: number;
  /** 出力のトークン数の目安 */
  outputTokens: number;
}

/** テーマの参考資料（抽出したテキスト、または管理者が編集したテキストを持つ） */
export interface ThemeDocument {
  _id: string;
  fileName: string;
  fileType: ThemeDocumentFileType;
  text: string;
  /** テキストの文字数 */
  charCount: number;
  sourceGuide: ThemeDocumentSourceGuide | null;
  sourceGuideStatus: ThemeDocumentSourceGuideStatus;
  /** ソースガイドを作るときの LLM の呼び出しの見積もり */
  sourceGuideEstimate: SourceGuideGenerationEstimate;
  createdAt: string;
  updatedAt: string;
}

/** ソースガイドの編集の内容（意見募集中のテーマでは reason が必須） */
export interface UpdateThemeDocumentSourceGuidePayload
  extends ThemeDocumentSourceGuide {
  reason?: string;
}

/** テーマの参考資料の一覧 */
export interface ThemeDocumentList {
  documents: ThemeDocument[];
  /** 登録済みの資料のテキストの合計文字数 */
  totalChars: number;
  /** テーマに登録できる合計文字数の上限 */
  maxTotalChars: number;
  /** ソースガイドの作成に使うモデル（テーマのパイプライン設定の source_guide ステージ） */
  sourceGuideModel: string;
}

/** ソースガイドの一括作成を受け付けた後の、テーマの参考資料 */
export interface ThemeDocumentSourceGuideGeneration {
  documents: ThemeDocument[];
}

/** 参考資料のテキスト編集の内容（意見募集中のテーマでは reason が必須） */
export interface UpdateThemeDocumentPayload {
  text: string;
  reason?: string;
}

/** テーマインポート結果 */
export interface ThemeImportStats {
  themeId: string;
  themeTitle: string;
  counts: ImportCounts;
}

/** チャットメッセージ */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: string;
}

/** スレッド一覧のサマリー項目（管理者用） */
export interface ChatThreadSummary {
  _id: string;
  userId: string;
  themeId: string;
  /** テーマレベルのスレッドでは null が返る場合がある */
  questionId?: string | null;
  messageCount: number;
  /** メッセージ数0件のスレッドはAPIで除外されるため常に存在する */
  lastMessage: ChatMessage;
  createdAt: string;
  updatedAt: string;
}

/** ページネーション情報 */
export interface PaginationInfo {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/** スレッド一覧APIレスポンス（管理者用） */
export interface ChatThreadListResponse {
  threads: ChatThreadSummary[];
  pagination: PaginationInfo;
}

/** スレッド詳細APIレスポンス */
export interface ChatThreadDetail {
  threadId: string;
  userId: string;
  themeId: string;
  messages: ChatMessage[];
}
