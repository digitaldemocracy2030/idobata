/**
 * .env の LLM・埋め込みの設定の扱い（Issue #552）
 *
 * 目的: 以前の版（v1.0）は、LLM と埋め込みの接続先・キー・モデルを .env で決めていた。
 *       この版では管理画面のシステム設定（DB）で決めるので、
 *       - 起動時に1回だけ、.env の設定を DB に取り込む（importLlmSettingsFromEnv）
 *       - .env に残った設定の名前を管理画面に知らせる（listUnusedLlmEnvNames）
 * 注意: 取り込むのは、DB に LLM の設定が無く、まだ一度も取り込んでいないときだけ。
 *       一度取り込んだ後は、管理者がキーを消しても .env から戻さない（管理画面の設定だけを使う）。
 *       値（URL やキー）は返さず、ログにも出さない。名前だけを扱う。
 */
import type { LlmProviderKind } from "../constants/llmProviders.js";
import SystemConfig from "../models/SystemConfig.js";
import type { ISystemConfig } from "../types/index.js";
import {
  type LlmSettingsUpdate,
  updateLlmSettings,
} from "./llmConnectionService.js";

/** 以前の版が LLM・埋め込みの設定に使っていた環境変数の名前 */
const LLM_ENV_NAMES = [
  "OPENROUTER_API_KEY",
  "LLM_BASE_URL",
  "LLM_API_KEY",
  "LLM_MODEL",
  "LLM_PRO_MODEL",
  "LLM_VISUAL_MODEL",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "EMBEDDING_MODEL",
] as const;

/**
 * 値が入っている LLM・埋め込みの環境変数の名前を返す
 * この版は、起動時に1回だけ取り込んだあとはこれらを読まないので、管理画面は「.env から消してよい」と案内する。
 * @param env - 環境変数（テストで差し替えるために受け取る）
 */
function listSetLlmEnvNames(env: NodeJS.ProcessEnv = process.env): string[] {
  return LLM_ENV_NAMES.filter((name) => Boolean(env[name]?.trim()));
}

/** v1.0 が LLM_MODEL・LLM_PRO_MODEL・LLM_VISUAL_MODEL の無いときに送っていたモデル */
const V1_DEFAULT_LLM_MODEL = "google/gemini-3.8-flash";

/** v1.0 の python-service が埋め込みに使っていた送り先（OpenAI の SDK の既定） */
const V1_EMBEDDING_BASE_URL = "https://api.openai.com/v1";

/** v1.0 の python-service の EMBEDDING_MODEL の既定 */
const V1_DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";

/** 取り込みの結果 */
export type LlmEnvImportResult =
  /** .env に LLM・埋め込みの設定が無い */
  | { status: "no-env" }
  /** DB に設定がある、または一度取り込んだ後なので、何も変えなかった */
  | { status: "already-configured"; unusedEnvNames: string[] }
  /** 取り込んだ（importedEnvNames が空なら、何も保存していない） */
  | { status: "imported"; importedEnvNames: string[]; warnings: string[] };

/** 値の入った環境変数を読む（空白だけは無いものとする） */
const readEnv = (env: NodeJS.ProcessEnv, name: string): string | undefined =>
  env[name]?.trim() || undefined;

/**
 * URL から接続先の種類を決める
 * openrouter.ai なら OpenRouter、*.openai.azure.com なら Azure OpenAI、それ以外は OpenAI 互換。
 * URL として読めないものは OpenAI 互換とし、保存の検査（updateLlmSettings）で断らせる。
 */
const detectKind = (baseUrl: string): LlmProviderKind => {
  let hostname: string;
  try {
    hostname = new URL(baseUrl).hostname;
  } catch {
    return "openai-compatible";
  }
  if (hostname === "openrouter.ai") return "openrouter";
  if (hostname.endsWith(".openai.azure.com")) return "azure-openai";
  return "openai-compatible";
};

/** DB に LLM の設定があるか、一度取り込んだ後か */
const isAlreadyConfigured = (doc: ISystemConfig | null): boolean =>
  Boolean(doc?.openrouterApiKey || doc?.llmProvider || doc?.envImportedAt);

/**
 * 使われていない（.env から消してよい）LLM・埋め込みの環境変数の名前を返す（管理画面の案内に使う）
 * DB に設定が無いとき（起動時の取り込みが失敗したとき）は、空にする。
 * 消してよいと案内すると、まだ DB に入っていない移行元を消させてしまうため。
 * @param env - 環境変数（テストで差し替えるために受け取る）
 */
export async function listUnusedLlmEnvNames(
  env: NodeJS.ProcessEnv = process.env
): Promise<string[]> {
  const setNames = listSetLlmEnvNames(env);
  if (setNames.length === 0) return [];
  const doc = await SystemConfig.findOne().lean<ISystemConfig>();
  return isAlreadyConfigured(doc) ? setNames : [];
}

/**
 * .env の LLM・埋め込みの設定を、DB に1回だけ取り込む（server.ts が起動時に呼ぶ）
 * @param env - 環境変数（テストで差し替えるために受け取る）
 * @throws LlmSettingsValidationError .env の URL が正しくない場合（何も保存しない）
 */
export async function importLlmSettingsFromEnv(
  env: NodeJS.ProcessEnv = process.env
): Promise<LlmEnvImportResult> {
  const setNames = listSetLlmEnvNames(env);
  if (setNames.length === 0) return { status: "no-env" };

  const doc = await SystemConfig.findOne().lean<ISystemConfig>();
  if (isAlreadyConfigured(doc)) {
    return { status: "already-configured", unusedEnvNames: setNames };
  }

  const update: LlmSettingsUpdate = {};
  const imported = new Set<string>();
  const warnings: string[] = [];

  // LLM の接続先: v1.0 は LLM_API_KEY を優先し、無ければ OPENROUTER_API_KEY を使っていた
  const baseUrl = readEnv(env, "LLM_BASE_URL");
  const keyName = readEnv(env, "LLM_API_KEY")
    ? "LLM_API_KEY"
    : readEnv(env, "OPENROUTER_API_KEY")
      ? "OPENROUTER_API_KEY"
      : null;
  if (keyName) {
    const kind = baseUrl ? detectKind(baseUrl) : "openrouter";
    update.llm = {
      kind,
      baseUrl: kind === "openrouter" ? null : baseUrl,
      apiKey: readEnv(env, keyName),
    };
    if (baseUrl) imported.add("LLM_BASE_URL");
    imported.add(keyName);
  } else if (baseUrl) {
    warnings.push(
      "LLM_BASE_URL はありますが、LLM_API_KEY も OPENROUTER_API_KEY も無いため、LLM の接続先は取り込みませんでした。管理画面のシステム設定で登録してください。"
    );
  }

  // 段のモデル
  const tierModels = [
    ["standard", "LLM_MODEL"],
    ["pro", "LLM_PRO_MODEL"],
    ["visual", "LLM_VISUAL_MODEL"],
  ] as const;
  // OpenRouter 以外では、段のモデルが無いと処理が止まる。v1.0 は無い段に V1_DEFAULT_LLM_MODEL を送っていたので、
  // 更新しても同じモデルで動き続けるよう、無い段にはそれを登録する
  const fillV1Default =
    update.llm !== undefined && update.llm.kind !== "openrouter";
  const filledNames: string[] = [];
  for (const [tier, name] of tierModels) {
    const model = readEnv(env, name);
    if (model) {
      update.models = { ...update.models, [tier]: model };
      imported.add(name);
    } else if (fillV1Default) {
      update.models = { ...update.models, [tier]: V1_DEFAULT_LLM_MODEL };
      filledNames.push(name);
    }
  }
  if (filledNames.length > 0) {
    warnings.push(
      `.env に ${filledNames.join(", ")} が無いため、v1.0 と同じ ${V1_DEFAULT_LLM_MODEL} を、.env で指定されていない用途のモデルとして登録しました。接続先で使えるモデルか、管理画面のシステム設定で確かめてください。`
    );
  }

  // 埋め込み: v1.0 の python-service は、OPENAI_API_KEY で OpenAI の API（OPENAI_BASE_URL があればそこ）に頼んでいた
  const embeddingKey = readEnv(env, "OPENAI_API_KEY");
  if (embeddingKey) {
    const embeddingBaseUrl =
      readEnv(env, "OPENAI_BASE_URL") ?? V1_EMBEDDING_BASE_URL;
    const embeddingKind = detectKind(embeddingBaseUrl);
    update.embedding = {
      useLlmConnection: false,
      kind: embeddingKind,
      baseUrl: embeddingKind === "openrouter" ? null : embeddingBaseUrl,
      apiKey: embeddingKey,
      model: readEnv(env, "EMBEDDING_MODEL") ?? V1_DEFAULT_EMBEDDING_MODEL,
    };
    imported.add("OPENAI_API_KEY");
    if (readEnv(env, "OPENAI_BASE_URL")) imported.add("OPENAI_BASE_URL");
    if (readEnv(env, "EMBEDDING_MODEL")) imported.add("EMBEDDING_MODEL");
  }

  const importedEnvNames = LLM_ENV_NAMES.filter((name) => imported.has(name));
  // 何も取り込めなかったときは、取り込んだ印も付けない（.env を直せば、次の起動で取り込む）
  if (importedEnvNames.length > 0) {
    await updateLlmSettings({ ...update, envImportedAt: new Date() });
  }
  return { status: "imported", importedEnvNames, warnings };
}
