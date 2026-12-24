/**
 * LLM の設定が足りないことの案内
 *
 * 目的: OpenRouter 以外の接続先で、API キーか用途ごとのモデルが足りないとき、ダッシュボードで管理者に知らせる
 *       （Issue #578）。足りないままだと、参加者がチャットを送ったときに初めてエラーで分かるため。
 * 注意: OpenRouter のときは出さない。API キーの案内は利用状況のカード（OpenRouterUsageCard）が出し、
 *       モデルは登録しなくても処理ごとの既定が使われるため。
 *       システム設定の API は admin 専用のため、admin のときだけ置くこと。
 */
import { useEffect, useState } from "react";
import type { FC } from "react";
import { Link } from "react-router-dom";
import { apiClient } from "../../services/api/apiClient";
import type { LlmModelTier, SystemConfig } from "../../services/api/types";

/** システム設定の「用途ごとのモデル」の欄の名前 */
const MODEL_LABELS: Record<LlmModelTier, string> = {
  standard: "標準のモデル",
  pro: "上位のモデル",
  visual: "図表のモデル",
};

/** 足りない設定を、管理者に見せる文にする。足りていれば空 */
const describeMissingSettings = (config: SystemConfig): string[] => {
  if (config.llm.kind === "openrouter") return [];

  const missing: string[] = [];
  if (config.llm.apiKeyUnreadable) {
    missing.push("保存した API キーを読み取れません。入れ直してください。");
  } else if (!config.llm.hasApiKey) {
    missing.push("API キーが登録されていません。");
  }

  const missingModels = (Object.keys(MODEL_LABELS) as LlmModelTier[])
    .filter((tier) => !config.models[tier])
    .map((tier) => MODEL_LABELS[tier]);
  if (missingModels.length > 0) {
    missing.push(
      `${missingModels.join("・")}が登録されていません。テーマでモデルを選んでいない処理は、エラーで止まります。`
    );
  }
  return missing;
};

const LlmSetupNotice: FC = () => {
  const [missing, setMissing] = useState<string[]>([]);

  useEffect(() => {
    // 画面を離れた後に応答が届いた場合は、状態を更新しない
    let isActive = true;
    void apiClient.getSystemConfig().then((result) => {
      if (!isActive) return;
      if (result.isErr()) {
        // 設定が足りないとは限らないので、案内は出さない
        console.error("システム設定を取得できませんでした:", result.error);
        return;
      }
      setMissing(describeMissingSettings(result.value));
    });
    return () => {
      isActive = false;
    };
  }, []);

  if (missing.length === 0) return null;

  return (
    <section
      aria-labelledby="llm-setup-notice-title"
      className="bg-yellow-50 text-yellow-900 rounded-lg p-6 mt-6"
    >
      <h2 id="llm-setup-notice-title" className="text-lg font-bold mb-2">
        LLM の設定が足りません
      </h2>
      <ul className="list-disc pl-5 space-y-1">
        {missing.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      <p className="mt-3">
        <Link to="/systemConfig/edit" className="underline">
          システム設定
        </Link>
        で登録してください。
      </p>
    </section>
  );
};

export default LlmSetupNotice;
