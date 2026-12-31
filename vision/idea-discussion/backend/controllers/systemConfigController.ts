/**
 * システム設定コントローラー
 *
 * 目的: LLM と埋め込みの接続先（OpenRouter・OpenAI 互換・Azure OpenAI）、段ごとのモデル、API キーを
 *       管理画面から取得・更新・削除する API と、接続先のモデルの一覧を取る API を提供する（Issue #552）。
 *       OpenRouter の利用上限・利用額を返す API も、ここに置く。
 * 注意: 設定の取得・更新・削除・モデルの一覧はadmin権限が必要（ルートでミドルウェアを適用すること）。
 *       利用上限の状態（getCreditStatus）はログイン中のユーザーなら取得できる。
 *       応答に API キーの全体は含めず、末尾だけを見せる。
 *       リクエストの本文は、ここで形を確かめてから llmConnectionService に渡す（境界での検証）。
 */

import type { Request, Response } from "express";
import OpenAI from "openai";
import {
  LLM_MODEL_TIERS,
  type LlmModelTier,
  type LlmProviderKind,
  isLlmProviderKind,
} from "../constants/llmProviders.js";
import {
  type ConnectionInput,
  type EmbeddingInput,
  LlmApiKeyNotConfiguredError,
  LlmSettingsConflictError,
  type LlmSettingsUpdate,
  LlmSettingsValidationError,
  connectionBaseURL,
  deleteLlmApiKey,
  findSavedConnectionFor,
  readLlmSettingsForDisplay,
} from "../services/llmConnectionService.js";
import { listUnusedLlmEnvNames } from "../services/llmEnvImport.js";
import { describeThemeModelsOverview } from "../services/modelSettingsService.js";
import {
  NotOpenRouterConnectionError,
  getOpenRouterCreditStatus,
  getOpenRouterUsage,
} from "../services/openRouterKeyStatusService.js";
import { describeOpenRouterModels } from "../services/openRouterModels.js";
import { updateLlmSettingsWithChangeLog } from "../services/systemModelChangeLogService.js";

/** モデルの一覧の問い合わせのタイムアウト（ミリ秒） */
const MODELS_LIST_TIMEOUT_MS = 15_000;

/** 値がプレーンなオブジェクトかを返す */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** 省略してよい文字列の欄を読む（null は「消す」の意味で通す） */
const readOptionalString = (
  record: Record<string, unknown>,
  field: string
): string | null | undefined => {
  const value = record[field];
  if (value === undefined || value === null) return value;
  if (typeof value !== "string") {
    throw new LlmSettingsValidationError(
      `${field} は文字列で指定してください。`
    );
  }
  return value;
};

/** 接続先（種類・URL・API キー）の入力を読む */
const parseConnectionInput = (
  value: unknown,
  label: string
): ConnectionInput => {
  if (!isRecord(value)) {
    throw new LlmSettingsValidationError(`${label}の接続先の形が違います。`);
  }
  if (!isLlmProviderKind(value.kind)) {
    throw new LlmSettingsValidationError(
      `${label}の接続先の種類は openrouter・openai-compatible・azure-openai のどれかにしてください。`
    );
  }
  const apiKey = readOptionalString(value, "apiKey");
  return {
    kind: value.kind,
    baseUrl: readOptionalString(value, "baseUrl"),
    // 空のキーは「入れ直さない」として扱う
    apiKey: apiKey?.trim() ? apiKey.trim() : undefined,
  };
};

/** 埋め込みの設定の入力を読む */
const parseEmbeddingInput = (value: unknown): EmbeddingInput => {
  if (!isRecord(value) || typeof value.useLlmConnection !== "boolean") {
    throw new LlmSettingsValidationError(
      "埋め込みの設定には useLlmConnection（true か false）が要ります。"
    );
  }
  const model = readOptionalString(value, "model");
  if (value.useLlmConnection) {
    return { useLlmConnection: true, model };
  }
  return {
    useLlmConnection: false,
    model,
    ...parseConnectionInput(value, "埋め込みの"),
  };
};

/** PUT /api/system-config の本文を読む */
const parseSettingsUpdate = (body: unknown): LlmSettingsUpdate => {
  if (!isRecord(body)) {
    throw new LlmSettingsValidationError("設定の形が違います。");
  }
  const update: LlmSettingsUpdate = {};
  if (body.llm !== undefined) {
    update.llm = parseConnectionInput(body.llm, "LLM ");
  }
  if (body.models !== undefined) {
    if (!isRecord(body.models)) {
      throw new LlmSettingsValidationError("models の形が違います。");
    }
    const models: Partial<Record<LlmModelTier, string | null>> = {};
    for (const tier of LLM_MODEL_TIERS) {
      const model = readOptionalString(body.models, tier);
      if (model !== undefined) models[tier] = model;
    }
    update.models = models;
  }
  if (body.embedding !== undefined) {
    update.embedding = parseEmbeddingInput(body.embedding);
  }
  // 本文の無い要求は空のオブジェクトで届く（middleware/jsonParser.ts）。何も保存しないのに成功を返さない
  if (Object.keys(update).length === 0) {
    throw new LlmSettingsValidationError("変更する設定がありません。");
  }
  return update;
};

/** 管理画面に返す設定（.env に残った LLM の設定の名前を添える） */
const buildSettingsResponse = async () => ({
  ...(await readLlmSettingsForDisplay()),
  unusedEnvNames: await listUnusedLlmEnvNames(),
});

/** 予期しないエラーを 500 で返す */
const respondInternalError = (res: Response, error: unknown) => {
  console.error("[SystemConfig] システム設定の処理に失敗しました:", error);
  res.status(500).json({
    message: error instanceof Error ? error.message : "Internal server error",
  });
};

/**
 * システム設定を取得する
 * 接続先・段ごとのモデル・埋め込みの設定と、API キーの末尾だけを返す
 */
export const getSystemConfig = async (_req: Request, res: Response) => {
  try {
    res.status(200).json(await buildSettingsResponse());
  } catch (error) {
    respondInternalError(res, error);
  }
};

/**
 * 個別にモデルを選んでいるテーマと、埋め込みの作り直しが必要なテーマを返す（Issue #568）
 *
 * GET /api/system-config/theme-models
 */
export const getThemeModelsOverview = async (_req: Request, res: Response) => {
  try {
    res.status(200).json(await describeThemeModelsOverview());
  } catch (error) {
    respondInternalError(res, error);
  }
};

/**
 * システム設定を更新する
 * 入力に誤りがあれば 400 で断り、何も保存しない。
 * 公開済みのテーマで使うモデルが変わるときは、テーマの変更履歴に残す
 */
export const updateSystemConfig = async (req: Request, res: Response) => {
  try {
    await updateLlmSettingsWithChangeLog(
      parseSettingsUpdate(req.body),
      req.user?.id
    );
    res.status(200).json(await buildSettingsResponse());
  } catch (error) {
    if (error instanceof LlmSettingsValidationError) {
      res.status(400).json({ message: error.message });
      return;
    }
    if (error instanceof LlmSettingsConflictError) {
      res.status(409).json({ message: error.message });
      return;
    }
    respondInternalError(res, error);
  }
};

/**
 * LLM の API キーを削除する
 * 削除後は API キー未設定の状態となる（管理画面から登録し直す）
 */
export const deleteOpenrouterApiKey = async (_req: Request, res: Response) => {
  try {
    await deleteLlmApiKey();
    res.status(200).json(await buildSettingsResponse());
  } catch (error) {
    respondInternalError(res, error);
  }
};

/**
 * 接続先のモデルの一覧を取得する（管理画面の「一覧を取得」。接続の確認も兼ねる）
 * 本文: { target: "llm" | "embedding", kind, baseUrl?, apiKey? }
 * API キーを入れなかったときは、保存したのと同じ接続先に限って保存済みのキーを使う。
 * 別の接続先へ保存済みのキーを送らないため、違えば 400 で断る。
 */
export const listProviderModels = async (req: Request, res: Response) => {
  let connection: { baseURL: string; apiKey: string };
  let kind: LlmProviderKind;
  try {
    const body: unknown = req.body;
    if (
      !isRecord(body) ||
      (body.target !== "llm" && body.target !== "embedding")
    ) {
      throw new LlmSettingsValidationError(
        "target は llm か embedding にしてください。"
      );
    }
    const input = parseConnectionInput(body, "");
    kind = input.kind;
    if (input.apiKey) {
      connection = {
        baseURL: connectionBaseURL(input.kind, input.baseUrl),
        apiKey: input.apiKey,
      };
    } else {
      const saved = await findSavedConnectionFor(
        body.target,
        input.kind,
        input.baseUrl
      );
      if (!saved) {
        throw new LlmSettingsValidationError(
          "保存した接続先と違うため、API キーを入力してください。"
        );
      }
      connection = saved;
    }
  } catch (error) {
    if (error instanceof LlmSettingsValidationError) {
      res.status(400).json({ message: error.message });
      return;
    }
    respondInternalError(res, error);
    return;
  }

  try {
    const client = new OpenAI({
      baseURL: connection.baseURL,
      apiKey: connection.apiKey,
      timeout: MODELS_LIST_TIMEOUT_MS,
      maxRetries: 0,
    });
    const page = await client.models.list();
    const models = page.data.map((model) => model.id).sort();
    res.status(200).json({
      models,
      // OpenRouter は件数が多いので、選びやすいよう単価・終了日・推奨を添える（Issue #568）
      ...(kind === "openrouter" ? describeOpenRouterModels(page.data) : {}),
    });
  } catch (error) {
    // 応答とログには、キーを含みうるエラーの全体を出さない（種類と HTTP の状態だけ）
    const status = error instanceof OpenAI.APIError ? error.status : undefined;
    console.error(
      "[SystemConfig] 接続先からモデルの一覧を取得できませんでした:",
      error instanceof Error ? error.name : typeof error,
      status ?? ""
    );
    res.status(502).json({
      message: status
        ? `接続先がモデルの一覧を返しませんでした（HTTP ${status}）。URL と API キーを確かめてください。`
        : "接続先に接続できませんでした。URL を確かめてください。",
    });
  }
};

/**
 * OpenRouter の APIキーが利用上限に達しているかを返す
 * 管理画面は、上限に達しているときに全ページの上部へバナーを表示する。
 * LLM の接続先が OpenRouter でなければ、OpenRouter の上限には達しないので false を返す。
 * OpenRouter から取得できない場合は、判定できないことを 502 で伝える。
 */
export const getCreditStatus = async (_req: Request, res: Response) => {
  try {
    const status = await getOpenRouterCreditStatus();
    res.status(200).json(status);
  } catch (error) {
    if (error instanceof NotOpenRouterConnectionError) {
      res.status(200).json({ creditLimitReached: false });
      return;
    }
    console.error(
      "[SystemConfig] OpenRouter の APIキーの状態を取得できませんでした:",
      error
    );
    res.status(502).json({
      message: "OpenRouter から APIキーの状態を取得できませんでした。",
    });
  }
};

/**
 * OpenRouter の APIキーの当月の利用額・上限・次のリセット日時を返す
 * 管理画面のダッシュボードに表示する。金額は USD 建て。
 * APIキーが未登録、または LLM の接続先が OpenRouter でなければ 404（画面が案内を出せるコード付き）、
 * OpenRouter から取得できない場合は 502 を返す。
 */
export const getUsage = async (_req: Request, res: Response) => {
  try {
    const usage = await getOpenRouterUsage();
    res.status(200).json(usage);
  } catch (error) {
    // APIキーの未登録は障害ではないため、ログを残さず画面に案内を出せるコードを返す
    if (error instanceof LlmApiKeyNotConfiguredError) {
      return res.status(404).json({
        message:
          "LLM の API キーが設定されていません。システム設定で登録してください。",
        code: "OPENROUTER_API_KEY_NOT_CONFIGURED",
      });
    }
    // OpenRouter 以外の接続先には、OpenRouter の利用額は無い
    if (error instanceof NotOpenRouterConnectionError) {
      return res.status(404).json({
        message:
          "LLM の接続先が OpenRouter ではないため、OpenRouter の利用額はありません。",
        code: "LLM_PROVIDER_NOT_OPENROUTER",
      });
    }
    console.error(
      "[SystemConfig] OpenRouter の APIキーの利用額を取得できませんでした:",
      error
    );
    res.status(502).json({
      message: "OpenRouter から APIキーの利用額を取得できませんでした。",
    });
  }
};
