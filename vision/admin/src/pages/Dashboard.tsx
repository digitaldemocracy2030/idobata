/**
 * 管理画面のダッシュボード
 *
 * 目的: 管理画面のトップページ。admin には、LLM の設定が足りないことの案内（Issue #578）と、
 *       OpenRouter API の利用状況（issue #256）も表示する。
 * 注意: どちらの API も admin 専用のため、editor には置かない。
 */
import type { FC } from "react";
import LlmSetupNotice from "../components/dashboard/LlmSetupNotice";
import OpenRouterUsageCard from "../components/dashboard/OpenRouterUsageCard";
import { useAuth } from "../contexts/AuthContext";

const Dashboard: FC = () => {
  const { user } = useAuth();

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">ダッシュボード</h1>
      <div className="bg-white shadow rounded-lg p-6">
        <p className="text-gray-600">
          ようこそ、いどばた管理画面へ。左側のナビゲーションから各機能にアクセスできます。
        </p>
      </div>
      {user?.role === "admin" && (
        <>
          <LlmSetupNotice />
          <OpenRouterUsageCard />
        </>
      )}
    </div>
  );
};

export default Dashboard;
