/**
 * OpenRouter の利用上限到達バナー
 *
 * 目的: OpenRouter の APIキーが利用上限（Credit Limit）に達しているとき、管理画面の上部に
 *       AI の処理が失敗することを知らせる。方策・ダイジェスト・レポートの生成や意見の抽出は
 *       バックグラウンドで動き、失敗しても画面に結果が返らないため、ここでまとめて知らせる。
 * 注意: 状態を取得できなかった場合は、上限に達しているか分からないためバナーを出さない（エラーはログに残す）。
 *       状態は画面を開いたときに1回だけ取得する。
 */
import { AlertTriangle } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { apiClient } from "../../services/api/apiClient";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";

const CreditLimitBanner: React.FC = () => {
  const [creditLimitReached, setCreditLimitReached] = useState(false);

  useEffect(() => {
    // 画面を離れた後に応答が届いた場合は、状態を更新しない
    let isActive = true;
    void apiClient.getCreditStatus().then((result) => {
      if (!isActive) return;
      if (result.isErr()) {
        console.error(
          "OpenRouter の APIキーの利用上限の状態を取得できませんでした:",
          result.error
        );
        return;
      }
      setCreditLimitReached(result.value.creditLimitReached);
    });
    return () => {
      isActive = false;
    };
  }, []);

  if (!creditLimitReached) return null;

  return (
    <Alert variant="destructive" className="mb-6">
      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
      <AlertTitle>OpenRouter の APIキーの利用上限に達しています</AlertTitle>
      <AlertDescription>
        上限がリセットされるか上限を引き上げるまで、AI
        の処理（チャットの応答、意見の抽出、方策・ダイジェスト・レポートの生成など）は失敗します。参加者のチャット画面には「管理者にお問い合わせください」と表示されています。
      </AlertDescription>
    </Alert>
  );
};

export default CreditLimitBanner;
