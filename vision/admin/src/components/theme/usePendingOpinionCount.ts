/**
 * 管理者の確認を待つ意見の件数を取得するフック（Issue #512）
 *
 * 目的: 会の間に増えた確認待ちの意見に、テーマ編集ページを開いたままでも気づけるようにする。
 *       確認を忘れると、参加者の画面に意見が出ないままになるため。
 * 仕様: 開いたとき、意見の公開の状態を変えたとき（opinionsVersion が変わったとき）、その後は1分ごとに取得する。
 *       取得に失敗したら、前の件数を残し、次の回でやり直す。
 */
import { useEffect, useState } from "react";
import { apiClient } from "../../services/api/apiClient";

/** 件数を確かめ直す間隔（ミリ秒） */
const REFRESH_INTERVAL_MS = 60_000;

export const usePendingOpinionCount = (
  themeId: string | undefined,
  opinionsVersion: number
): number => {
  const [count, setCount] = useState(0);

  // opinionsVersion は、変わったら数え直すための合図
  useEffect(() => {
    if (!themeId) return;
    let isCurrent = true;
    const refresh = async () => {
      const result = await apiClient.getPendingOpinionCount(themeId);
      if (!isCurrent) return;
      result.match(setCount, (error) =>
        console.error("Failed to count pending opinions:", error)
      );
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => {
      isCurrent = false;
      clearInterval(timer);
    };
  }, [themeId, opinionsVersion]);

  return count;
};
