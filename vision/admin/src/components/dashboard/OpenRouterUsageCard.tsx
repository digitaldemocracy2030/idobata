/**
 * OpenRouter API の利用状況カード
 *
 * 目的: 管理画面のダッシュボードに、OpenRouter の APIキーの当月の利用額・上限・残り・
 *       次のリセット日時を表示する（issue #256）。
 * 注意: 金額は OpenRouter の値のまま USD で表示する（円への換算はしない）。
 *       リセット日時は日本時間で表示する。利用額の API は admin 専用のため、admin のときだけ置くこと。
 *       APIキーが未登録（バックエンドが 404 を返す）のときは、エラーではなく登録を促す案内を出す。
 *       LLM の接続先が OpenRouter でない（404 と LLM_PROVIDER_NOT_OPENROUTER）ときは、カードを出さない（Issue #552）。
 */
import type React from "react";
import { useEffect, useState } from "react";
import { apiClient } from "../../services/api/apiClient";
import { ApiErrorType } from "../../services/api/apiError";
import type { LimitReset, OpenRouterUsage } from "../../services/api/types";

/** LLM の接続先が OpenRouter でないときに、利用額の API が返す code */
const NOT_OPENROUTER_CODE = "LLM_PROVIDER_NOT_OPENROUTER";

/** カードの見出し。region の名前にも使う */
const CARD_TITLE = "OpenRouter API の利用状況";

/** 見出しの要素の id（aria-labelledby で参照する） */
const CARD_TITLE_ID = "openrouter-usage-title";

/** リセット周期の表示名 */
const LIMIT_RESET_LABELS: Record<LimitReset, string> = {
  daily: "毎日リセット",
  weekly: "毎週リセット",
  monthly: "毎月リセット",
};

/** 金額を「$7.50」の形にする */
const formatUsd = (amount: number): string => `$${amount.toFixed(2)}`;

/** 日時を日本時間の「2027年1月1日 09:00」の形にする */
const resetDateFormatter = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "long",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** カードの表示状態 */
type UsageState =
  | { kind: "loading" }
  | { kind: "loaded"; usage: OpenRouterUsage }
  | { kind: "notConfigured"; message: string }
  /** LLM の接続先が OpenRouter でないので、OpenRouter の利用状況は当てはまらない */
  | { kind: "notApplicable" }
  | { kind: "failed"; message: string };

/** 上限の行の表示内容（リセット周期があれば括弧で添える） */
const formatLimit = (usage: OpenRouterUsage): string => {
  if (usage.limitUsd === null) return "設定なし";
  const amount = formatUsd(usage.limitUsd);
  return usage.limitReset === null
    ? amount
    : `${amount}（${LIMIT_RESET_LABELS[usage.limitReset]}）`;
};

/** 取得した利用状況を、項目名と値の一覧で表示する */
const UsageDetails: React.FC<{ usage: OpenRouterUsage }> = ({ usage }) => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
    <dt className="text-gray-600">当月の利用額</dt>
    <dd className="font-medium">{formatUsd(usage.usageMonthlyUsd)}</dd>
    <dt className="text-gray-600">上限</dt>
    <dd className="font-medium">{formatLimit(usage)}</dd>
    {usage.limitRemainingUsd !== null && (
      <>
        <dt className="text-gray-600">上限までの残り</dt>
        <dd className="font-medium">{formatUsd(usage.limitRemainingUsd)}</dd>
      </>
    )}
    {usage.nextResetAt !== null && (
      <>
        <dt className="text-gray-600">次のリセット（予定）</dt>
        <dd className="font-medium">
          {resetDateFormatter.format(new Date(usage.nextResetAt))}
        </dd>
      </>
    )}
  </dl>
);

const OpenRouterUsageCard: React.FC = () => {
  const [state, setState] = useState<UsageState>({ kind: "loading" });

  useEffect(() => {
    // 画面を離れた後に応答が届いた場合は、状態を更新しない
    let isActive = true;
    void apiClient.getUsage().then((result) => {
      if (!isActive) return;
      if (result.isErr()) {
        // APIキーの未登録（404）は障害ではないため、エラーとしては扱わず登録を促す
        if (result.error.code === NOT_OPENROUTER_CODE) {
          setState({ kind: "notApplicable" });
          return;
        }
        if (result.error.type === ApiErrorType.NOT_FOUND) {
          setState({ kind: "notConfigured", message: result.error.message });
          return;
        }
        console.error(
          "OpenRouter の APIキーの利用額を取得できませんでした:",
          result.error
        );
        setState({ kind: "failed", message: result.error.message });
        return;
      }
      setState({ kind: "loaded", usage: result.value });
    });
    return () => {
      isActive = false;
    };
  }, []);

  if (state.kind === "notApplicable") {
    return null;
  }

  return (
    <section
      aria-labelledby={CARD_TITLE_ID}
      className="bg-white shadow rounded-lg p-6 mt-6"
    >
      <h2 id={CARD_TITLE_ID} className="text-lg font-bold mb-4">
        {CARD_TITLE}
      </h2>
      {state.kind === "loading" && (
        <p className="text-gray-600">読み込み中です…</p>
      )}
      {state.kind === "notConfigured" && (
        <p className="text-gray-600">{state.message}</p>
      )}
      {state.kind === "failed" && (
        <p className="text-destructive" role="alert">
          {state.message}
        </p>
      )}
      {state.kind === "loaded" && (
        <>
          <UsageDetails usage={state.usage} />
          <p className="text-gray-500 text-sm mt-4">
            金額は OpenRouter
            の値（米ドル）です。当月の利用額は、UTC（協定世界時）の月ごとに集計されます。次のリセット日時は、OpenRouter
            のリセットの規則（日付は
            UTC（協定世界時）で数えます）から計算した予定です。
          </p>
        </>
      )}
    </section>
  );
};

export default OpenRouterUsageCard;
