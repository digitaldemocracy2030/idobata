/**
 * テーマの詳細を取得するフック
 *
 * 目的: テーマ、重要論点、課題・解決策、「その他の意見」を1回のリクエストで取得する。
 *       取得には端末の参加者の ID を付け、参加者自身の意見に isMine を付けてもらう（自分の意見には「私もそう思う」等の代わりに「この意見を直す・足す」を出すため。issue #177, #186）。
 */
import { useEffect, useState } from "react";
import { apiClient } from "../services/api/apiClient";
import type {
  OtherOpinions,
  Problem,
  Question,
  Solution,
  Theme,
  WithdrawnQuestion,
} from "../types";
import { userIdManager } from "../utils/userIdManager";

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

export function useThemeDetail(themeId: string) {
  const [themeDetail, setThemeDetail] = useState<ThemeDetailResponse | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchThemeDetail = async () => {
      setIsLoading(true);
      setError(null);

      // 一回のリクエストですべてのデータを取得
      // 参加者の ID は、ユーザー情報の取得を待たずに使えるよう、端末に保存した値を直接読む
      const result = await apiClient.getThemeDetail(
        themeId,
        userIdManager.getUserId()
      );

      if (!result.isOk()) {
        setError(`テーマの取得に失敗しました: ${result.error.message}`);
        console.error("Error fetching theme detail:", result.error);
        setIsLoading(false);
        return;
      }

      setThemeDetail(result.value);
      setIsLoading(false);
    };

    fetchThemeDetail();
  }, [themeId]);

  return { themeDetail, isLoading, error };
}
