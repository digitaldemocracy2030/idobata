/**
 * テーマの詳細を取得するフック
 *
 * 目的: テーマ、重要論点、課題・解決策、「その他の意見」を1回のリクエストで取得する。
 *       取得には端末の参加者の ID を付け、参加者自身の意見に isMine を付けてもらう（自分の意見には「私もそう思う」等の代わりに「この意見を直す・足す」を出すため。issue #177, #186）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "../services/api/apiClient";
import type {
  HiddenOpinions,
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
  /**
   * 管理者が非公開にした意見の件数（Issue #512）。
   * 注意: この項目より前のバックエンドは返さない
   */
  hiddenOpinions?: HiddenOpinions;
}

/**
 * テーマの詳細を取得する
 * @param themeId - テーマ ID
 * @returns 詳細・初回読み込み中かどうか・初回取得のエラーと、詳細を取り直す関数（refetch）
 */
export function useThemeDetail(themeId: string) {
  const [themeDetail, setThemeDetail] = useState<ThemeDetailResponse | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 最後に始めた取得の連番。応答が返ったとき、これと一致しなければ古い応答として捨てる */
  const latestRequestIdRef = useRef(0);
  /** 詳細を1度でも表示できたか。取り直しの失敗をエラーにするかの判断に使う */
  const hasDetailRef = useRef(false);

  /**
   * 詳細を取得する。考え方は useQuestionDetail の loadDetail と同じ
   * @param mode - "initial" は初回の取得（読み込み中にする）、"quiet" は取り直し。
   *               取り直しでは読み込み中にせず、失敗しても表示中の詳細を残す（開いているチャットが消えるため）
   */
  const loadDetail = useCallback(
    async (mode: "initial" | "quiet") => {
      latestRequestIdRef.current += 1;
      const requestId = latestRequestIdRef.current;
      if (mode === "initial") {
        hasDetailRef.current = false;
        setIsLoading(true);
        setError(null);
      }

      // 一回のリクエストですべてのデータを取得
      // 参加者の ID は、ユーザー情報の取得を待たずに使えるよう、端末に保存した値を直接読む
      const result = await apiClient.getThemeDetail(
        themeId,
        userIdManager.getUserId()
      );
      if (requestId !== latestRequestIdRef.current) return;

      if (result.isOk()) {
        hasDetailRef.current = true;
        setThemeDetail(result.value);
        setIsLoading(false);
        return;
      }

      console.error("Error fetching theme detail:", result.error);
      if (mode === "initial" || !hasDetailRef.current) {
        setError(`テーマの取得に失敗しました: ${result.error.message}`);
        setIsLoading(false);
      }
    },
    [themeId]
  );

  useEffect(() => {
    void loadDetail("initial");
  }, [loadDetail]);

  const refetch = useCallback(() => void loadDetail("quiet"), [loadDetail]);

  return { themeDetail, isLoading, error, refetch };
}
