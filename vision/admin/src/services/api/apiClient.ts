import { type Result, err, ok } from "neverthrow";
import { ApiError, ApiErrorType } from "./apiError";
import type {
  AdminUserListResponse,
  ApprovedOpinionsResult,
  ChatThreadDetail,
  ChatThreadListResponse,
  ClusteringParams,
  ClusteringResult,
  CreateUserPayload,
  CreditStatus,
  DebateAnalysisSummary,
  DraftPublicationMode,
  DraftQuestionsDiscardResponse,
  DraftQuestionsPublicationResponse,
  EmergencyUpdatePipelineConfigPayload,
  HiddenOpinionResult,
  InitializeAdminResponse,
  ListProviderModelsPayload,
  LoginCredentials,
  LoginResponse,
  OpenRouterUsage,
  Opinion,
  OpinionHidingReason,
  OpinionReactionSummary,
  OtherOpinions,
  PipelineStageDefault,
  ProviderModels,
  Question,
  QuestionClusterMap,
  QuestionRegenerationResponse,
  RestoredOpinionResult,
  SetupStatusResponse,
  SiteConfig,
  SystemConfig,
  Theme,
  ThemeDocument,
  ThemeDocumentList,
  ThemeDocumentSourceGuideGeneration,
  ThemeDraft,
  ThemeImportStats,
  ThemeModelSettings,
  ThemeModelsOverview,
  UpdateSiteConfigPayload,
  UpdateSystemConfigPayload,
  UpdateThemeDocumentPayload,
  UpdateThemeDocumentSourceGuidePayload,
  UpdateThemePayload,
  UpdateUserPayload,
  UserResponse,
  VectorSearchParams,
  VectorSearchResult,
} from "./types";

export type ApiResult<T> = Result<T, ApiError>;

export class ApiClient {
  private baseUrl: string;

  constructor() {
    this.baseUrl = `${import.meta.env.VITE_API_BASE_URL}/api`;
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<ApiResult<T>> {
    const url = `${this.baseUrl}${endpoint}`;
    // FormData（ファイルの添付）では Content-Type を付けない。ブラウザが multipart の境界を付けるため
    const headers =
      options.body instanceof FormData
        ? { ...options.headers }
        : { "Content-Type": "application/json", ...options.headers };

    const token = localStorage.getItem("auth_token");
    if (token) {
      (headers as Record<string, string>).Authorization = `Bearer ${token}`;
    }

    const config = {
      ...options,
      headers,
    };

    try {
      const response = await fetch(url, config);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const message =
          errorData.message ||
          `API request failed with status ${response.status}`;

        let errorType: ApiErrorType;
        switch (response.status) {
          case 400:
            errorType = ApiErrorType.VALIDATION_ERROR;
            break;
          case 401:
            errorType = ApiErrorType.UNAUTHORIZED;
            break;
          case 403:
            errorType = ApiErrorType.FORBIDDEN;
            break;
          case 404:
            errorType = ApiErrorType.NOT_FOUND;
            break;
          case 500:
          case 502:
          case 503:
            errorType = ApiErrorType.SERVER_ERROR;
            break;
          default:
            errorType = ApiErrorType.UNKNOWN_ERROR;
        }

        const code =
          typeof errorData.code === "string" ? errorData.code : undefined;
        return err(new ApiError(errorType, message, response.status, code));
      }

      // 本文のない成功（204 No Content。削除など）は、本文を読まずに成功として返す
      if (response.status === 204) {
        return ok(undefined as T);
      }

      const data = await response.json();
      return ok(data);
    } catch (error) {
      return err(
        new ApiError(
          ApiErrorType.NETWORK_ERROR,
          error instanceof Error ? error.message : "Network error occurred"
        )
      );
    }
  }

  async getAllThemes(): Promise<ApiResult<Theme[]>> {
    return this.request<Theme[]>("/themes?includeInactive=true");
  }

  async getThemeById(id: string): Promise<ApiResult<Theme>> {
    return this.request<Theme>(`/themes/${id}`);
  }

  /**
   * 管理者が入力したタイトルで、下書き（draft）のテーマを作る（issue #241）
   *
   * テーマ一覧の「新規テーマ作成」で使う。説明などの設定は、作ったテーマの編集画面で行う。
   * 注意: タイトルは一意。同じタイトルのテーマがあれば、サーバーが 409 と理由を返す。
   */
  async createTheme(payload: { title: string }): Promise<ApiResult<Theme>> {
    return this.request<Theme>("/themes", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  /**
   * テーマの情報から、タイトル・説明・タグの下書きを AI に作らせる（issue #201, #241）
   *
   * 材料は、フォームに入力中の今の内容・テーマの参考資料・参加者に聞きたいこと。
   * 注意: 下書きは保存されない。参考資料・説明・参加者に聞きたいことのどれもないときは、サーバーが理由を返す。
   *
   * @param themeId - 下書きを作るテーマのID
   * @param request.current - フォームに入力中のタイトル・説明・タグ（保存前の値）
   * @param request.purpose - 参加者に聞きたいこと（任意。空文字なら書いていない扱い）
   */
  async generateThemeDraft(
    themeId: string,
    request: { current: ThemeDraft; purpose: string }
  ): Promise<ApiResult<ThemeDraft>> {
    return this.request<ThemeDraft>(`/themes/${themeId}/draft`, {
      method: "POST",
      body: JSON.stringify(request),
    });
  }

  async updateTheme(
    id: string,
    theme: UpdateThemePayload
  ): Promise<ApiResult<Theme>> {
    return this.request<Theme>(`/themes/${id}`, {
      method: "PUT",
      body: JSON.stringify(theme),
    });
  }

  async deleteTheme(id: string): Promise<ApiResult<{ message: string }>> {
    return this.request<{ message: string }>(`/themes/${id}`, {
      method: "DELETE",
    });
  }

  async getSetupStatus(): Promise<ApiResult<SetupStatusResponse>> {
    return this.request<SetupStatusResponse>("/auth/setup-status");
  }

  /**
   * 最初の管理者を作る
   *
   * @param data - 最初の管理者の名前・メールアドレス・パスワード
   * @param bootstrapToken - セットアップ用トークン。サーバーの環境変数 ADMIN_BOOTSTRAP_TOKEN と同じ値を、
   *                         x-admin-bootstrap-token ヘッダーで送る（本文には入れない）
   */
  async initializeAdmin(
    data: CreateUserPayload,
    bootstrapToken: string
  ): Promise<ApiResult<InitializeAdminResponse>> {
    return this.request<InitializeAdminResponse>("/auth/initialize", {
      method: "POST",
      headers: { "x-admin-bootstrap-token": bootstrapToken },
      body: JSON.stringify(data),
    });
  }

  async login(
    email: string,
    password: string
  ): Promise<ApiResult<LoginResponse>> {
    return this.request<LoginResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  }

  async getCurrentUser(): Promise<ApiResult<UserResponse>> {
    return this.request<UserResponse>("/auth/me");
  }

  async createUser(
    userData: CreateUserPayload
  ): Promise<ApiResult<UserResponse>> {
    return this.request<UserResponse>("/auth/users", {
      method: "POST",
      body: JSON.stringify(userData),
    });
  }

  async getUsers(): Promise<ApiResult<AdminUserListResponse>> {
    return this.request<AdminUserListResponse>("/auth/users");
  }

  async updateUser(
    id: string,
    userData: UpdateUserPayload
  ): Promise<ApiResult<UserResponse>> {
    return this.request<UserResponse>(`/auth/users/${id}`, {
      method: "PUT",
      body: JSON.stringify(userData),
    });
  }

  async deleteUser(id: string): Promise<ApiResult<{ message: string }>> {
    return this.request<{ message: string }>(`/auth/users/${id}`, {
      method: "DELETE",
    });
  }

  async getSiteConfig(): Promise<ApiResult<SiteConfig>> {
    return this.request<SiteConfig>("/site-config");
  }

  async updateSiteConfig(
    config: UpdateSiteConfigPayload
  ): Promise<ApiResult<SiteConfig>> {
    return this.request<SiteConfig>("/site-config", {
      method: "PUT",
      body: JSON.stringify(config),
    });
  }

  async getSystemConfig(): Promise<ApiResult<SystemConfig>> {
    return this.request<SystemConfig>("/system-config");
  }

  /** 個別にモデルを選んでいるテーマと、埋め込みの作り直しが必要なテーマを取得する */
  async getThemeModelsOverview(): Promise<ApiResult<ThemeModelsOverview>> {
    return this.request<ThemeModelsOverview>("/system-config/theme-models");
  }

  /** OpenRouter の APIキーが利用上限に達しているかを取得する */
  async getCreditStatus(): Promise<ApiResult<CreditStatus>> {
    return this.request<CreditStatus>("/system-config/credit-status");
  }

  /** OpenRouter の APIキーの当月の利用額・上限・次のリセット日時を取得する（admin のみ） */
  async getUsage(): Promise<ApiResult<OpenRouterUsage>> {
    return this.request<OpenRouterUsage>("/system-config/usage");
  }

  async updateSystemConfig(
    payload: UpdateSystemConfigPayload
  ): Promise<ApiResult<SystemConfig>> {
    return this.request<SystemConfig>("/system-config", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  async deleteSystemConfig(): Promise<ApiResult<SystemConfig>> {
    return this.request<SystemConfig>("/system-config", {
      method: "DELETE",
    });
  }

  /** 接続先のモデルの一覧を取得する（接続の確認も兼ねる。admin のみ） */
  async listProviderModels(
    payload: ListProviderModelsPayload
  ): Promise<ApiResult<ProviderModels>> {
    return this.request<ProviderModels>("/system-config/models", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async generateThemeEmbeddings(
    themeId: string,
    options: {
      itemType?: "problem" | "solution";
      /** 画面に出ているモデル。サーバーで決まるモデルと違えば、作らずに 409 が返る */
      expectedModel?: string;
    }
  ): Promise<ApiResult<{ status: string; processedCount: number }>> {
    return this.request<{ status: string; processedCount: number }>(
      `/themes/${themeId}/embeddings/generate`,
      {
        method: "POST",
        body: JSON.stringify(options),
      }
    );
  }

  async searchTheme(
    themeId: string,
    params: VectorSearchParams
  ): Promise<ApiResult<VectorSearchResult[]>> {
    // Manually encode the query parameters to ensure proper handling of non-ASCII characters
    const queryText = encodeURIComponent(params.queryText);
    const itemType = encodeURIComponent(params.itemType);
    const kParam = params.k
      ? `&k=${encodeURIComponent(params.k.toString())}`
      : "";
    const modelParam = params.model
      ? `&model=${encodeURIComponent(params.model)}`
      : "";

    const queryString = `queryText=${queryText}&itemType=${itemType}${kParam}${modelParam}`;

    return this.request<VectorSearchResult[]>(
      `/themes/${themeId}/search?${queryString}`
    );
  }

  async clusterTheme(
    themeId: string,
    params: ClusteringParams
  ): Promise<ApiResult<ClusteringResult>> {
    return this.request<ClusteringResult>(`/themes/${themeId}/cluster`, {
      method: "POST",
      body: JSON.stringify(params),
    });
  }

  async getQuestionsByTheme(themeId: string): Promise<ApiResult<Question[]>> {
    return this.request<Question[]>(`/themes/${themeId}/questions`);
  }

  /**
   * テーマの重要論点ごとの「気になる」の数を取得する（管理者用、issue #178）
   *
   * @returns 論点 ID → 件数。「気になる」が付いていない論点は 0
   */
  async getQuestionLikeCounts(
    themeId: string
  ): Promise<ApiResult<Record<string, number>>> {
    const result = await this.request<{ likeCounts: Record<string, number> }>(
      `/themes/${themeId}/questions/like-counts`
    );
    return result.map((response) => response.likeCounts);
  }

  /**
   * テーマの重要論点ごとの、最新の論点まとめの要約を取得する（管理者用）
   *
   * @returns 論点 ID → 要約。論点まとめをまだ作っていない論点は含まない
   */
  async getDebateAnalysisSummaries(
    themeId: string
  ): Promise<ApiResult<Record<string, DebateAnalysisSummary>>> {
    const result = await this.request<{
      summaries: Record<string, DebateAnalysisSummary>;
    }>(`/themes/${themeId}/questions/debate-analysis-summaries`);
    return result.map((response) => response.summaries);
  }

  /**
   * クラスタリング方式で重要論点を作ったときの、意見の散布図を取得する（管理者用。issue #301）
   *
   * 論点が残っている記録が無ければ null を返す。
   */
  async getQuestionClusterMap(
    themeId: string
  ): Promise<ApiResult<QuestionClusterMap | null>> {
    const result = await this.request<{
      clusterMap: QuestionClusterMap | null;
    }>(`/themes/${themeId}/questions/cluster-map`);
    return result.map((response) => response.clusterMap);
  }

  /**
   * 下書きをまとめて公開する（issue #293, #593）
   *
   * 注意: 下書きが無いとき・別の操作が進行中のときは 409。元に戻せない。
   * @param mode 公開中の論点を残して追加する（add）か、取り下げて入れ替える（replace）か
   * @param withdrawalReason 公開中の論点を取り下げる理由。replace で公開中の論点があるときは必須（無ければ 400）
   */
  async publishDraftQuestions(
    themeId: string,
    mode: DraftPublicationMode,
    withdrawalReason?: string
  ): Promise<ApiResult<DraftQuestionsPublicationResponse>> {
    return this.request<DraftQuestionsPublicationResponse>(
      `/themes/${themeId}/questions/drafts/publish`,
      { method: "POST", body: JSON.stringify({ mode, withdrawalReason }) }
    );
  }

  /**
   * 下書きの論点を1件だけ公開する（Issue #593）。下書きでないとき・別の操作が進行中のときは 409
   */
  async publishQuestion(
    themeId: string,
    questionId: string
  ): Promise<ApiResult<{ message: string }>> {
    return this.request<{ message: string }>(
      `/themes/${themeId}/questions/${questionId}/publish`,
      { method: "POST" }
    );
  }

  /**
   * 下書きの論点を1件だけ破棄する（Issue #593）。元に戻せない。下書きでないとき・別の操作が進行中のときは 409
   */
  async discardQuestion(
    themeId: string,
    questionId: string
  ): Promise<ApiResult<{ message: string }>> {
    return this.request<{ message: string }>(
      `/themes/${themeId}/questions/${questionId}`,
      { method: "DELETE" }
    );
  }

  /**
   * 公開中の論点を1件だけ取り下げる（Issue #593）。元に戻せない。公開中でないとき・別の操作が進行中のときは 409
   *
   * @param withdrawalReason 取り下げの理由（必須）。参加者にも表示する
   */
  async withdrawQuestion(
    themeId: string,
    questionId: string,
    withdrawalReason: string
  ): Promise<ApiResult<{ message: string }>> {
    return this.request<{ message: string }>(
      `/themes/${themeId}/questions/${questionId}/withdraw`,
      { method: "POST", body: JSON.stringify({ withdrawalReason }) }
    );
  }

  /**
   * 取り下げた論点の文を伏せる（Issue #596）。取り下げていないとき・伏せているとき・別の操作が進行中のときは 409
   *
   * @param redactionReason 伏せる理由（必須）。参加者にも表示する
   */
  async redactQuestion(
    themeId: string,
    questionId: string,
    redactionReason: string
  ): Promise<ApiResult<{ message: string }>> {
    return this.request<{ message: string }>(
      `/themes/${themeId}/questions/${questionId}/redact`,
      { method: "POST", body: JSON.stringify({ redactionReason }) }
    );
  }

  /**
   * 伏せた論点の文を元に戻す（Issue #596）。伏せていないとき・別の操作が進行中のときは 409
   */
  async restoreQuestion(
    themeId: string,
    questionId: string
  ): Promise<ApiResult<{ message: string }>> {
    return this.request<{ message: string }>(
      `/themes/${themeId}/questions/${questionId}/restore`,
      { method: "POST" }
    );
  }

  /**
   * 下書きのセットをまとめて破棄する（issue #293）
   *
   * 注意: 下書きと、ひもづくレポート類・「気になる」が削除され、元に戻せない。公開中の論点は残る。
   *       別の操作が進行中のときは 409。
   */
  async discardDraftQuestions(
    themeId: string
  ): Promise<ApiResult<DraftQuestionsDiscardResponse>> {
    return this.request<DraftQuestionsDiscardResponse>(
      `/themes/${themeId}/questions/drafts`,
      { method: "DELETE" }
    );
  }

  /**
   * テーマの重要論点を作り直す（issue #293）
   *
   * 論点を生成し、テーマの古い下書きを新しい論点に置き換える。公開中・取り下げた論点は残る。
   * 注意: 生成が終わってから応答する。同じテーマの生成が進行中なら 409 になる。
   */
  async generateQuestions(
    themeId: string
  ): Promise<ApiResult<QuestionRegenerationResponse>> {
    return this.request<QuestionRegenerationResponse>(
      `/themes/${themeId}/generate-questions`,
      { method: "POST" }
    );
  }

  /**
   * テーマの最新の「その他の意見」を取得する（issue #147）
   *
   * 注意: 専用の取得 API は無く、テーマ詳細の API が返す otherOpinions を使う。
   * @returns まだ生成されていなければ null
   */
  async getOtherOpinions(
    themeId: string
  ): Promise<ApiResult<OtherOpinions | null>> {
    const result = await this.request<{ otherOpinions: OtherOpinions | null }>(
      `/themes/${themeId}/detail`
    );
    return result.map((detail) => detail.otherOpinions);
  }

  /**
   * 参加者の反応が付いた意見と件数を取得する（管理者用、Issue #275）
   *
   * @returns 意見の新しい順。反応が付いていない意見は含まない
   */
  async getOpinionReactions(
    themeId: string
  ): Promise<ApiResult<OpinionReactionSummary[]>> {
    const result = await this.request<{ opinions: OpinionReactionSummary[] }>(
      `/themes/${themeId}/opinion-reactions`
    );
    return result.map((response) => response.opinions);
  }

  /** テーマのすべての意見（課題・解決策）を、非公開のものも含めて新しい順に取得する（管理者用、Issue #512） */
  async getOpinions(themeId: string): Promise<ApiResult<Opinion[]>> {
    const result = await this.request<{ opinions: Opinion[] }>(
      `/themes/${themeId}/opinions`
    );
    return result.map((response) => response.opinions);
  }

  /**
   * 意見を1件だけ非公開にする（管理者用、Issue #512）。すでに非公開のときは 409
   *
   * @returns 更新後の意見と、作り直しが要る生成物
   */
  async hideOpinion(
    themeId: string,
    opinion: Pick<Opinion, "_id" | "type">,
    reason: OpinionHidingReason
  ): Promise<ApiResult<HiddenOpinionResult>> {
    return this.request<HiddenOpinionResult>(
      `/themes/${themeId}/opinions/${opinion.type}/${opinion._id}/hide`,
      { method: "POST", body: JSON.stringify({ reason }) }
    );
  }

  /**
   * 確認待ちの意見をまとめて公開する（管理者用、Issue #512）。1回に200件まで
   *
   * 注意: 管理者が読んだ文の版を送る。その後に文が変わった意見は公開されず、skippedIds に入る
   */
  async approveOpinions(
    themeId: string,
    opinions: Pick<Opinion, "_id" | "type" | "version">[]
  ): Promise<ApiResult<ApprovedOpinionsResult>> {
    return this.request<ApprovedOpinionsResult>(
      `/themes/${themeId}/opinions/approve`,
      {
        method: "POST",
        body: JSON.stringify({
          opinions: opinions.map(({ _id, type, version }) => ({
            id: _id,
            type,
            version,
          })),
        }),
      }
    );
  }

  /** テーマの確認待ちの意見の件数を取得する（管理者用、Issue #512） */
  async getPendingOpinionCount(themeId: string): Promise<ApiResult<number>> {
    const result = await this.request<{ count: number }>(
      `/themes/${themeId}/opinions/pending-count`
    );
    return result.map(({ count }) => count);
  }

  /**
   * 非公開にした意見を1件だけ元に戻す（管理者用、Issue #512）。非公開でないときは 409
   *
   * @returns 更新後の意見と、元に戻しても作り直すまで参加者に見えない生成物
   */
  async restoreOpinion(
    themeId: string,
    opinion: Pick<Opinion, "_id" | "type">
  ): Promise<ApiResult<RestoredOpinionResult>> {
    return this.request<RestoredOpinionResult>(
      `/themes/${themeId}/opinions/${opinion.type}/${opinion._id}/restore`,
      { method: "POST" }
    );
  }

  /** テーマの「その他の意見」の生成を起動する（生成は非同期に行われる） */
  async generateOtherOpinions(themeId: string): Promise<ApiResult<void>> {
    return this.request<void>(`/themes/${themeId}/generate-other-opinions`, {
      method: "POST",
    });
  }

  async getDefaultPrompt(): Promise<ApiResult<{ defaultPrompt: string }>> {
    return this.request<{ defaultPrompt: string }>("/themes/default-prompt");
  }

  async getPipelineDefaults(): Promise<
    ApiResult<{ stages: PipelineStageDefault[] }>
  > {
    return this.request<{ stages: PipelineStageDefault[] }>(
      "/themes/pipeline-defaults"
    );
  }

  /** テーマで使われるモデルと、それがどこで決まったかを取得する（Issue #568。admin のみ） */
  async getThemeModelSettings(
    themeId: string
  ): Promise<ApiResult<ThemeModelSettings>> {
    return this.request<ThemeModelSettings>(
      `/themes/${themeId}/model-settings`
    );
  }

  async generateVisualReport(
    themeId: string,
    questionId: string
  ): Promise<ApiResult<{ message: string }>> {
    return this.request<{ message: string }>(
      `/themes/${themeId}/questions/${questionId}/generate-visual-report`,
      {
        method: "POST",
      }
    );
  }

  async generateReportExample(
    themeId: string,
    questionId: string
  ): Promise<ApiResult<{ message: string }>> {
    return this.request<{ message: string }>(
      `/themes/${themeId}/questions/${questionId}/generate-report`,
      {
        method: "POST",
      }
    );
  }

  async generateDebateAnalysis(
    themeId: string,
    questionId: string
  ): Promise<ApiResult<{ message: string }>> {
    return this.request<{ message: string }>(
      `/themes/${themeId}/questions/${questionId}/generate-debate-analysis`,
      {
        method: "POST",
      }
    );
  }

  async emergencyUpdatePipelineConfig(
    themeId: string,
    payload: EmergencyUpdatePipelineConfigPayload
  ): Promise<ApiResult<Theme>> {
    return this.request<Theme>(
      `/themes/${themeId}/pipeline-config/emergency-update`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );
  }

  /**
   * テーマの参考資料の一覧を取得する（issue #200）
   *
   * @param themeId - テーマID
   */
  async getThemeDocuments(
    themeId: string
  ): Promise<ApiResult<ThemeDocumentList>> {
    return this.request<ThemeDocumentList>(`/themes/${themeId}/documents`);
  }

  /**
   * テーマに参考資料を添付する（issue #200）
   *
   * @param themeId - テーマID
   * @param file - 添付するファイル（PDF・docx・txt・md）
   * @param reason - 変更理由（意見募集中のテーマでは必須。下書きのテーマでは省略する）
   */
  async uploadThemeDocument(
    themeId: string,
    file: File,
    reason?: string
  ): Promise<ApiResult<ThemeDocument>> {
    const body = new FormData();
    body.append("file", file);
    if (reason !== undefined) {
      body.append("reason", reason);
    }
    return this.request<ThemeDocument>(`/themes/${themeId}/documents`, {
      method: "POST",
      body,
    });
  }

  /**
   * テーマの参考資料のテキストを編集する（issue #200）
   *
   * @param themeId - テーマID
   * @param documentId - 参考資料のID
   * @param payload - 編集後のテキストと、変更理由（意見募集中のテーマでは必須）
   */
  async updateThemeDocument(
    themeId: string,
    documentId: string,
    payload: UpdateThemeDocumentPayload
  ): Promise<ApiResult<ThemeDocument>> {
    return this.request<ThemeDocument>(
      `/themes/${themeId}/documents/${documentId}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      }
    );
  }

  /**
   * テーマの参考資料を削除する（issue #200）
   *
   * @param themeId - テーマID
   * @param documentId - 参考資料のID
   * @param reason - 変更理由（意見募集中のテーマでは必須。下書きのテーマでは省略する）
   */
  async deleteThemeDocument(
    themeId: string,
    documentId: string,
    reason?: string
  ): Promise<ApiResult<void>> {
    return this.request<void>(`/themes/${themeId}/documents/${documentId}`, {
      method: "DELETE",
      body: JSON.stringify(reason === undefined ? {} : { reason }),
    });
  }

  /**
   * 参考資料のソースガイドを編集する（issue #200）。保存した内容は参加者に公開される
   *
   * @param themeId - テーマID
   * @param documentId - 参考資料のID
   * @param payload - 要約・主なトピックと、変更理由（意見募集中のテーマでは必須）
   */
  async updateThemeDocumentSourceGuide(
    themeId: string,
    documentId: string,
    payload: UpdateThemeDocumentSourceGuidePayload
  ): Promise<ApiResult<ThemeDocument>> {
    return this.request<ThemeDocument>(
      `/themes/${themeId}/documents/${documentId}/source-guide`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      }
    );
  }

  /**
   * 参考資料のソースガイドを生成し直す（issue #200）。完了を待たずに、生成中の資料を返す
   *
   * @param themeId - テーマID
   * @param documentId - 参考資料のID
   */
  async regenerateThemeDocumentSourceGuide(
    themeId: string,
    documentId: string
  ): Promise<ApiResult<ThemeDocument>> {
    return this.request<ThemeDocument>(
      `/themes/${themeId}/documents/${documentId}/source-guide/regenerate`,
      { method: "POST" }
    );
  }

  /**
   * ソースガイドが未作成・古い・失敗の参考資料について、まとめて作成を始める（issue #273）。
   * 完了を待たずに、今の資料の一覧を返す
   *
   * @param themeId - テーマID
   */
  async generateThemeDocumentSourceGuides(
    themeId: string
  ): Promise<ApiResult<ThemeDocumentSourceGuideGeneration>> {
    return this.request<ThemeDocumentSourceGuideGeneration>(
      `/themes/${themeId}/documents/source-guides/generate`,
      { method: "POST" }
    );
  }

  /**
   * テーマデータをJSONファイルとしてダウンロードする
   *
   * @param themeId - エクスポート対象のテーマID
   * @param includeLikes - いいねデータを含めるか（デフォルト: false）
   */
  async exportTheme(
    themeId: string,
    includeLikes = false
  ): Promise<ApiResult<void>> {
    const url = `${this.baseUrl}/themes/${themeId}/export?includeLikes=${includeLikes}`;
    const token = localStorage.getItem("auth_token");
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    try {
      const response = await fetch(url, { headers });
      if (!response.ok) {
        if (response.status === 401) {
          return err(new ApiError(ApiErrorType.UNAUTHORIZED, "認証が必要です"));
        }
        if (response.status === 403) {
          // 拒否の理由をバックエンドが返す場合はその理由を使う
          const errorData = await response.json().catch(() => ({}));
          return err(
            new ApiError(
              ApiErrorType.FORBIDDEN,
              errorData.message || "アクセス権限がありません",
              403
            )
          );
        }
        if (response.status === 404) {
          return err(
            new ApiError(ApiErrorType.NOT_FOUND, "テーマが見つかりません")
          );
        }
        return err(
          new ApiError(
            ApiErrorType.UNKNOWN_ERROR,
            `エクスポートに失敗しました: ${response.status}`
          )
        );
      }

      // RFC 5987 形式（filename*=UTF-8''...）を優先してファイル名を取得する
      const disposition = response.headers.get("Content-Disposition") ?? "";
      const rfc5987Match = disposition.match(/filename\*=UTF-8''([^\s;]+)/i);
      const legacyMatch = disposition.match(/filename="([^"]+)"/);
      const rawFilename = rfc5987Match?.[1] ?? legacyMatch?.[1] ?? null;
      let filename = `theme-export-${themeId}.json`;
      if (rawFilename) {
        try {
          filename = decodeURIComponent(rawFilename);
        } catch {
          // URIError が発生した場合はデフォルトのファイル名を使用する
          filename = `theme-export-${themeId}.json`;
        }
      }

      // Blob としてダウンロードをトリガー
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(objectUrl);

      return ok(undefined);
    } catch (error) {
      return err(
        new ApiError(
          ApiErrorType.NETWORK_ERROR,
          "ネットワークエラーが発生しました"
        )
      );
    }
  }

  /**
   * テーマデータをインポートして新しいテーマを作成する
   *
   * @param exportData - ThemeExportData 形式のJSONオブジェクト
   */
  async importTheme(exportData: unknown): Promise<ApiResult<ThemeImportStats>> {
    return this.request<ThemeImportStats>("/themes/import", {
      method: "POST",
      body: JSON.stringify(exportData),
    });
  }

  /**
   * テーマのチャットスレッド一覧を管理者として取得する
   *
   * @param themeId - テーマID
   * @param params - ページネーションパラメータ（page, limit）
   */
  async getChatThreadsByTheme(
    themeId: string,
    params: { page?: number; limit?: number } = {}
  ): Promise<ApiResult<ChatThreadListResponse>> {
    const query = new URLSearchParams();
    if (params.page !== undefined) query.set("page", String(params.page));
    if (params.limit !== undefined) query.set("limit", String(params.limit));
    const queryStr = query.toString() ? `?${query.toString()}` : "";
    return this.request<ChatThreadListResponse>(
      `/themes/${themeId}/chat/admin/threads${queryStr}`
    );
  }

  /**
   * スレッドのメッセージ詳細を取得する
   *
   * @param themeId - テーマID
   * @param threadId - スレッドID
   */
  async getChatThreadMessages(
    themeId: string,
    threadId: string
  ): Promise<ApiResult<ChatThreadDetail>> {
    return this.request<ChatThreadDetail>(
      `/themes/${themeId}/chat/admin/threads/${threadId}/messages`
    );
  }
}

export const apiClient = new ApiClient();
