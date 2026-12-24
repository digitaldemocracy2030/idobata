/**
 * OpenRouter の APIキーの状態取得サービス
 *
 * 目的: OpenRouter の GET /api/v1/key を呼び、設定済みの APIキーについて次を返す。
 *       - 利用上限（Credit Limit）に達しているか（管理画面のバナー表示に使う。issue #255）
 *       - 当月の利用額・上限・残り・次のリセット日時（管理画面のダッシュボードに使う。issue #256）
 * 注意: GET /api/v1/key は通常の APIキーで呼べる（管理キーは不要）。
 *       金額は USD 建てで、上限が未設定なら limit / limit_remaining / limit_reset は null になる。
 *       上限は UTC の暦で区切ってリセットされる（日: 毎日 00:00、週: 月曜 00:00、月: 1日 00:00）。
 *       LLM の接続先が OpenRouter でないときは、ほかの接続先のキーを OpenRouter へ送らないよう、
 *       問い合わせずに NotOpenRouterConnectionError を投げる（Issue #552）。
 *       参考: https://openrouter.ai/docs/api/api-reference/api-keys/get-current-api-key
 *             https://openrouter.ai/docs/api-reference/limits
 */
import axios from "axios";
import {
  getLlmConnection,
  getLlmProviderKind,
} from "./llmConnectionService.js";

/**
 * LLM の接続先が OpenRouter でないため、OpenRouter の利用額・上限を問い合わせられないことを表すエラー
 * 呼び出し元は、障害ではなく「この接続先には当てはまらない」として扱う。
 */
export class NotOpenRouterConnectionError extends Error {
  constructor() {
    super(
      "LLM の接続先が OpenRouter ではないため、OpenRouter の利用額・上限はありません"
    );
    this.name = "NotOpenRouterConnectionError";
  }
}

/** 呼び出しに使っている APIキー自身の情報を返す OpenRouter のエンドポイント */
const OPENROUTER_KEY_ENDPOINT = "https://openrouter.ai/api/v1/key";

/** OpenRouter への問い合わせのタイムアウト（ミリ秒） */
const OPENROUTER_KEY_TIMEOUT_MS = 10_000;

/** OpenRouter の上限のリセット周期 */
const LIMIT_RESETS = ["daily", "weekly", "monthly"] as const;
export type LimitReset = (typeof LIMIT_RESETS)[number];

/** 1日のミリ秒数 */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Date#getUTCDay() における月曜日 */
const MONDAY = 1;

/** 1週間の日数 */
const DAYS_PER_WEEK = 7;

/** APIキーの利用上限の状態 */
export interface OpenRouterCreditStatus {
  /** 利用上限が設定されており、残りが 0 以下なら true */
  creditLimitReached: boolean;
}

/** APIキーの利用額と上限（金額は USD） */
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

/** GET /api/v1/key の応答から読み取った値 */
interface OpenRouterKeyInfo {
  limit: number | null;
  limitRemaining: number | null;
  limitReset: LimitReset | null;
  usageMonthly: number;
}

/**
 * 値が数値または null かを判定する
 * @param value - OpenRouter の応答から取り出した値
 */
function isNumberOrNull(value: unknown): value is number | null {
  return value === null || typeof value === "number";
}

/**
 * 値が OpenRouter のリセット周期または null かを判定する
 * @param value - OpenRouter の応答から取り出した値
 */
function isLimitResetOrNull(value: unknown): value is LimitReset | null {
  return (
    value === null || LIMIT_RESETS.some((limitReset) => limitReset === value)
  );
}

/**
 * 応答本文から data オブジェクトを取り出す
 * @param body - GET /api/v1/key の応答本文
 * @throws data が無い場合
 */
function extractKeyData(body: unknown): Record<string, unknown> {
  if (
    typeof body !== "object" ||
    body === null ||
    !("data" in body) ||
    typeof body.data !== "object" ||
    body.data === null
  ) {
    throw new Error(
      "OpenRouter の GET /api/v1/key の応答に data がありません。"
    );
  }
  return { ...body.data };
}

/**
 * 上限到達の判定に使う limit_remaining だけを検証して取り出す
 * バナーの判定を、利用額の表示にしか使わない項目の有無に左右させないため、ほかの項目は見ない。
 * @param data - GET /api/v1/key の応答の data
 * @throws limit_remaining が数値でも null でもない場合
 */
function parseLimitRemaining(data: Record<string, unknown>): number | null {
  const { limit_remaining } = data;
  if (!isNumberOrNull(limit_remaining)) {
    throw new Error(
      "OpenRouter の GET /api/v1/key の応答に limit_remaining（数値または null）がありません。"
    );
  }
  return limit_remaining;
}

/**
 * 利用額の表示に使う値を検証して取り出す
 * @param data - GET /api/v1/key の応答の data
 * @throws limit / limit_remaining / limit_reset / usage_monthly の形が想定と違う場合
 */
function parseKeyInfo(data: Record<string, unknown>): OpenRouterKeyInfo {
  const { limit, limit_remaining, limit_reset, usage_monthly } = data;
  if (
    !isNumberOrNull(limit) ||
    !isNumberOrNull(limit_remaining) ||
    !isLimitResetOrNull(limit_reset) ||
    typeof usage_monthly !== "number"
  ) {
    throw new Error(
      "OpenRouter の GET /api/v1/key の応答の limit / limit_remaining / limit_reset / usage_monthly の形が想定と違います。"
    );
  }
  return {
    limit,
    limitRemaining: limit_remaining,
    limitReset: limit_reset,
    usageMonthly: usage_monthly,
  };
}

/**
 * 設定済みの APIキーで GET /api/v1/key を呼び、応答の data を返す
 * @throws NotOpenRouterConnectionError LLM の接続先が OpenRouter でない場合（問い合わせない）
 * @throws APIキーが未設定・OpenRouter への通信に失敗・応答に data が無い場合
 */
async function fetchKeyData(): Promise<Record<string, unknown>> {
  // キーの有無より先に種類を見る（OpenRouter 以外の接続先でキーを消した後も、「当てはまらない」と返すため）
  if ((await getLlmProviderKind()) !== "openrouter") {
    throw new NotOpenRouterConnectionError();
  }
  const connection = await getLlmConnection();
  // 種類を確かめてからキーを取るまでに、管理者が接続先を変えたかもしれない。
  // 送る直前に、取ったキーが OpenRouter の接続先のものかを確かめる（別の接続先のキーを OpenRouter へ送らないため）
  if (connection.kind !== "openrouter") {
    throw new NotOpenRouterConnectionError();
  }
  const response = await axios
    .get(OPENROUTER_KEY_ENDPOINT, {
      headers: { Authorization: `Bearer ${connection.apiKey}` },
      timeout: OPENROUTER_KEY_TIMEOUT_MS,
    })
    .catch((error: unknown) => {
      // axios のエラーは、送った Authorization ヘッダーを config と request に持つ。呼び出し元がログに出しても
      // APIキーが残らないよう、理由だけのエラーにする（Node はログに cause も出すので、cause にも付けない）
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`OpenRouter に問い合わせできませんでした: ${reason}`);
    });
  return extractKeyData(response.data);
}

/**
 * 次に上限がリセットされる日時を、UTC の暦で計算する
 * @param limitReset - 上限のリセット周期
 * @param now - 基準にする現在時刻
 * @returns 次のリセット日時。リセットしないなら null
 */
function computeNextResetAt(
  limitReset: LimitReset | null,
  now: Date
): Date | null {
  // 当日の 00:00 UTC
  const startOfToday = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate()
  );
  switch (limitReset) {
    case null:
      return null;
    case "daily":
      return new Date(startOfToday + MS_PER_DAY);
    case "weekly": {
      // 次の月曜日までの日数（今日が月曜日なら翌週の月曜日）
      const daysUntilMonday =
        (DAYS_PER_WEEK + MONDAY - now.getUTCDay()) % DAYS_PER_WEEK ||
        DAYS_PER_WEEK;
      return new Date(startOfToday + daysUntilMonday * MS_PER_DAY);
    }
    case "monthly":
      // Date.UTC は月の繰り上がり（12月 → 翌年1月）を自動で処理する
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    default: {
      const exhaustive: never = limitReset;
      throw new Error(`未知のリセット周期です: ${String(exhaustive)}`);
    }
  }
}

/**
 * 設定済みの OpenRouter APIキーが利用上限に達しているかを取得する
 * @returns 利用上限の状態
 * @throws APIキーが未設定・OpenRouter への通信に失敗・応答の形が想定と違う場合
 */
export async function getOpenRouterCreditStatus(): Promise<OpenRouterCreditStatus> {
  const limitRemaining = parseLimitRemaining(await fetchKeyData());
  // 上限が未設定（null）なら、上限に達することはない
  return {
    creditLimitReached: limitRemaining !== null && limitRemaining <= 0,
  };
}

/**
 * 設定済みの OpenRouter APIキーの利用額・上限・次のリセット日時を取得する
 * 注意: 次のリセット日時は OpenRouter から受け取るのではなく、ドキュメントにあるリセットの規則
 *       （UTC の暦: 日は毎日 00:00、週は月曜 00:00、月は1日 00:00）から計算した予定である。
 * @param now - 次のリセット日時の計算に使う現在時刻（テストで固定するために受け取る）
 * @returns 利用額と上限
 * @throws APIキーが未設定・OpenRouter への通信に失敗・応答の形が想定と違う場合
 */
export async function getOpenRouterUsage(
  now: Date = new Date()
): Promise<OpenRouterUsage> {
  const keyInfo = parseKeyInfo(await fetchKeyData());
  const nextResetAt = computeNextResetAt(keyInfo.limitReset, now);
  return {
    limitUsd: keyInfo.limit,
    limitRemainingUsd: keyInfo.limitRemaining,
    limitReset: keyInfo.limitReset,
    usageMonthlyUsd: keyInfo.usageMonthly,
    nextResetAt: nextResetAt === null ? null : nextResetAt.toISOString(),
  };
}
