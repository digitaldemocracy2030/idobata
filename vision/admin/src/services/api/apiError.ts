export enum ApiErrorType {
  NETWORK_ERROR = "NETWORK_ERROR",
  NOT_FOUND = "NOT_FOUND",
  VALIDATION_ERROR = "VALIDATION_ERROR",
  SERVER_ERROR = "SERVER_ERROR",
  UNAUTHORIZED = "UNAUTHORIZED",
  FORBIDDEN = "FORBIDDEN",
  UNKNOWN_ERROR = "UNKNOWN_ERROR",
}

export class ApiError extends Error {
  type: ApiErrorType;
  status?: number;
  /** バックエンドが返したエラーの種類（例: LLM_PROVIDER_NOT_OPENROUTER）。画面の分岐に使う */
  code?: string;

  constructor(
    type: ApiErrorType,
    message: string,
    status?: number,
    code?: string
  ) {
    super(message);
    this.type = type;
    this.status = status;
    this.code = code;
    this.name = "ApiError";
  }
}
