/**
 * テーマで使われるモデルを読み込むフック（Issue #568）
 *
 * 注意: 取得に失敗したときは hasError を true にする。既定のモデルで補わない（実際と違うモデルを見せないため）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "../../services/api/apiClient";
import type { ThemeModelSettings } from "../../services/api/types";

interface ThemeModelSettingsState {
  /** 読み込み中・失敗したときは null */
  settings: ThemeModelSettings | null;
  hasError: boolean;
  /** 読み直す。モデルの選択を保存した後に呼ぶ */
  reload: () => Promise<void>;
}

/**
 * @param themeId - テーマの ID
 * @param version - 変えると読み直す（ほかのタブで保存したとき）
 */
export const useThemeModelSettings = (
  themeId: string | undefined,
  version = 0
): ThemeModelSettingsState => {
  // 読み込みの結果。別のテーマの結果を返さないよう、どのテーマのものかを持つ。失敗したら settings は null
  const [loaded, setLoaded] = useState<{
    themeId: string;
    settings: ThemeModelSettings | null;
  } | null>(null);
  // 最後に始めた読み込みの番号。古い応答で新しい結果を上書きしないために使う
  const latestRequestId = useRef(0);

  const reload = useCallback(async () => {
    if (!themeId) return;
    const requestId = ++latestRequestId.current;
    const result = await apiClient.getThemeModelSettings(themeId);
    if (requestId !== latestRequestId.current) return;
    if (result.isErr()) {
      console.error("Failed to load theme model settings:", result.error);
    }
    setLoaded({ themeId, settings: result.isOk() ? result.value : null });
  }, [themeId]);

  // version は、変わったら読み直すための合図
  useEffect(() => {
    void reload();
    return () => {
      // 画面を離れた・テーマを切り替えた後に届いた応答を反映しない
      latestRequestId.current += 1;
    };
  }, [reload, version]);

  const current = loaded?.themeId === themeId ? loaded : null;
  return {
    settings: current?.settings ?? null,
    hasError: current !== null && current.settings === null,
    reload,
  };
};
