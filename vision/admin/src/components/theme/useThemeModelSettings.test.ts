/**
 * テーマで使われるモデルを読み込むフックのテスト（Issue #568）
 *
 * 目的: テーマを切り替えたとき、読み込みが終わるまで前のテーマのモデルを出さないことを検証する。
 */
import { renderHook, waitFor } from "@testing-library/react";
import { ok } from "neverthrow";
import { expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import type { ThemeModelSettings } from "../../services/api/types";
import { useThemeModelSettings } from "./useThemeModelSettings";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: { getThemeModelSettings: vi.fn() },
}));

const inherited = { model: "社内-標準モデル", source: "system" } as const;
const settings: ThemeModelSettings = {
  stages: [],
  embedding: {
    ...inherited,
    inherited,
    selectableInTheme: false,
    searchableModels: [],
    needsRebuild: false,
  },
};

test("テーマを切り替えたら、読み込みが終わるまで前のテーマの結果を返さない", async () => {
  vi.mocked(apiClient.getThemeModelSettings)
    .mockResolvedValueOnce(ok(settings))
    .mockReturnValueOnce(new Promise(() => {}));
  const { result, rerender } = renderHook(
    ({ themeId }) => useThemeModelSettings(themeId),
    { initialProps: { themeId: "テーマA" } }
  );
  await waitFor(() => expect(result.current.settings).toEqual(settings));

  rerender({ themeId: "テーマB" });

  expect(result.current.settings).toBeNull();
});
