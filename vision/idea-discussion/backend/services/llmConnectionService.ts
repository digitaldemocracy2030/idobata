/**
 * LLM・埋め込みの接続先の設定サービス（Issue #552）
 *
 * 目的: 管理画面で選んだ接続先（OpenRouter・OpenAI 互換・Azure OpenAI）とモデルを、SystemConfig に
 *       暗号化して保存し、LLM と埋め込みの呼び出しに使う値（URL・API キー・モデル名）として返す。
 * 内容:
 *   - getLlmConnection / getEmbeddingConnection: 呼び出しに使う接続先
 *   - resolveTierModel: ステージの段（標準・上位・図表）に使うモデル
 *   - resolveEmbeddingModel: 埋め込みに使うモデル
 *   - readModelRegistration / pickTierModel / pickEmbeddingModel: 使うモデルと、それがどこで決まったか（Issue #568）。
 *     画面の表示と実際の呼び出しが食い違わないよう、resolveTierModel・resolveEmbeddingModel も同じ関数で決める
 *   - updateLlmSettings: 設定の保存（管理画面と、起動時の .env の取り込みが使う）
 *   - readLlmSettingsForDisplay: 管理画面に出す設定（API キーは末尾だけ）
 * 注意:
 *   - 設定は 60 秒キャッシュする。保存したら invalidateLlmSettingsCache を呼ぶ（updateLlmSettings は自分で呼ぶ）
 *   - 接続先の種類か URL を変えるときは、API キーを入れ直さないと保存しない。
 *     保存済みのキーを、別の送り先へ持ち出させないため
 *   - OpenRouter 以外で段のモデルが未登録なら、OpenRouter のモデル ID を黙って送らず、エラーで止める
 *   - LLM の API キーは、以前の版と同じ openrouterApiKey の欄に保存する（以前の版の DB をそのまま読むため）
 */

import {
  type LlmModelTier,
  type LlmProviderKind,
  isLlmProviderKind,
} from "../constants/llmProviders.js";
import {
  ALLOWED_EMBEDDING_MODELS,
  DEFAULT_EMBEDDING_MODEL,
} from "../constants/pipelineStages.js";
import SystemConfig from "../models/SystemConfig.js";
import type { ISystemConfig } from "../types/index.js";
import { deriveCollectionName } from "../utils/embeddingCollectionName.js";
import { decrypt, encrypt } from "./encryptionService.js";

/** 設定のキャッシュの有効期間 */
const CACHE_TTL_MS = 60 * 1000;

/** OpenRouter の API の URL（OpenRouter のときは固定） */
const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/** Azure OpenAI の v1 API の、リソースの URL に続くパス */
const AZURE_OPENAI_V1_PATH = "/openai/v1";

/** 画面に見せる API キーの末尾の文字数 */
const MASKED_KEY_SUFFIX_LENGTH = 4;

/** LLM か埋め込みの呼び出しに使う接続先 */
export interface LlmConnection {
  kind: LlmProviderKind;
  /** OpenAI SDK の baseURL に渡す URL（末尾の / は付けない） */
  baseURL: string;
  apiKey: string;
}

/**
 * LLM の API キーが登録されていないことを表すエラー
 * 導入直後など、障害ではない状態を呼び出し元が見分けるために使う。
 */
export class LlmApiKeyNotConfiguredError extends Error {
  constructor(target: "LLM" | "埋め込み" = "LLM") {
    super(
      `${target}の接続先の API キーが設定されていません。管理画面のシステム設定で登録してください。`
    );
    this.name = "LlmApiKeyNotConfiguredError";
  }
}

/** 管理画面のシステム設定で、用途ごとのモデルの欄に付けている名前 */
const MODEL_TIER_LABELS: Record<LlmModelTier, string> = {
  standard: "標準のモデル",
  pro: "上位のモデル",
  visual: "図表のモデル",
};

/** OpenRouter 以外の接続先で、段のモデルが登録されていないことを表すエラー */
export class LlmModelNotConfiguredError extends Error {
  readonly tier: LlmModelTier;

  constructor(tier: LlmModelTier) {
    super(
      `「${MODEL_TIER_LABELS[tier]}」が登録されていません。OpenRouter 以外の接続先では、管理画面のシステム設定の「用途ごとのモデル」で登録してください。`
    );
    this.name = "LlmModelNotConfiguredError";
    this.tier = tier;
  }
}

/**
 * 検索・クラスタリングで指定した埋め込みのモデルが、今の接続先で使えないことを表すエラー（API は 400 で断る）
 */
export class EmbeddingModelNotAllowedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmbeddingModelNotAllowedError";
  }
}

/** OpenRouter 以外の接続先で、埋め込みのモデルが登録されていないことを表すエラー */
export class EmbeddingModelNotConfiguredError extends Error {
  constructor() {
    super(
      "埋め込みのモデル名が設定されていません。OpenRouter 以外の接続先では、管理画面のシステム設定で埋め込みのモデル名を登録してください。"
    );
    this.name = "EmbeddingModelNotConfiguredError";
  }
}

/** 保存しようとした設定の誤り（管理画面に理由を出す） */
/**
 * 設定を読んでから書くまでに、別の保存で API キーが変わった
 * 保存済みのキーを別の接続先と組み合わせないため、保存を断る（管理画面で読み直してもらう）
 */
export class LlmSettingsConflictError extends Error {
  constructor() {
    super(
      "ほかの管理者が同時に設定を保存しました。ページを読み直してから、もう一度保存してください。"
    );
    this.name = "LlmSettingsConflictError";
  }
}

export class LlmSettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmSettingsValidationError";
  }
}

/** 接続先の入力（API キーを省くと、同じ接続先なら保存済みのキーを残す） */
export interface ConnectionInput {
  kind: LlmProviderKind;
  baseUrl?: string | null;
  apiKey?: string;
}

/** 埋め込みの設定の入力 */
export type EmbeddingInput =
  | { useLlmConnection: true; model?: string | null }
  | ({ useLlmConnection: false; model?: string | null } & ConnectionInput);

/** 保存する設定（省いた項目は変えない。モデルに null を渡すと登録を消す） */
export interface LlmSettingsUpdate {
  llm?: ConnectionInput;
  models?: Partial<Record<LlmModelTier, string | null>>;
  embedding?: EmbeddingInput;
  /** 起動時の .env の取り込みが付ける */
  envImportedAt?: Date;
}

/** 復号した設定 */
interface LlmSettings {
  llm: { kind: LlmProviderKind; baseUrl: string | null; apiKey: string | null };
  models: Record<LlmModelTier, string | null>;
  embedding: {
    useLlmConnection: boolean;
    kind: LlmProviderKind | null;
    baseUrl: string | null;
    apiKey: string | null;
    model: string | null;
  };
  /** 起動時に .env の設定を取り込んだ日時（取り込んでいなければ null） */
  envImportedAt: Date | null;
}

let cache: { settings: LlmSettings; expiresAt: number } | null = null;

/**
 * キャッシュを捨てた回数。DB を読んでいる間に捨てられたら、読んだ（古いかもしれない）設定をキャッシュしないために使う
 */
let cacheGeneration = 0;

/** 設定のキャッシュを捨て、次の呼び出しで DB から読み直させる */
export function invalidateLlmSettingsCache(): void {
  cache = null;
  cacheGeneration += 1;
}

/**
 * 暗号化した値の3つの欄（暗号文・IV・認証タグ）を復号する
 * @returns どの欄も無ければ null
 * @throws 一部の欄だけがある場合（保存の不整合。黙ってキーが無い扱いにしない）
 */
const decryptTriple = (
  label: string,
  encrypted: string | undefined,
  iv: string | undefined,
  tag: string | undefined
): string | null => {
  const setCount = [encrypted, iv, tag].filter(Boolean).length;
  if (setCount === 0) return null;
  if (setCount < 3 || !encrypted || !iv || !tag) {
    throw new Error(
      `SystemConfig の ${label} の暗号化の欄が不完全です（暗号文・IV・認証タグの3つが必要）`
    );
  }
  return decrypt(encrypted, iv, tag);
};

/** DB の文書から、段ごとに登録したモデルを読む */
const toTierModels = (
  doc: ISystemConfig | null
): Record<LlmModelTier, string | null> => ({
  standard: doc?.llmModelStandard ?? null,
  pro: doc?.llmModelPro ?? null,
  visual: doc?.llmModelVisual ?? null,
});

/** 埋め込みの接続先の種類 */
const embeddingKind = (settings: {
  llm: { kind: LlmProviderKind };
  embedding: { useLlmConnection: boolean; kind: LlmProviderKind | null };
}): LlmProviderKind =>
  settings.embedding.useLlmConnection
    ? settings.llm.kind
    : (settings.embedding.kind ?? settings.llm.kind);

/** 埋め込みの接続先の URL */
const embeddingBaseUrl = (settings: {
  llm: { baseUrl: string | null };
  embedding: { useLlmConnection: boolean; baseUrl: string | null };
}): string | null =>
  settings.embedding.useLlmConnection
    ? settings.llm.baseUrl
    : settings.embedding.baseUrl;

/** DB の文書から、復号した設定を作る */
const toSettings = (doc: ISystemConfig | null): LlmSettings => ({
  llm: {
    // 種類の欄が無いのは、OpenRouter に固定だった以前の版で保存した設定
    kind: doc?.llmProvider ?? "openrouter",
    baseUrl: doc?.llmBaseUrl ?? null,
    apiKey: decryptTriple(
      "LLM の API キー",
      doc?.openrouterApiKey,
      doc?.openrouterApiKeyIv,
      doc?.openrouterApiKeyTag
    ),
  },
  models: toTierModels(doc),
  embedding: {
    useLlmConnection: !doc?.embeddingUseSeparateConnection,
    kind: doc?.embeddingProvider ?? null,
    baseUrl: doc?.embeddingBaseUrl ?? null,
    apiKey: decryptTriple(
      "埋め込みの API キー",
      doc?.embeddingApiKey,
      doc?.embeddingApiKeyIv,
      doc?.embeddingApiKeyTag
    ),
    model: doc?.embeddingModel ?? null,
  },
  envImportedAt: doc?.envImportedAt ?? null,
});

/**
 * DB の文書から、接続先の種類・URL と、キーを保存しているかだけを読む（キーは復号しない）
 * 保存の検査と、管理画面の表示に使う。
 */
const toStoredState = (doc: ISystemConfig | null) => ({
  llm: {
    kind: doc?.llmProvider ?? ("openrouter" as LlmProviderKind),
    baseUrl: doc?.llmBaseUrl ?? null,
    hasKey: Boolean(
      doc?.openrouterApiKey ||
        doc?.openrouterApiKeyIv ||
        doc?.openrouterApiKeyTag
    ),
  },
  embedding: {
    useLlmConnection: !doc?.embeddingUseSeparateConnection,
    kind: doc?.embeddingProvider ?? null,
    baseUrl: doc?.embeddingBaseUrl ?? null,
    hasKey: Boolean(
      doc?.embeddingApiKey || doc?.embeddingApiKeyIv || doc?.embeddingApiKeyTag
    ),
  },
});

/** 設定を読む（60 秒キャッシュする） */
const loadSettings = async (): Promise<LlmSettings> => {
  if (cache && cache.expiresAt > Date.now()) {
    return cache.settings;
  }
  const generationAtRead = cacheGeneration;
  const doc = await SystemConfig.findOne().lean<ISystemConfig>();
  const settings = toSettings(doc);
  // 読んでいる間に保存・削除があれば、この設定は古いかもしれないのでキャッシュしない
  if (generationAtRead === cacheGeneration) {
    cache = { settings, expiresAt: Date.now() + CACHE_TTL_MS };
  }
  return settings;
};

/**
 * 入力した URL を検査し、保存する形（末尾の / を除いたもの）にする
 * @throws http・https 以外、URL として読めない、空の場合
 */
const normalizeBaseUrl = (kind: LlmProviderKind, raw: string): string => {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new LlmSettingsValidationError(
      `接続先の URL として読めません: ${raw}`
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new LlmSettingsValidationError(
      "接続先の URL は http: か https: で始めてください。"
    );
  }
  if (kind === "azure-openai") {
    // リソースの URL（https://<resource>.openai.azure.com）か v1 API の URL のどちらを入れても、v1 API の URL にする
    return `${url.origin}${AZURE_OPENAI_V1_PATH}`;
  }
  return url.href.replace(/\/+$/, "");
};

/** 種類と保存済みの URL から、呼び出しに使う URL を作る */
const toBaseURL = (kind: LlmProviderKind, baseUrl: string | null): string => {
  if (kind === "openrouter") return OPENROUTER_BASE_URL;
  if (!baseUrl) {
    // 保存時に URL を必須にしているので、ここに来るのは DB を直接書き換えたとき
    throw new Error(
      `SystemConfig の接続先（${kind}）に URL がありません。管理画面のシステム設定で登録し直してください。`
    );
  }
  return baseUrl;
};

/** LLM の呼び出しに使う接続先を返す */
export async function getLlmConnection(): Promise<LlmConnection> {
  const { llm } = await loadSettings();
  if (!llm.apiKey) throw new LlmApiKeyNotConfiguredError();
  return {
    kind: llm.kind,
    baseURL: toBaseURL(llm.kind, llm.baseUrl),
    apiKey: llm.apiKey,
  };
}

/** 埋め込みの呼び出しに使う接続先を返す（既定では LLM と同じ） */
export async function getEmbeddingConnection(): Promise<LlmConnection> {
  const { embedding } = await loadSettings();
  if (embedding.useLlmConnection) return getLlmConnection();
  if (!embedding.apiKey || !embedding.kind) {
    throw new LlmApiKeyNotConfiguredError("埋め込み");
  }
  return {
    kind: embedding.kind,
    baseURL: toBaseURL(embedding.kind, embedding.baseUrl),
    apiKey: embedding.apiKey,
  };
}

/**
 * 使うモデルが決まった場所（Issue #568）
 * - theme: テーマで選んだ
 * - system: システム設定で登録した
 * - default: コードの既定（OpenRouter だけ）
 * - unset: 決まっていない（OpenRouter 以外で未登録。呼び出すとエラーになる）
 */
export type ModelSource = "theme" | "system" | "default" | "unset";

/** 使うモデルと、それが決まった場所。未登録なら model は null */
export type ResolvedModel =
  | { model: string; source: Exclude<ModelSource, "unset"> }
  | { model: null; source: "unset" };

/** モデルを決めるのに使う、システム設定の登録内容（API キーを含まない） */
export interface ModelRegistration {
  llmKind: LlmProviderKind;
  models: Record<LlmModelTier, string | null>;
  embeddingKind: LlmProviderKind;
  embeddingBaseUrl: string | null;
  embeddingModel: string | null;
}

/** 復号した設定から、モデルを決めるのに使う登録内容を取り出す */
const toModelRegistration = (settings: LlmSettings): ModelRegistration => ({
  llmKind: settings.llm.kind,
  models: settings.models,
  embeddingKind: embeddingKind(settings),
  embeddingBaseUrl: embeddingBaseUrl(settings),
  embeddingModel: settings.embedding.model,
});

/**
 * モデルを決めるのに使う登録内容を読む（画面の表示に使う）
 * 注意: API キーを復号しない。キーを復号できなくなっても、透明性ページなどの表示を止めないため
 */
export async function readModelRegistration(): Promise<ModelRegistration> {
  const doc = await SystemConfig.findOne().lean<ISystemConfig>();
  const stored = toStoredState(doc);
  return {
    llmKind: stored.llm.kind,
    models: toTierModels(doc),
    embeddingKind: embeddingKind(stored),
    embeddingBaseUrl: embeddingBaseUrl(stored),
    embeddingModel: doc?.embeddingModel ?? null,
  };
}

/**
 * 段に使うモデルを決める
 * @param openRouterDefault - ステージの既定モデル（OpenRouter のモデル ID）
 */
export const pickTierModel = (
  registration: ModelRegistration,
  tier: LlmModelTier,
  openRouterDefault: string
): ResolvedModel => {
  const registered = registration.models[tier];
  if (registered) return { model: registered, source: "system" };
  if (registration.llmKind === "openrouter") {
    return { model: openRouterDefault, source: "default" };
  }
  return { model: null, source: "unset" };
};

/** 埋め込みのモデルをテーマで選べる接続先か（テーマの選択は OpenRouter のモデル ID なので、ほかでは使わない） */
export const isEmbeddingModelSelectableInTheme = (
  registration: ModelRegistration
): boolean => registration.embeddingKind === "openrouter";

/** OpenRouter で使える埋め込みのモデルか */
const isAllowedEmbeddingModel = (model: string): boolean =>
  (ALLOWED_EMBEDDING_MODELS as readonly string[]).includes(model);

/**
 * 埋め込みに使うモデルを決める
 * OpenRouter ではテーマ → システム設定 → 既定の順、それ以外ではシステム設定だけで決める
 * @param themeModel - テーマで選んだ埋め込みモデル（OpenRouter の ID）
 * 注意: OpenRouter で使えない名前がシステム設定に残っていることがある（.env から取り込んだ OpenAI の API のモデル名など）。
 *       その名前は使わず、管理画面のシステム設定で知らせる
 */
export const pickEmbeddingModel = (
  registration: ModelRegistration,
  themeModel: string | null | undefined
): ResolvedModel => {
  if (isEmbeddingModelSelectableInTheme(registration)) {
    if (themeModel) return { model: themeModel, source: "theme" };
    const registered = registration.embeddingModel;
    return registered && isAllowedEmbeddingModel(registered)
      ? { model: registered, source: "system" }
      : { model: DEFAULT_EMBEDDING_MODEL, source: "default" };
  }
  return registration.embeddingModel
    ? { model: registration.embeddingModel, source: "system" }
    : { model: null, source: "unset" };
};

/**
 * 今の接続先でモデルの埋め込みを保存するコレクション名を返す
 * 注意: OpenRouter 以外では、コレクション名に接続先も入れる。同じモデル名で接続先を変えたとき、
 *       前の接続先で作ったベクトルと混ぜず、作り直しを「生成済み」として飛ばさないため。
 */
const embeddingCollectionName = (
  registration: ModelRegistration,
  themeId: string,
  model: string
): string =>
  registration.embeddingKind === "openrouter"
    ? deriveCollectionName(themeId, model)
    : deriveCollectionName(themeId, model, {
        kind: registration.embeddingKind,
        baseUrl: registration.embeddingBaseUrl ?? "",
      });

/** テーマの埋め込みの状態を調べるのに使う項目 */
export interface EmbeddingThemeFields {
  id: string;
  embeddingModel?: string | null;
  collections: { model: string; collectionName: string }[];
}

/** 今使うモデルと接続先の埋め込みを保存するコレクション名。モデルが未登録なら null */
export const currentEmbeddingCollection = (
  registration: ModelRegistration,
  theme: EmbeddingThemeFields
): string | null => {
  const { model } = pickEmbeddingModel(registration, theme.embeddingModel);
  return model && embeddingCollectionName(registration, theme.id, model);
};

/** 作成済みの埋め込みのうち、今の設定で検索・クラスタリングに使えるモデル */
export const listSearchableEmbeddingModels = (
  registration: ModelRegistration,
  theme: EmbeddingThemeFields
): string[] => {
  const { model: currentModel } = pickEmbeddingModel(
    registration,
    theme.embeddingModel
  );
  return theme.collections
    .filter(({ model, collectionName }) => {
      const isUsable = isEmbeddingModelSelectableInTheme(registration)
        ? isAllowedEmbeddingModel(model)
        : model === currentModel;
      return (
        isUsable &&
        collectionName ===
          embeddingCollectionName(registration, theme.id, model)
      );
    })
    .map(({ model }) => model);
};

/**
 * ステージの段に使うモデルを返す
 * @param tier - ステージの段
 * @param openRouterDefault - ステージの既定モデル（OpenRouter のモデル ID）
 * @returns 段のモデルが登録されていればそれ。無ければ、OpenRouter のときだけステージの既定
 * @throws OpenRouter 以外で段のモデルが無い場合は LlmModelNotConfiguredError
 */
export async function resolveTierModel(
  tier: LlmModelTier,
  openRouterDefault: string
): Promise<string> {
  const { model } = pickTierModel(
    toModelRegistration(await loadSettings()),
    tier,
    openRouterDefault
  );
  if (model === null) throw new LlmModelNotConfiguredError(tier);
  return model;
}

/**
 * 埋め込みに使うモデルを返す
 * @param themeModel - テーマで選んだ埋め込みモデル（OpenRouter の ID）
 * @returns pickEmbeddingModel で決めたモデル
 * @throws OpenRouter 以外で埋め込みのモデルが無い場合は EmbeddingModelNotConfiguredError
 * 注意: OpenRouter 以外では、テーマの選択（OpenRouter の ID）は使わない
 */
export async function resolveEmbeddingModel(
  themeModel: string | null | undefined
): Promise<string> {
  const { model } = pickEmbeddingModel(
    toModelRegistration(await loadSettings()),
    themeModel
  );
  if (model === null) throw new EmbeddingModelNotConfiguredError();
  return model;
}

/**
 * 埋め込みを作る・探すときのモデルと、保存先のコレクション名を返す
 * @param themeId - テーマの ID
 * @param themeModel - テーマで選んだ埋め込みモデル（OpenRouter の ID）
 * @param requestedModel - 検索・クラスタリングの画面が指定したモデル（省略できる）
 * @throws EmbeddingModelNotAllowedError 指定したモデルが今の接続先で使えない場合
 * @throws EmbeddingModelNotConfiguredError OpenRouter 以外で埋め込みのモデルが無い場合
 */
export async function resolveEmbeddingTarget(
  themeId: string,
  themeModel: string | null | undefined,
  requestedModel?: string
): Promise<{ model: string; collectionName: string }> {
  const registration = toModelRegistration(await loadSettings());
  const { model: resolvedModel } = pickEmbeddingModel(registration, themeModel);
  if (resolvedModel === null) throw new EmbeddingModelNotConfiguredError();
  const model = requestedModel ?? resolvedModel;
  if (isEmbeddingModelSelectableInTheme(registration)) {
    if (requestedModel !== undefined && !isAllowedEmbeddingModel(model)) {
      throw new EmbeddingModelNotAllowedError(
        `model は次のいずれかを指定してください: ${ALLOWED_EMBEDDING_MODELS.join(", ")}`
      );
    }
  } else if (model !== resolvedModel) {
    throw new EmbeddingModelNotAllowedError(
      `この接続先で使う埋め込みのモデルは ${resolvedModel} です。model には ${resolvedModel} を指定するか、省略してください。`
    );
  }
  return {
    model,
    collectionName: embeddingCollectionName(registration, themeId, model),
  };
}

/** LLM の接続先の種類を返す（OpenRouter の利用額を問い合わせるかの判定に使う。キーが無くても返す） */
export async function getLlmProviderKind(): Promise<LlmProviderKind> {
  return (await loadSettings()).llm.kind;
}

/** 入力を検査し、保存する接続先の欄（種類・URL・暗号化したキー）を作る */
const buildConnectionFields = (
  input: ConnectionInput,
  current: {
    kind: LlmProviderKind | null;
    baseUrl: string | null;
    hasKey: boolean;
  },
  label: string
): {
  kind: LlmProviderKind;
  baseUrl: string | null;
  encryptedKey: ReturnType<typeof encrypt> | null;
} => {
  if (!isLlmProviderKind(input.kind)) {
    throw new LlmSettingsValidationError(
      `${label}の接続先の種類が正しくありません。`
    );
  }
  let baseUrl: string | null = null;
  if (input.kind !== "openrouter") {
    if (!input.baseUrl?.trim()) {
      throw new LlmSettingsValidationError(
        `${label}の接続先の URL を入力してください。`
      );
    }
    baseUrl = normalizeBaseUrl(input.kind, input.baseUrl);
  }
  const apiKey = input.apiKey?.trim();
  if (apiKey) {
    return { kind: input.kind, baseUrl, encryptedKey: encrypt(apiKey) };
  }
  // キーを入れていない: 同じ接続先で、保存済みのキーがあるときだけ認める
  const sameDestination =
    current.kind === input.kind && current.baseUrl === baseUrl;
  if (!sameDestination || !current.hasKey) {
    throw new LlmSettingsValidationError(
      sameDestination
        ? `${label}の接続先の API キーを入力してください。`
        : `${label}の接続先を変えたので、API キーを入れ直してください（保存済みのキーを別の送り先へ送らないため）。`
    );
  }
  return { kind: input.kind, baseUrl, encryptedKey: null };
};

/** モデル名の入力を保存する形にする（空なら登録を消す） */
const normalizeModelName = (value: string | null | undefined): string | null =>
  value?.trim() ? value.trim() : null;

/** 段のモデルを保存する欄の名前 */
const TIER_FIELDS: Record<LlmModelTier, keyof ISystemConfig> = {
  standard: "llmModelStandard",
  pro: "llmModelPro",
  visual: "llmModelVisual",
};

/**
 * 設定を保存する
 * プロバイダーの種類が変わるときは、一緒に送られなかったモデル名を消す
 * （前のプロバイダーのモデル名を、新しいプロバイダーに送らないため）
 * @throws 入力に誤りがある場合は LlmSettingsValidationError（何も保存しない）
 * @throws 読んでから書くまでに別の保存で API キーが変わった場合は LlmSettingsConflictError（何も保存しない）
 */
export async function updateLlmSettings(
  update: LlmSettingsUpdate
): Promise<void> {
  const doc = await SystemConfig.findOne().lean<ISystemConfig>();
  // 保存済みのキーは復号しない（暗号化の鍵が変わって読めなくても、新しいキーで登録し直せるようにするため）
  const current = toStoredState(doc);
  const set: Record<string, unknown> = {};
  const unset: Record<string, ""> = {};
  const assign = (field: string, value: unknown) => {
    if (value === null || value === undefined) {
      unset[field] = "";
    } else {
      set[field] = value;
      // 同じ欄を $set と $unset の両方に入れると、MongoDB が断る
      delete unset[field];
    }
  };

  if (update.llm) {
    const fields = buildConnectionFields(
      update.llm,
      {
        kind: current.llm.kind,
        baseUrl: current.llm.baseUrl,
        hasKey: current.llm.hasKey,
      },
      "LLM "
    );
    set.llmProvider = fields.kind;
    assign("llmBaseUrl", fields.baseUrl);
    if (fields.encryptedKey) {
      set.openrouterApiKey = fields.encryptedKey.encrypted;
      set.openrouterApiKeyIv = fields.encryptedKey.iv;
      set.openrouterApiKeyTag = fields.encryptedKey.tag;
    }
  }

  const nextLlmKind = update.llm?.kind ?? current.llm.kind;
  if (nextLlmKind !== current.llm.kind) {
    for (const field of Object.values(TIER_FIELDS)) unset[field] = "";
  }
  for (const [tier, value] of Object.entries(update.models ?? {})) {
    assign(TIER_FIELDS[tier as LlmModelTier], normalizeModelName(value));
  }

  const nextEmbeddingKind = embeddingKind({
    llm: { kind: nextLlmKind },
    embedding: update.embedding
      ? {
          useLlmConnection: update.embedding.useLlmConnection,
          kind: update.embedding.useLlmConnection
            ? null
            : update.embedding.kind,
        }
      : current.embedding,
  });
  if (nextEmbeddingKind !== embeddingKind(current)) unset.embeddingModel = "";

  if (update.embedding) {
    const embedding = update.embedding;
    if (embedding.model !== undefined) {
      assign("embeddingModel", normalizeModelName(embedding.model));
    }
    if (embedding.useLlmConnection) {
      // LLM と同じ接続先を使う: 別の接続先の欄は消す（使わないキーを残さない）
      set.embeddingUseSeparateConnection = false;
      for (const field of [
        "embeddingProvider",
        "embeddingBaseUrl",
        "embeddingApiKey",
        "embeddingApiKeyIv",
        "embeddingApiKeyTag",
      ]) {
        unset[field] = "";
      }
    } else {
      const fields = buildConnectionFields(
        embedding,
        {
          kind: current.embedding.useLlmConnection
            ? null
            : current.embedding.kind,
          baseUrl: current.embedding.baseUrl,
          hasKey: current.embedding.hasKey,
        },
        "埋め込みの"
      );
      set.embeddingUseSeparateConnection = true;
      set.embeddingProvider = fields.kind;
      assign("embeddingBaseUrl", fields.baseUrl);
      if (fields.encryptedKey) {
        set.embeddingApiKey = fields.encryptedKey.encrypted;
        set.embeddingApiKeyIv = fields.encryptedKey.iv;
        set.embeddingApiKeyTag = fields.encryptedKey.tag;
      }
    }
  }

  if (update.envImportedAt) set.envImportedAt = update.envImportedAt;

  const changes = {
    ...(Object.keys(set).length > 0 ? { $set: set } : {}),
    ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}),
  };
  if (!doc) {
    // まだ文書が無い: findOneAndUpdate + upsert で1件だけ作る
    await SystemConfig.findOneAndUpdate({}, changes, { upsert: true });
  } else {
    // 読んだときと API キー（暗号文）が同じときだけ書く。
    // 読んでから書くまでに別の保存でキーが変わっていれば、検証した「接続先とキーの組」が崩れているので断る
    const updated = await SystemConfig.findOneAndUpdate(
      {
        _id: doc._id,
        openrouterApiKey: doc.openrouterApiKey ?? { $exists: false },
        embeddingApiKey: doc.embeddingApiKey ?? { $exists: false },
      },
      changes
    );
    if (!updated) {
      invalidateLlmSettingsCache();
      throw new LlmSettingsConflictError();
    }
  }
  invalidateLlmSettingsCache();
}

/** LLM の API キーを消す（管理画面の「削除」） */
export async function deleteLlmApiKey(): Promise<void> {
  await SystemConfig.findOneAndUpdate(
    {},
    {
      $unset: {
        openrouterApiKey: "",
        openrouterApiKeyIv: "",
        openrouterApiKeyTag: "",
      },
    }
  );
  invalidateLlmSettingsCache();
}

/** API キーの末尾だけを見せる（例: "...cdef"） */
const maskApiKey = (key: string | null): string | null =>
  key ? `...${key.slice(-MASKED_KEY_SUFFIX_LENGTH)}` : null;

/** 管理画面に出す設定（API キーの全体は含めない） */
export interface LlmSettingsDisplay {
  llm: {
    kind: LlmProviderKind;
    baseUrl: string | null;
    hasApiKey: boolean;
    /** キーを保存しているが復号できない（暗号化の鍵が変わったなど。入れ直してもらう） */
    apiKeyUnreadable: boolean;
    apiKeyMasked: string | null;
  };
  models: Record<LlmModelTier, string | null>;
  embedding: {
    useLlmConnection: boolean;
    kind: LlmProviderKind | null;
    baseUrl: string | null;
    hasApiKey: boolean;
    /** キーを保存しているが復号できない */
    apiKeyUnreadable: boolean;
    apiKeyMasked: string | null;
    model: string | null;
  };
  /** 起動時に .env の設定を取り込んだ日時（ISO 8601。取り込んでいなければ null） */
  envImportedAt: string | null;
}

/**
 * 管理画面に出すキーの状態を作る
 * 復号できないキー（暗号化の鍵が変わったなど）は、エラーにせず「読めない」と返す。
 * 管理者がキーを入れ直して復旧できるようにするため（呼び出しに使う getLlmConnection は、読めなければエラーで止める）。
 */
const readKeyForDisplay = (
  label: string,
  encrypted: string | undefined,
  iv: string | undefined,
  tag: string | undefined
): {
  hasApiKey: boolean;
  apiKeyUnreadable: boolean;
  apiKeyMasked: string | null;
} => {
  if (!encrypted && !iv && !tag) {
    return { hasApiKey: false, apiKeyUnreadable: false, apiKeyMasked: null };
  }
  try {
    return {
      hasApiKey: true,
      apiKeyUnreadable: false,
      apiKeyMasked: maskApiKey(decryptTriple(label, encrypted, iv, tag)),
    };
  } catch (error) {
    console.error(
      "[SystemConfig] 保存済みの%sを復号できません（SYSTEM_CONFIG_ENCRYPTION_KEY が変わった可能性があります）: %s",
      label,
      error instanceof Error ? error.message : String(error)
    );
    return { hasApiKey: true, apiKeyUnreadable: true, apiKeyMasked: null };
  }
};

/** 管理画面に出す設定を返す（キーの復号に失敗してもエラーにしない） */
export async function readLlmSettingsForDisplay(): Promise<LlmSettingsDisplay> {
  const doc = await SystemConfig.findOne().lean<ISystemConfig>();
  const stored = toStoredState(doc);
  const embeddingKey = readKeyForDisplay(
    "埋め込みの API キー",
    doc?.embeddingApiKey,
    doc?.embeddingApiKeyIv,
    doc?.embeddingApiKeyTag
  );
  return {
    llm: {
      kind: stored.llm.kind,
      baseUrl: stored.llm.baseUrl,
      ...readKeyForDisplay(
        "LLM の API キー",
        doc?.openrouterApiKey,
        doc?.openrouterApiKeyIv,
        doc?.openrouterApiKeyTag
      ),
    },
    models: toTierModels(doc),
    embedding: {
      useLlmConnection: stored.embedding.useLlmConnection,
      kind: stored.embedding.useLlmConnection ? null : stored.embedding.kind,
      baseUrl: stored.embedding.useLlmConnection
        ? null
        : stored.embedding.baseUrl,
      ...embeddingKey,
      model: doc?.embeddingModel ?? null,
    },
    envImportedAt: doc?.envImportedAt?.toISOString() ?? null,
  };
}

/**
 * 保存済みの接続先と同じかを返す（モデルの一覧の取得で、保存済みのキーを使ってよいかの判定に使う）
 * @returns 同じ接続先なら保存済みの接続先。違えば null
 */
export async function findSavedConnectionFor(
  target: "llm" | "embedding",
  kind: LlmProviderKind,
  baseUrl: string | null | undefined
): Promise<LlmConnection | null> {
  const normalized =
    kind === "openrouter"
      ? null
      : baseUrl
        ? normalizeBaseUrl(kind, baseUrl)
        : null;
  const settings = await loadSettings();
  const saved =
    target === "llm" || settings.embedding.useLlmConnection
      ? settings.llm
      : {
          kind: settings.embedding.kind,
          baseUrl: settings.embedding.baseUrl,
          apiKey: settings.embedding.apiKey,
        };
  if (saved.kind !== kind || saved.baseUrl !== normalized || !saved.apiKey) {
    return null;
  }
  return { kind, baseURL: toBaseURL(kind, normalized), apiKey: saved.apiKey };
}

/** 入力した接続先から、呼び出しに使う URL を作る（モデルの一覧の取得で使う） */
export function connectionBaseURL(
  kind: LlmProviderKind,
  baseUrl: string | null | undefined
): string {
  if (kind === "openrouter") return OPENROUTER_BASE_URL;
  if (!baseUrl?.trim()) {
    throw new LlmSettingsValidationError("接続先の URL を入力してください。");
  }
  return normalizeBaseUrl(kind, baseUrl);
}
