import { err } from "neverthrow";
import type { QuestionDetailResponse } from "../../hooks/useQuestionDetail";
import type { OpinionOrigin } from "../../lib/opinionReaction";
import type {
  DigestDraft,
  Opinion,
  OtherOpinions,
  PolicyDraft,
  Problem,
  Question,
  ReferenceCitation,
  Solution,
  Theme,
  WithdrawnQuestion,
} from "../../types";

// テーマ詳細データのレスポンス型
export interface ThemeDetailResponse {
  theme: Theme;
  keyQuestions: (Question & {
    voteCount: number;
    issueCount: number;
    solutionCount: number;
  })[];
  issues: Problem[];
  solutions: Solution[];
  /** 最新の「その他の意見」。まだ生成されていなければ null（issue #147） */
  otherOpinions: OtherOpinions | null;
  /**
   * 管理者が取り下げた重要論点（issue #272）。テーマが見せない設定なら空配列。
   * 注意: この項目より前のバックエンドは返さない
   */
  withdrawnQuestions?: WithdrawnQuestion[];
}

// パイプラインステージの型定義
export interface PipelineStage {
  id: string;
  name: string;
  description: string;
  defaultModel: string;
  defaultPrompt: string;
  sourceFile: string;
  order: number;
  /** 実際に使われるモデル名。未登録なら null（showTransparency=false の場合は含まれない） */
  model?: string | null;
  /** カスタム設定を解決済みのプロンプト（showTransparency=false の場合は含まれない） */
  prompt?: string;
  /** カスタム設定が適用されているかどうか */
  isCustomized?: boolean;
}

// パイプライン設定変更ログの型定義
export interface ChangeLog {
  _id?: string;
  stageId: string;
  reason: string;
  changedAt: string;
  previousModel?: string;
  previousPrompt?: string;
  newModel?: string;
  newPrompt?: string;
}

/** 参考資料の変更の種類（バックエンドの THEME_DOCUMENT_CHANGE_ACTIONS と同じ値） */
export type ReferenceDocumentChangeAction =
  | "add"
  | "update"
  | "delete"
  | "update_source_guide";

/** 透明性ページで公開する参考資料の変更履歴（変更者・変更前後の全文は含まれない） */
export interface DocumentChangeLog {
  _id?: string;
  action: ReferenceDocumentChangeAction;
  fileName: string;
  reason: string;
  changedAt: string;
}

/**
 * チャットの送信（意見を起点にした開始を含む）の応答
 *
 * 注意: referenceCitations は、資料を検索して答えたときだけ含まれる（issue #273）
 */
export interface ChatSendResponse {
  response: string;
  threadId: string;
  referenceCitations?: ReferenceCitation[];
}

/**
 * 会話履歴の発言1件
 *
 * 注意: referenceCitations は、資料を検索して答えた AI の発言だけが持つ（issue #273）
 */
export interface ChatThreadMessage {
  role: string;
  content: string;
  referenceCitations?: ReferenceCitation[];
}

/** 参考資料のソースガイド（資料の要約と主なトピック。issue #200） */
export interface ReferenceDocumentSourceGuide {
  summary: string;
  topics: string[];
}

/** 参加者向けの一覧に含まれる参考資料（本文は含まない） */
export interface ReferenceDocumentSummary {
  _id: string;
  fileName: string;
  fileType: "pdf" | "docx" | "txt" | "md";
  /** 本文の文字数 */
  charCount: number;
  updatedAt: string;
  /** 生成済みのソースガイド。まだないときは null */
  sourceGuide: ReferenceDocumentSourceGuide | null;
}

/** 参加者向けの参考資料1件（本文を含む） */
export interface ReferenceDocumentDetail extends ReferenceDocumentSummary {
  text: string;
  /** 本文の版。AI の引用が今の本文と同じ版を指しているかを見分けるために使う（issue #273） */
  textRevision: number;
  /** AI の引用（[資料N-段落M]）と同じ分け方の段落。段落番号でこの配列を引く（issue #273） */
  paragraphs: string[];
}

// 透明性情報のレスポンス型
export interface TransparencyResponse {
  showTransparency: boolean;
  stages: PipelineStage[];
  /** showTransparency=false の場合は含まれない */
  changeLogs?: ChangeLog[];
  /** 参考資料の変更履歴。showTransparency=false の場合は含まれない */
  documentChangeLogs?: DocumentChangeLog[];
}
import { ApiError, ApiErrorType } from "./apiError";
import { HttpClient, type HttpResult } from "./httpClient";

interface RetryOptions {
  maxRetries: number;
  delayMs: number;
  shouldRetry: (error: ApiError) => boolean;
}

const defaultRetryOptions: RetryOptions = {
  maxRetries: 3,
  delayMs: 1000,
  shouldRetry: (error: ApiError) => {
    return (
      error.type === ApiErrorType.NETWORK_ERROR ||
      error.type === ApiErrorType.SERVER_ERROR
    );
  },
};

export class ApiClient {
  private httpClient: HttpClient;
  private retryOptions: RetryOptions;

  constructor() {
    const baseUrl = `${import.meta.env.VITE_API_BASE_URL}/api`;
    this.httpClient = new HttpClient({
      baseUrl,
      timeout: 30000,
    });
    this.retryOptions = defaultRetryOptions;
  }

  private async withRetry<T>(
    operation: () => Promise<HttpResult<T>>,
    options: Partial<RetryOptions> = {}
  ): Promise<HttpResult<T>> {
    const retryOpts = { ...this.retryOptions, ...options };
    let lastError: ApiError | null = null;

    for (let attempt = 0; attempt <= retryOpts.maxRetries; attempt++) {
      const result = await operation();

      if (result.isOk()) {
        return result;
      }

      lastError = result.error;

      if (
        attempt >= retryOpts.maxRetries ||
        !retryOpts.shouldRetry(lastError)
      ) {
        return err(lastError);
      }

      await new Promise((resolve) => setTimeout(resolve, retryOpts.delayMs));
    }

    return err(
      lastError ||
        new ApiError(ApiErrorType.UNKNOWN_ERROR, "Unknown error occurred")
    );
  }

  async getAllThemes(): Promise<HttpResult<Theme[]>> {
    return this.withRetry(() => this.httpClient.get<Theme[]>("/themes"));
  }

  async getThemeById(id: string): Promise<HttpResult<Theme>> {
    return this.withRetry(() => this.httpClient.get<Theme>(`/themes/${id}`));
  }

  async getAllQuestions(themeId: string): Promise<HttpResult<Question[]>> {
    return this.withRetry(() =>
      this.httpClient.get<Question[]>(`/themes/${themeId}/questions`)
    );
  }

  async getQuestionsByTheme(themeId: string): Promise<HttpResult<Question[]>> {
    return this.withRetry(() =>
      this.httpClient.get<Question[]>(`/themes/${themeId}/questions`)
    );
  }

  /**
   * 重要論点の詳細を取得する
   * @param userId - 参加者の ID。参加者自身の意見に isMine: true が付く（issue #177）
   */
  async getQuestionDetails(
    questionId: string,
    themeId: string,
    userId: string
  ): Promise<HttpResult<QuestionDetailResponse>> {
    return this.withRetry(() =>
      this.httpClient.get<QuestionDetailResponse>(
        `/themes/${themeId}/questions/${questionId}/details?userId=${encodeURIComponent(userId)}`
      )
    );
  }

  async getAllProblems(themeId: string): Promise<HttpResult<Problem[]>> {
    return this.withRetry(() =>
      this.httpClient.get<Problem[]>(`/themes/${themeId}/problems`)
    );
  }

  async getProblemsByTheme(themeId: string): Promise<HttpResult<Problem[]>> {
    return this.withRetry(() =>
      this.httpClient.get<Problem[]>(`/themes/${themeId}/problems`)
    );
  }

  async getAllSolutions(themeId: string): Promise<HttpResult<Solution[]>> {
    return this.withRetry(() =>
      this.httpClient.get<Solution[]>(`/themes/${themeId}/solutions`)
    );
  }

  async getSolutionsByTheme(themeId: string): Promise<HttpResult<Solution[]>> {
    return this.withRetry(() =>
      this.httpClient.get<Solution[]>(`/themes/${themeId}/solutions`)
    );
  }

  async getAllPolicyDrafts(
    themeId: string
  ): Promise<HttpResult<PolicyDraft[]>> {
    return this.withRetry(() =>
      this.httpClient.get<PolicyDraft[]>(`/themes/${themeId}/policy-drafts`)
    );
  }

  async getPolicyDraftsByTheme(
    themeId: string
  ): Promise<HttpResult<PolicyDraft[]>> {
    return this.withRetry(() =>
      this.httpClient.get<PolicyDraft[]>(`/themes/${themeId}/policy-drafts`)
    );
  }

  async getAllDigestDrafts(
    themeId: string
  ): Promise<HttpResult<DigestDraft[]>> {
    return this.withRetry(() =>
      this.httpClient.get<DigestDraft[]>(`/themes/${themeId}/digest-drafts`)
    );
  }

  async getDigestDraftsByTheme(
    themeId: string
  ): Promise<HttpResult<DigestDraft[]>> {
    return this.withRetry(() =>
      this.httpClient.get<DigestDraft[]>(`/themes/${themeId}/digest-drafts`)
    );
  }

  async sendMessage(
    userId: string,
    message: string,
    themeId: string,
    threadId?: string
  ): Promise<HttpResult<ChatSendResponse & { userId: string }>> {
    return this.withRetry(() =>
      this.httpClient.post<ChatSendResponse & { userId: string }>(
        `/themes/${themeId}/chat/messages`,
        {
          userId,
          message,
          threadId,
        }
      )
    );
  }

  async sendQuestionMessage(
    userId: string,
    message: string,
    themeId: string,
    questionId: string,
    threadId?: string
  ): Promise<HttpResult<ChatSendResponse & { userId: string }>> {
    return this.withRetry(() =>
      this.httpClient.post<ChatSendResponse & { userId: string }>(
        `/themes/${themeId}/chat/messages`,
        {
          userId,
          message,
          threadId,
          questionId, // Pass questionId as part of the request body
          context: "question", // Add context to indicate this is a question-specific message
        }
      )
    );
  }

  /**
   * 他の人の意見を起点に、テーマ全体のチャットを始める（issue #177）
   *
   * @param origin 起点にした意見（種類・ID）と反応の種類
   * 用途: テーマ詳細ページの「寄せられた意見」から始める場合。論点を指定しないため、テーマ全体のスレッドに入る。
   * 注意: 発言の本文は送らない。バックエンドが反応の種類から本文を決めて保存する。
   */
  async startThemeChatFromOpinion(
    userId: string,
    themeId: string,
    origin: OpinionOrigin,
    threadId?: string
  ): Promise<HttpResult<ChatSendResponse & { userId?: string }>> {
    return this.withRetry(() =>
      this.httpClient.post<ChatSendResponse & { userId?: string }>(
        `/themes/${themeId}/chat/messages`,
        {
          userId,
          threadId,
          origin,
        }
      )
    );
  }

  /**
   * 他の人の意見を起点に、論点チャットを始める（issue #177）
   *
   * @param origin 起点にした意見（種類・ID）と反応の種類
   * 注意: 発言の本文は送らない。バックエンドが反応の種類から本文を決めて保存する。
   */
  async startQuestionChatFromOpinion(
    userId: string,
    themeId: string,
    questionId: string,
    origin: OpinionOrigin,
    threadId?: string
  ): Promise<HttpResult<ChatSendResponse & { userId?: string }>> {
    return this.withRetry(() =>
      this.httpClient.post<ChatSendResponse & { userId?: string }>(
        `/themes/${themeId}/chat/messages`,
        {
          userId,
          threadId,
          questionId,
          context: "question",
          origin,
        }
      )
    );
  }

  async getPolicyDraftsByQuestion(
    themeId: string,
    questionId: string
  ): Promise<HttpResult<PolicyDraft[]>> {
    return this.withRetry(() =>
      this.httpClient.get<PolicyDraft[]>(
        `/themes/${themeId}/policy-drafts?questionId=${questionId}`
      )
    );
  }

  async getDigestDraftsByQuestion(
    themeId: string,
    questionId: string
  ): Promise<HttpResult<DigestDraft[]>> {
    return this.withRetry(() =>
      this.httpClient.get<DigestDraft[]>(
        `/themes/${themeId}/digest-drafts?questionId=${questionId}`
      )
    );
  }

  /**
   * テーマの詳細を取得する
   * @param userId - 参加者の ID。参加者自身の意見に isMine: true が付く（issue #177）
   */
  async getThemeDetail(
    id: string,
    userId: string
  ): Promise<HttpResult<ThemeDetailResponse>> {
    return this.withRetry(() =>
      this.httpClient.get<ThemeDetailResponse>(
        `/themes/${id}/detail?userId=${encodeURIComponent(userId)}`
      )
    );
  }

  async getSiteConfig(): Promise<
    HttpResult<{
      _id: string;
      title: string;
      aboutMessage: string;
      requireLogin: boolean;
    }>
  > {
    return this.withRetry(() =>
      this.httpClient.get<{
        _id: string;
        title: string;
        aboutMessage: string;
        requireLogin: boolean;
      }>("/site-config")
    );
  }

  /**
   * ログイン必須の利用者画面に、共有アカウントのメールアドレスとパスワードでログインする
   *
   * 注意: 再試行はしない（失敗の回数がサーバーのログイン回数制限に数えられるため）。
   *       返されたトークンの保存は呼び出し元が siteTokenStore で行う。
   */
  async loginToSite(
    email: string,
    password: string
  ): Promise<HttpResult<{ token: string }>> {
    return this.httpClient.post<{ token: string }>("/auth/login", {
      email,
      password,
    });
  }

  async getUserInfo(
    userId: string
  ): Promise<
    HttpResult<{ displayName: string | null; profileImagePath: string | null }>
  > {
    return this.withRetry(() =>
      this.httpClient.get<{
        displayName: string | null;
        profileImagePath: string | null;
      }>(`/users/${userId}`)
    );
  }

  async updateUserDisplayName(
    userId: string,
    displayName: string
  ): Promise<HttpResult<void>> {
    return this.withRetry(() =>
      this.httpClient.put<void>(`/users/${userId}`, { displayName })
    );
  }

  async uploadProfileImage(
    userId: string,
    file: File
  ): Promise<HttpResult<{ profileImageUrl: string }>> {
    const formData = new FormData();
    formData.append("profileImage", file);

    return this.withRetry(() =>
      this.httpClient.postFormData<{ profileImageUrl: string }>(
        `/users/${userId}/profile-image`,
        formData
      )
    );
  }

  async getTopPageData(): Promise<
    HttpResult<{
      latestThemes: Theme[];
      latestQuestions: Question[];
      latestOpinions: Opinion[];
    }>
  > {
    return this.withRetry(() =>
      this.httpClient.get<{
        latestThemes: Theme[];
        latestQuestions: Question[];
        latestOpinions: Opinion[];
      }>("/top-page-data")
    );
  }

  async getLikeStatus(
    targetType: string,
    targetId: string,
    userId?: string
  ): Promise<HttpResult<{ liked: boolean; count: number }>> {
    let url = `/likes/${targetType}/${targetId}`;
    if (userId) {
      url += `?userId=${userId}`;
    }

    return this.withRetry(() =>
      this.httpClient.get<{ liked: boolean; count: number }>(url)
    );
  }

  async toggleLike(
    targetType: string,
    targetId: string,
    userId: string
  ): Promise<HttpResult<{ liked: boolean; count: number }>> {
    return this.withRetry(() =>
      this.httpClient.post<{ liked: boolean; count: number }>(
        `/likes/${targetType}/${targetId}`,
        { userId }
      )
    );
  }

  async getThreadByUserAndTheme(
    userId: string,
    themeId: string
  ): Promise<
    HttpResult<{
      threadId: string | null;
      themeId: string;
      messages: ChatThreadMessage[];
    }>
  > {
    const url = `/themes/${themeId}/chat/thread?userId=${encodeURIComponent(userId)}`;

    // threadId が null のときは、スレッドが未作成（最初の送信で作られる）
    return this.withRetry(() =>
      this.httpClient.get<{
        threadId: string | null;
        themeId: string;
        messages: ChatThreadMessage[];
      }>(url)
    );
  }

  async getPipelineStages(): Promise<HttpResult<{ stages: PipelineStage[] }>> {
    return this.withRetry(() =>
      this.httpClient.get<{ stages: PipelineStage[] }>(
        "/transparency/pipeline-stages"
      )
    );
  }

  async getThemeTransparency(
    themeId: string
  ): Promise<HttpResult<TransparencyResponse>> {
    return this.withRetry(() =>
      this.httpClient.get<TransparencyResponse>(
        `/themes/${themeId}/transparency`
      )
    );
  }

  /**
   * テーマの参考資料の一覧（本文なし）を取得する（issue #200）
   *
   * @param themeId - テーマID
   */
  async getReferenceDocuments(
    themeId: string
  ): Promise<HttpResult<{ documents: ReferenceDocumentSummary[] }>> {
    return this.withRetry(() =>
      this.httpClient.get<{ documents: ReferenceDocumentSummary[] }>(
        `/themes/${themeId}/reference-documents`
      )
    );
  }

  /**
   * テーマの参考資料1件を、本文を含めて取得する（issue #200）
   *
   * @param themeId - テーマID
   * @param documentId - 参考資料のID
   */
  async getReferenceDocument(
    themeId: string,
    documentId: string
  ): Promise<HttpResult<ReferenceDocumentDetail>> {
    return this.withRetry(() =>
      this.httpClient.get<ReferenceDocumentDetail>(
        `/themes/${themeId}/reference-documents/${documentId}`
      )
    );
  }

  async getThreadByUserAndQuestion(
    userId: string,
    questionId: string
  ): Promise<
    HttpResult<{
      threadId: string | null;
      messages: ChatThreadMessage[];
      questionId: string;
      themeId: string;
    }>
  > {
    const url = `/themes/any/chat/thread-by-question?userId=${encodeURIComponent(userId)}&questionId=${encodeURIComponent(questionId)}`;

    return this.withRetry(() =>
      this.httpClient.get<{
        threadId: string | null;
        messages: ChatThreadMessage[];
        questionId: string;
        themeId: string;
      }>(url)
    );
  }
}

export const apiClient = new ApiClient();
