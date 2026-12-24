/**
 * 保存済みの LLM の接続先の種類と、モデルの一覧を読み込むフック（Issue #568）
 *
 * 目的: テーマの画面の、モデルの選択欄と費用の目安に使う。
 * 注意: API キーが未登録・復号できないときは、問い合わせずに一覧なしとする（モデル名は手で入力できる）。
 */
import { useEffect, useState } from "react";
import { apiClient } from "../../services/api/apiClient";
import type { LlmProviderKind } from "../../services/api/types";
import type { ModelListResult } from "../../utils/modelList";

/** 接続先の種類と、モデルの一覧 */
export interface ProviderModelsState {
  /** 読み込み前・失敗したときは null */
  providerKind: LlmProviderKind | null;
  list: ModelListResult;
}

export const useProviderModels = (): ProviderModelsState => {
  const [state, setState] = useState<ProviderModelsState>({
    providerKind: null,
    list: { kind: "loading" },
  });

  useEffect(() => {
    // 画面を離れた後に応答が届いても、状態を書き換えない
    let isCancelled = false;
    const load = async () => {
      const config = await apiClient.getSystemConfig();
      if (isCancelled) return;
      if (config.isErr()) {
        console.error("Failed to load system config:", config.error);
        setState({
          providerKind: null,
          list: { kind: "failed", message: config.error.message },
        });
        return;
      }
      const { kind, baseUrl, hasApiKey, apiKeyUnreadable } = config.value.llm;
      if (!hasApiKey || apiKeyUnreadable) {
        setState({ providerKind: kind, list: { kind: "idle" } });
        return;
      }
      setState({ providerKind: kind, list: { kind: "loading" } });
      const result = await apiClient.listProviderModels({
        target: "llm",
        kind,
        ...(baseUrl ? { baseUrl } : {}),
      });
      if (isCancelled) return;
      setState({
        providerKind: kind,
        list: result.match(
          (models): ModelListResult => ({ kind: "loaded", ...models }),
          (error): ModelListResult => ({
            kind: "failed",
            message: error.message,
          })
        ),
      });
    };
    void load();
    return () => {
      isCancelled = true;
    };
  }, []);

  return state;
};
