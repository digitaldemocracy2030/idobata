/**
 * API サーバーへの HTTP クライアント
 *
 * 目的: fetch を包み、結果を neverthrow の Result で返す。
 * 注意: 利用者画面にログインしている（siteTokenStore にトークンがある）ときは、
 *       すべてのリクエストに Authorization ヘッダを付ける。
 *       API が 401 を返したら、ログインが必要になったとみなして siteTokenStore に知らせる。
 */
import { type Result, err, ok } from "neverthrow";
import { siteTokenStore } from "../auth/siteTokenStore";
import { ApiError } from "./apiError";

/** HTTP ステータス 401（ログインが必要） */
const HTTP_UNAUTHORIZED = 401;

/** トークンがあれば Authorization ヘッダを返す */
const authorizationHeader = (token: string | null): Record<string, string> =>
  token ? { Authorization: `Bearer ${token}` } : {};

export type HttpResult<T> = Result<T, ApiError>;

export interface HttpClientOptions {
  baseUrl: string;
  timeout?: number;
  headers?: Record<string, string>;
}

export class HttpClient {
  private baseUrl: string;
  private timeout: number;
  private defaultHeaders: Record<string, string>;

  constructor(options: HttpClientOptions) {
    this.baseUrl = options.baseUrl;
    this.timeout = options.timeout || 30000; // デフォルトタイムアウト: 30秒
    this.defaultHeaders = {
      "Content-Type": "application/json",
      ...options.headers,
    };
  }

  async get<T>(
    endpoint: string,
    headers?: Record<string, string>
  ): Promise<HttpResult<T>> {
    return this.request<T>(endpoint, "GET", undefined, headers);
  }

  async post<T>(
    endpoint: string,
    data?: unknown,
    headers?: Record<string, string>
  ): Promise<HttpResult<T>> {
    return this.request<T>(endpoint, "POST", data, headers);
  }

  async postFormData<T>(
    endpoint: string,
    formData: FormData,
    headers?: Record<string, string>
  ): Promise<HttpResult<T>> {
    return this.requestFormData<T>(endpoint, "POST", formData, headers);
  }

  async put<T>(
    endpoint: string,
    data?: unknown,
    headers?: Record<string, string>
  ): Promise<HttpResult<T>> {
    return this.request<T>(endpoint, "PUT", data, headers);
  }

  async delete<T>(
    endpoint: string,
    headers?: Record<string, string>
  ): Promise<HttpResult<T>> {
    return this.request<T>(endpoint, "DELETE", undefined, headers);
  }

  private async request<T>(
    endpoint: string,
    method: string,
    data?: unknown,
    headers?: Record<string, string>
  ): Promise<HttpResult<T>> {
    const url = `${this.baseUrl}${endpoint}`;
    // 401 が返ったときに、どのトークンが拒否されたかを siteTokenStore に伝えるため、送る時点の値を控える
    const sentToken = siteTokenStore.getSnapshot().token;
    const options: RequestInit = {
      method,
      headers: {
        ...this.defaultHeaders,
        ...authorizationHeader(sentToken),
        ...headers,
      },
    };

    if (data) {
      options.body = JSON.stringify(data);
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);
      options.signal = controller.signal;

      const response = await fetch(url, options);
      clearTimeout(timeoutId);

      if (!response.ok) {
        if (response.status === HTTP_UNAUTHORIZED) {
          siteTokenStore.handleUnauthorized(sentToken);
        }
        let responseData: unknown;
        try {
          responseData = await response.json();
        } catch (e) {}

        return err(ApiError.fromHttpError(response, responseData));
      }

      if (
        response.status === 204 ||
        response.headers.get("content-length") === "0"
      ) {
        return ok({} as T);
      }

      const responseData = await response.json();
      return ok(responseData as T);
    } catch (error) {
      if (error instanceof Error) {
        if (error.name === "AbortError") {
          return err(ApiError.fromTimeoutError());
        }

        if (error instanceof TypeError && error.message.includes("fetch")) {
          return err(ApiError.fromNetworkError(error));
        }
      }

      return err(ApiError.fromUnknownError(error));
    }
  }

  private async requestFormData<T>(
    endpoint: string,
    method: string,
    formData: FormData,
    _headers?: Record<string, string>
  ): Promise<HttpResult<T>> {
    const url = `${this.baseUrl}${endpoint}`;
    // 401 が返ったときに、どのトークンが拒否されたかを siteTokenStore に伝えるため、送る時点の値を控える
    const sentToken = siteTokenStore.getSnapshot().token;
    // Content-Type は付けない（ブラウザが multipart の境界文字列を含めて設定するため）
    const options: RequestInit = {
      method,
      headers: authorizationHeader(sentToken),
      body: formData,
    };

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);
      options.signal = controller.signal;

      const response = await fetch(url, options);
      clearTimeout(timeoutId);

      if (!response.ok) {
        if (response.status === HTTP_UNAUTHORIZED) {
          siteTokenStore.handleUnauthorized(sentToken);
        }
        let responseData: unknown;
        try {
          responseData = await response.json();
        } catch (e) {}

        return err(ApiError.fromHttpError(response, responseData));
      }

      if (
        response.status === 204 ||
        response.headers.get("content-length") === "0"
      ) {
        return ok({} as T);
      }

      const responseData = await response.json();
      return ok(responseData as T);
    } catch (error) {
      if (error instanceof Error) {
        if (error.name === "AbortError") {
          return err(ApiError.fromTimeoutError());
        }

        if (error instanceof TypeError && error.message.includes("fetch")) {
          return err(ApiError.fromNetworkError(error));
        }
      }

      return err(ApiError.fromUnknownError(error));
    }
  }
}
