/**
 * 管理画面のダッシュボード
 *
 * 目的: 管理画面のトップページ。admin には OpenRouter API の利用状況も表示する（issue #256）。
 * 注意: 利用額の API は admin 専用のため、editor には利用状況のカードを置かない。
 */
import type { FC } from "react";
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
      {user?.role === "admin" && <OpenRouterUsageCard />}
    </div>
  );
};

export default Dashboard;
