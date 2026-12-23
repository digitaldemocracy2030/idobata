/**
 * LLM 呼び出しの記録を、openai パッケージより先に組み込む
 *
 * 目的: openai パッケージが fetch を使う設定（`openai/shims/web`）を読み込む前に、
 *       globalThis.fetch を記録用の fetch に差し替える。
 * 注意: run.ts の最初の import にすること。ES モジュールは import の順に評価されるため、
 *       このモジュールの後に `openai/shims/web` を読み込めば、openai は差し替えた fetch を使う。
 */
import { createLlmCallRecorder } from "./llmCallRecorder.js";

export const recorder = createLlmCallRecorder(
  globalThis.fetch.bind(globalThis)
);
globalThis.fetch = recorder.fetch;
