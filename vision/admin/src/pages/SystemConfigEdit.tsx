/**
 * システム設定編集ページ
 *
 * 目的: LLM と埋め込みの接続先（OpenRouter・OpenAI 互換・Azure OpenAI）、API キー、
 *       段（標準・上位・図表）ごとのモデルを、admin 画面から登録・変更する（Issue #552）。
 * 注意: API キーの実値はサーバーから返されない。末尾だけを表示する。
 *       登録済みのキーは「設定済み」と出し、「再設定」を押すまで入力欄を出さない（空欄だと未設定に見えるため）。
 *       キーは欄の横のボタンで接続先と一緒に保存でき、そのとき、ほかの欄の未保存の入力は残す。
 *       キーを入れずに保存すると、登録済みのキーを変えない。接続先の種類か URL を変えるときは、
 *       キーを入れ直さないとサーバーが保存を断る（登録済みのキーを別の送り先へ送らないため）。
 *       モデルの一覧は、画面を開いたときと保存した後に、保存済みの接続先から自動で取り、モデルの欄の候補にする。
 *       「モデルの一覧を取得」は、入力中の接続先に問い合わせる（保存する前の接続の確認も兼ねる）。
 *       admin には、接続先が OpenRouter のとき OpenRouter API の利用状況も表示する（issue #256）。
 */

import { useEffect, useRef, useState } from "react";
import type { FC, ReactNode } from "react";
import OpenRouterUsageCard from "../components/dashboard/OpenRouterUsageCard";
import { useAuth } from "../contexts/AuthContext";
import { apiClient } from "../services/api/apiClient";
import type {
  ConnectionPayload,
  LlmModelTier,
  LlmProviderKind,
  SystemConfig,
  UpdateSystemConfigPayload,
} from "../services/api/types";

/** 接続先の種類と、画面に出す名前 */
const PROVIDER_OPTIONS: { kind: LlmProviderKind; label: string }[] = [
  { kind: "openrouter", label: "OpenRouter" },
  {
    kind: "openai-compatible",
    label: "OpenAI 互換（OpenAI・LiteLLM・Ollama など）",
  },
  { kind: "azure-openai", label: "Azure OpenAI" },
];

/** 種類ごとの、URL とモデルの入れ方の説明 */
const PROVIDER_HELP: Record<LlmProviderKind, ReactNode> = {
  openrouter: (
    <>
      <a
        href="https://openrouter.ai/"
        target="_blank"
        rel="noopener noreferrer"
        className="text-blue-600 hover:underline"
      >
        OpenRouter
        <span className="sr-only">（新しいタブで開く）</span>
      </a>{" "}
      で API キーを取得してください。
    </>
  ),
  "openai-compatible":
    "OpenAI と同じ形式の API の URL を入れてください（例: https://api.openai.com/v1）。",
  "azure-openai":
    "リソースの URL を入れてください（例: https://<リソース名>.openai.azure.com）。モデルの欄にはデプロイ名を入れます。一覧を取れないときは、手で入力してください。",
};

/** 段と、画面に出す名前・使う処理 */
const TIER_FIELDS: { tier: LlmModelTier; label: string; usage: string }[] = [
  {
    tier: "standard",
    label: "標準のモデル",
    usage: "チャット・論点の生成・レポートなど",
  },
  { tier: "pro", label: "上位のモデル", usage: "意見の抽出・論点との紐付け" },
  { tier: "visual", label: "図表のモデル", usage: "ビジュアルレポート" },
];

/** 接続先の入力欄の値 */
interface ConnectionForm {
  kind: LlmProviderKind;
  baseUrl: string;
  /** 入力中のキー。null は、入れ直さない（登録済みのキーのまま） */
  apiKey: string | null;
}

/** 接続先の区別 */
type ConnectionTarget = "llm" | "embedding";

/** キーの保存の結果（キーの欄のそばに出す） */
interface KeyNotice {
  target: ConnectionTarget;
  kind: "saved" | "failed";
  message: string;
}

/** モデルの一覧の取得の結果 */
type ListResult =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "loaded"; models: string[] }
  | { kind: "failed"; message: string };

/** 画面全体の入力欄の値 */
interface SettingsForms {
  llm: ConnectionForm;
  models: Record<LlmModelTier, string>;
  embeddingUsesLlm: boolean;
  embedding: ConnectionForm;
  embeddingModel: string;
}

/** 保存済みの設定から、入力欄の値を作る */
const toForms = (config: SystemConfig): SettingsForms => ({
  llm: {
    kind: config.llm.kind,
    baseUrl: config.llm.baseUrl ?? "",
    apiKey: null,
  },
  models: {
    standard: config.models.standard ?? "",
    pro: config.models.pro ?? "",
    visual: config.models.visual ?? "",
  },
  embeddingUsesLlm: config.embedding.useLlmConnection,
  embedding: {
    kind: config.embedding.kind ?? "openai-compatible",
    baseUrl: config.embedding.baseUrl ?? "",
    apiKey: null,
  },
  embeddingModel: config.embedding.model ?? "",
});

/** 入力欄の値から、送る接続先を作る（キーが空なら送らない＝登録済みのキーのまま） */
const toConnectionPayload = (form: ConnectionForm): ConnectionPayload => {
  const apiKey = form.apiKey?.trim();
  return {
    kind: form.kind,
    ...(form.kind === "openrouter" ? {} : { baseUrl: form.baseUrl.trim() }),
    ...(apiKey ? { apiKey } : {}),
  };
};

/** 入力中の接続先（種類・URL）が、保存済みのものと同じか。同じときだけ、登録済みのキーを使える */
const isSameConnection = (form: ConnectionForm, saved: ConnectionForm) =>
  form.kind === saved.kind &&
  (form.kind === "openrouter" || form.baseUrl.trim() === saved.baseUrl);

/**
 * 埋め込みに実際に使う接続先とモデル（変わったかどうかの比較に使う）
 * LLM と同じ接続先を使うときは、LLM の接続先を見る。
 */
const embeddingTarget = (config: SystemConfig): string =>
  JSON.stringify(
    config.embedding.useLlmConnection
      ? [config.llm.kind, config.llm.baseUrl, config.embedding.model]
      : [
          config.embedding.kind,
          config.embedding.baseUrl,
          config.embedding.model,
        ]
  );

/** 埋め込みのモデルの名前によく含まれる語（一覧の API は、モデルの種類を返さない接続先が多いため名前で見分ける） */
const EMBEDDING_MODEL_NAME = /embed|voyage|bge-|gte-|\be5-|minilm/i;

/** 一覧のうち、LLM のモデルの候補 */
const llmModelsIn = (result: ListResult): string[] =>
  result.kind === "loaded"
    ? result.models.filter((model) => !EMBEDDING_MODEL_NAME.test(model))
    : [];

/** 一覧のうち、埋め込みのモデルの候補。名前で見分けられなければ（Azure のデプロイ名など）すべてを出す */
const embeddingModelsIn = (result: ListResult): string[] => {
  if (result.kind !== "loaded") return [];
  const matched = result.models.filter((model) =>
    EMBEDDING_MODEL_NAME.test(model)
  );
  return matched.length > 0 ? matched : result.models;
};

/** 空の欄は null（登録しない）にする */
const toModelValue = (value: string): string | null => value.trim() || null;

interface ApiKeyFieldProps {
  idPrefix: ConnectionTarget;
  labelPrefix: string;
  value: string | null;
  onChange: (value: string | null) => void;
  /** 今の接続先で使える、登録済みのキーの末尾。無ければ null */
  savedKeyMasked: string | null;
  savedKeyUnreadable: boolean;
  /** キーは登録済みだが、接続先を変えたので使えない */
  connectionChanged: boolean;
  onSave: () => void;
  /** 登録済みのキーの削除。削除できない接続先（埋め込み）では渡さない */
  onDelete?: () => void;
  notice: KeyNotice | null;
}

/** API キーの欄。登録済みなら状態だけを出し、「再設定」を押すと入力欄を開く */
const ApiKeyField: FC<ApiKeyFieldProps> = ({
  idPrefix,
  labelPrefix,
  value,
  onChange,
  savedKeyMasked,
  savedKeyUnreadable,
  connectionChanged,
  onSave,
  onDelete,
  notice,
}) => {
  const inputId = `${idPrefix}-api-key`;
  const label = `${labelPrefix} API キー`;
  // LLM と埋め込みに同じ欄があるので、画面には「API キー」だけを出し、どちらの欄かは読み上げで伝える
  const visibleLabel = (
    <>
      <span className="sr-only">{labelPrefix} </span>API キー
    </>
  );
  const showsSavedKey = savedKeyMasked !== null && value === null;
  const canSave = Boolean(value?.trim());
  const deleteButton = onDelete && (
    <button
      type="button"
      onClick={onDelete}
      aria-label={`${label}を削除`}
      className="bg-red-100 text-red-700 px-3 py-2 rounded text-sm hover:bg-red-200 disabled:opacity-50"
    >
      削除
    </button>
  );

  return (
    <div>
      {showsSavedKey ? (
        <>
          <p className="text-sm font-medium text-gray-700 mb-1">
            {visibleLabel}
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="bg-green-100 text-green-800 px-2 py-1 rounded text-xs font-medium">
              設定済み
            </span>
            <span className="font-mono bg-gray-100 px-3 py-2 rounded text-sm">
              {savedKeyMasked}
            </span>
            <button
              type="button"
              onClick={() => onChange("")}
              aria-label={`${label}を再設定`}
              className="bg-gray-200 text-gray-700 px-3 py-2 rounded text-sm hover:bg-gray-300 disabled:opacity-50"
            >
              再設定
            </button>
            {deleteButton}
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2 mb-1">
            <label
              htmlFor={inputId}
              className="block text-sm font-medium text-gray-700"
            >
              {visibleLabel}
            </label>
            {savedKeyMasked === null &&
              !savedKeyUnreadable &&
              !connectionChanged && (
                <span className="bg-yellow-100 text-yellow-900 px-2 py-0.5 rounded text-xs font-medium">
                  未設定
                </span>
              )}
          </div>
          {savedKeyUnreadable && (
            <p className="text-xs text-red-700 mb-1" role="alert">
              保存済みの API キーを復号できません。SYSTEM_CONFIG_ENCRYPTION_KEY
              が変わった可能性があります。キーを入れ直してください。
            </p>
          )}
          {connectionChanged && (
            <p className="text-xs text-gray-600 mb-1">
              プロバイダーか URL を変えたので、API キーを入れてください。
            </p>
          )}
          <div className="flex items-center gap-2 flex-wrap">
            <input
              id={inputId}
              type="password"
              value={value ?? ""}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing &&
                  canSave
                ) {
                  onSave();
                }
              }}
              placeholder="API キーを入力"
              className="flex-1 min-w-48 border border-gray-300 rounded px-3 py-2 text-sm font-mono"
              autoComplete="off"
              // biome-ignore lint/a11y/noAutofocus: 「再設定」を押した直後だけ、続けて入力できるようにする
              autoFocus={value !== null}
            />
            <button
              type="button"
              onClick={onSave}
              disabled={!canSave}
              aria-label={`${label}を保存`}
              className="bg-blue-600 text-white px-4 py-2 rounded text-sm hover:bg-blue-700 disabled:opacity-50"
            >
              保存
            </button>
            {savedKeyMasked !== null && (
              <button
                type="button"
                onClick={() => onChange(null)}
                className="bg-gray-200 text-gray-700 px-3 py-2 rounded text-sm hover:bg-gray-300 disabled:opacity-50"
              >
                キャンセル
              </button>
            )}
            {savedKeyUnreadable && deleteButton}
          </div>
          <p className="text-xs text-gray-500 mt-1">
            「保存」で、上のプロバイダーの設定と API キーを保存します。
          </p>
        </>
      )}
      {notice && (
        <p
          className={`text-sm mt-1 ${notice.kind === "saved" ? "text-green-700" : "text-red-700"}`}
          role={notice.kind === "saved" ? "status" : "alert"}
        >
          {notice.message}
        </p>
      )}
    </div>
  );
};

interface ConnectionFieldsProps {
  /** 要素の id の接頭辞 */
  idPrefix: ConnectionTarget;
  /** 読み上げ用のラベルの接頭辞（「LLM の」「埋め込みの」） */
  labelPrefix: string;
  value: ConnectionForm;
  onChange: (value: ConnectionForm) => void;
  /** 保存済みの接続先 */
  savedConnection: ConnectionForm;
  /** 登録済みのキーの末尾。この接続先にキーが無ければ null */
  savedKeyMasked: string | null;
  /** 登録済みのキーを復号できない */
  savedKeyUnreadable: boolean;
  onSaveKey: () => void;
  onDeleteKey?: () => void;
  keyNotice: KeyNotice | null;
  listResult: ListResult;
  onListModels: () => void;
}

/** 接続先（種類・URL・API キー）の入力欄と、モデルの一覧の取得 */
const ConnectionFields: FC<ConnectionFieldsProps> = ({
  idPrefix,
  labelPrefix,
  value,
  onChange,
  savedConnection,
  savedKeyMasked,
  savedKeyUnreadable,
  onSaveKey,
  onDeleteKey,
  keyNotice,
  listResult,
  onListModels,
}) => (
  <div className="space-y-3">
    <div>
      <label
        htmlFor={`${idPrefix}-kind`}
        className="block text-sm font-medium text-gray-700 mb-1"
      >
        {idPrefix === "llm" ? "LLM プロバイダー" : "埋め込みのプロバイダー"}
      </label>
      <select
        id={`${idPrefix}-kind`}
        value={value.kind}
        onChange={(e) =>
          onChange({ ...value, kind: e.target.value as LlmProviderKind })
        }
        className="w-full border border-gray-300 rounded px-3 py-2 text-sm"
      >
        {PROVIDER_OPTIONS.map((option) => (
          <option key={option.kind} value={option.kind}>
            {option.label}
          </option>
        ))}
      </select>
      <p className="text-xs text-gray-500 mt-1">{PROVIDER_HELP[value.kind]}</p>
    </div>

    {value.kind !== "openrouter" && (
      <div>
        <label
          htmlFor={`${idPrefix}-base-url`}
          className="block text-sm font-medium text-gray-700 mb-1"
        >
          <span className="sr-only">{labelPrefix}</span>接続先の URL
        </label>
        <input
          id={`${idPrefix}-base-url`}
          type="url"
          value={value.baseUrl}
          onChange={(e) => onChange({ ...value, baseUrl: e.target.value })}
          className="w-full border border-gray-300 rounded px-3 py-2 text-sm font-mono"
          autoComplete="off"
        />
        {value.baseUrl.trim().toLowerCase().startsWith("http:") && (
          <p className="text-xs text-yellow-800 bg-yellow-50 rounded px-2 py-1 mt-1">
            http: の接続先には、API
            キーと意見の文が暗号化されずに送られます。同じコンピューター上か、外部とつながらないネットワークの中の接続先（Ollama
            など）だけにしてください。
          </p>
        )}
      </div>
    )}

    <ApiKeyField
      idPrefix={idPrefix}
      labelPrefix={labelPrefix}
      value={value.apiKey}
      onChange={(apiKey) => onChange({ ...value, apiKey })}
      savedKeyMasked={
        isSameConnection(value, savedConnection) ? savedKeyMasked : null
      }
      savedKeyUnreadable={savedKeyUnreadable}
      connectionChanged={
        savedKeyMasked !== null && !isSameConnection(value, savedConnection)
      }
      onSave={onSaveKey}
      onDelete={onDeleteKey}
      notice={keyNotice}
    />

    <div>
      <button
        type="button"
        onClick={onListModels}
        disabled={listResult.kind === "loading"}
        className="bg-gray-200 text-gray-700 px-3 py-2 rounded text-sm hover:bg-gray-300 disabled:opacity-50"
      >
        <span className="sr-only">{labelPrefix}</span>モデルの一覧を取得
      </button>
      <p className="text-sm mt-1" aria-live="polite">
        {listResult.kind === "loading" && "問い合わせています…"}
        {listResult.kind === "loaded" &&
          `接続できました。モデルが ${listResult.models.length} 件あります。`}
      </p>
      {listResult.kind === "failed" && (
        <p className="text-sm text-red-700" role="alert">
          {listResult.message}
        </p>
      )}
    </div>
  </div>
);

const SystemConfigEdit: FC = () => {
  const { user } = useAuth();
  const [config, setConfig] = useState<SystemConfig | null>(null);
  const [forms, setForms] = useState<SettingsForms | null>(null);
  const [llmList, setLlmList] = useState<ListResult>({ kind: "idle" });
  const [embeddingList, setEmbeddingList] = useState<ListResult>({
    kind: "idle",
  });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [keyNotice, setKeyNotice] = useState<KeyNotice | null>(null);
  const [needsEmbeddingRebuild, setNeedsEmbeddingRebuild] = useState(false);
  /**
   * 接続先の入力を変えた回数（LLM・埋め込みごと）。
   * 一覧の応答が届いたとき、問い合わせた後で接続先が変わっていれば、その結果を出さないために使う
   */
  const connectionEdits = useRef({ llm: 0, embedding: 0 });

  /**
   * 保存済みの接続先のモデルの一覧を取り直す
   * 前に確かめた結果は今の設定のものではないので消し、問い合わせ中の応答も出さないようにする。
   * 使えるキーが無ければ、消すだけにする
   */
  const reloadModelList = (target: ConnectionTarget, saved: SystemConfig) => {
    const setResult = target === "llm" ? setLlmList : setEmbeddingList;
    connectionEdits.current[target] += 1;
    setResult({ kind: "idle" });
    if (target === "embedding" && saved.embedding.useLlmConnection) return;
    if (!saved[target].hasApiKey || saved[target].apiKeyUnreadable) return;
    void listModels(target, toForms(saved)[target], setResult);
  };

  /** サーバーが返した設定で、表示と入力欄を作り直す */
  const applyConfig = (next: SystemConfig) => {
    setConfig(next);
    setForms(toForms(next));
    reloadModelList("llm", next);
    reloadModelList("embedding", next);
  };

  useEffect(() => {
    const fetchConfig = async () => {
      const result = await apiClient.getSystemConfig();
      result.match(
        (data) => {
          applyConfig(data);
          setFetchError(null);
        },
        () => {
          setFetchError("システム設定の取得に失敗しました。");
        }
      );
    };

    fetchConfig();
  }, []);

  /**
   * 接続先の入力を変える
   * 確かめた接続先と違うものになるので、一覧の結果（接続できた・候補）を消す
   */
  const changeConnection = (
    target: ConnectionTarget,
    nextForms: SettingsForms,
    setResult: (result: ListResult) => void
  ) => {
    connectionEdits.current[target] += 1;
    setResult({ kind: "idle" });
    setKeyNotice(null);
    setForms(nextForms);
  };

  /** 入力した接続先のモデルの一覧を取る */
  const listModels = async (
    target: ConnectionTarget,
    form: ConnectionForm,
    setResult: (result: ListResult) => void
  ) => {
    const editsAtRequest = connectionEdits.current[target];
    setResult({ kind: "loading" });
    const result = await apiClient.listProviderModels({
      target,
      ...toConnectionPayload(form),
    });
    // 問い合わせた後で接続先を変えていれば、この結果は今の入力の接続先のものではないので出さない
    if (connectionEdits.current[target] !== editsAtRequest) return;
    result.match(
      (data) => setResult({ kind: "loaded", models: data.models }),
      (error) => setResult({ kind: "failed", message: error.message })
    );
  };

  /** 埋め込みの接続先かモデルが変わると、以前の埋め込みは検索に使えないので作り直しを案内する */
  const noticeEmbeddingChange = (
    previous: SystemConfig | null,
    next: SystemConfig
  ) => {
    if (previous && embeddingTarget(previous) !== embeddingTarget(next)) {
      setNeedsEmbeddingRebuild(true);
    }
  };

  /** 接続先と API キーだけを保存する（ほかの欄の未保存の入力は残す） */
  const handleSaveKey = async (target: ConnectionTarget) => {
    if (!forms) return;
    setSaving(true);
    setActionError(null);
    setSavedMessage(null);
    setKeyNotice(null);
    const connection = toConnectionPayload(forms[target]);
    const result = await apiClient.updateSystemConfig(
      target === "llm"
        ? { llm: connection }
        : { embedding: { useLlmConnection: false, ...connection } }
    );
    result.match(
      (data) => {
        noticeEmbeddingChange(config, data);
        setConfig(data);
        setForms({ ...forms, [target]: toForms(data)[target] });
        reloadModelList(target, data);
        setKeyNotice({
          target,
          kind: "saved",
          message: "API キーを保存しました。",
        });
      },
      (error) => {
        setKeyNotice({
          target,
          kind: "failed",
          message: `保存に失敗しました: ${error.message}`,
        });
      }
    );
    setSaving(false);
  };

  const handleSave = async () => {
    if (!forms) return;
    setSaving(true);
    setActionError(null);
    setSavedMessage(null);
    setKeyNotice(null);

    const payload: UpdateSystemConfigPayload = {
      llm: toConnectionPayload(forms.llm),
      models: {
        standard: toModelValue(forms.models.standard),
        pro: toModelValue(forms.models.pro),
        visual: toModelValue(forms.models.visual),
      },
      embedding: forms.embeddingUsesLlm
        ? {
            useLlmConnection: true,
            model: toModelValue(forms.embeddingModel),
          }
        : {
            useLlmConnection: false,
            ...toConnectionPayload(forms.embedding),
            model: toModelValue(forms.embeddingModel),
          },
    };
    const result = await apiClient.updateSystemConfig(payload);
    result.match(
      (data) => {
        noticeEmbeddingChange(config, data);
        applyConfig(data);
        setSavedMessage("保存しました。");
      },
      (error) => {
        setActionError(`保存に失敗しました: ${error.message}`);
      }
    );
    setSaving(false);
  };

  const handleDeleteKey = async () => {
    if (
      !window.confirm(
        "LLM の API キーを削除しますか？削除後は、キーを登録し直すまで AI の機能が使えなくなります。"
      )
    ) {
      return;
    }

    setDeleting(true);
    setActionError(null);
    setSavedMessage(null);
    setKeyNotice(null);
    const result = await apiClient.deleteSystemConfig();
    result.match(
      // キーの表示と一覧の結果だけを変え、保存していないほかの欄の入力は残す
      (data) => {
        setConfig(data);
        reloadModelList("llm", data);
      },
      (error) => {
        setActionError(`削除に失敗しました: ${error.message}`);
      }
    );
    setDeleting(false);
  };

  if (fetchError) {
    return (
      <div className="bg-red-100 text-red-700 p-4 rounded mb-4">
        {fetchError}
      </div>
    );
  }

  if (!config || !forms) {
    return <div className="text-center py-4">読み込み中...</div>;
  }

  const savedForms = toForms(config);
  const isOpenRouter = forms.llm.kind === "openrouter";
  const embeddingIsOpenRouter = forms.embeddingUsesLlm
    ? isOpenRouter
    : forms.embedding.kind === "openrouter";

  const llmModels = llmModelsIn(llmList);
  const embeddingModels = embeddingModelsIn(
    forms.embeddingUsesLlm ? llmList : embeddingList
  );

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">システム設定</h1>

      <datalist id="llm-model-options">
        {llmModels.map((model) => (
          <option key={model} value={model} />
        ))}
      </datalist>
      <datalist id="embedding-model-options">
        {embeddingModels.map((model) => (
          <option key={model} value={model} />
        ))}
      </datalist>

      {config.unusedEnvNames.length > 0 && (
        <aside
          role="note"
          aria-label="使われていない .env の設定"
          className="bg-yellow-50 border border-yellow-300 text-yellow-900 p-4 rounded mb-4 max-w-2xl text-sm"
        >
          .env の {config.unusedEnvNames.join("、")} は使われていません。LLM
          と埋め込みの接続先は、このページの設定を使います。.env
          から消してかまいません。
        </aside>
      )}

      <div className="bg-white shadow rounded-lg p-6 max-w-2xl space-y-8">
        {actionError && (
          <div className="bg-red-100 text-red-700 p-3 rounded" role="alert">
            {actionError}
          </div>
        )}

        {/* 保存・削除の応答を待つ間は入力させない（応答で入力欄を作り直すので、その間の入力が消えるため） */}
        <fieldset disabled={saving || deleting} className="space-y-8">
          <section>
            <h2 className="text-lg font-semibold mb-3">LLM</h2>
            <ConnectionFields
              idPrefix="llm"
              labelPrefix="LLM の"
              value={forms.llm}
              onChange={(llm) =>
                changeConnection("llm", { ...forms, llm }, setLlmList)
              }
              savedConnection={savedForms.llm}
              savedKeyMasked={config.llm.apiKeyMasked}
              savedKeyUnreadable={config.llm.apiKeyUnreadable}
              onSaveKey={() => handleSaveKey("llm")}
              onDeleteKey={handleDeleteKey}
              keyNotice={keyNotice?.target === "llm" ? keyNotice : null}
              listResult={llmList}
              onListModels={() => listModels("llm", forms.llm, setLlmList)}
            />
          </section>

          <section>
            <h2 className="text-lg font-semibold mb-1">用途ごとのモデル</h2>
            <p className="text-xs text-gray-500 mb-3">
              {isOpenRouter
                ? "空欄の用途は、処理ごとの既定のモデルを使います。"
                : "OpenRouter 以外のプロバイダーでは、3 つとも登録してください。登録していない用途の処理は、エラーで止まります。"}
              テーマの AI
              パイプラインでモデルを選んでいる処理は、プロバイダーに関わらず、そのモデルの名前をそのまま送ります。プロバイダーで使えるモデルか確かめてください。
            </p>
            <div className="space-y-3">
              {TIER_FIELDS.map(({ tier, label, usage }) => (
                <div key={tier}>
                  <label
                    htmlFor={`model-${tier}`}
                    className="block text-sm font-medium text-gray-700 mb-1"
                  >
                    {label}
                  </label>
                  <input
                    id={`model-${tier}`}
                    type="text"
                    list="llm-model-options"
                    value={forms.models[tier]}
                    onChange={(e) =>
                      setForms({
                        ...forms,
                        models: { ...forms.models, [tier]: e.target.value },
                      })
                    }
                    className="w-full border border-gray-300 rounded px-3 py-2 text-sm font-mono"
                    autoComplete="off"
                  />
                  <p className="text-xs text-gray-500 mt-1">{usage}</p>
                </div>
              ))}
            </div>
          </section>

          <section>
            <h2 className="text-lg font-semibold mb-3">埋め込み</h2>
            <div className="flex items-center gap-2 mb-3">
              <input
                id="embedding-uses-llm"
                type="checkbox"
                checked={forms.embeddingUsesLlm}
                onChange={(e) =>
                  setForms({ ...forms, embeddingUsesLlm: e.target.checked })
                }
              />
              <label htmlFor="embedding-uses-llm" className="text-sm">
                埋め込みも LLM と同じプロバイダーを使う
              </label>
            </div>
            {!forms.embeddingUsesLlm && (
              <div className="mb-3">
                <ConnectionFields
                  idPrefix="embedding"
                  labelPrefix="埋め込みの"
                  value={forms.embedding}
                  onChange={(embedding) =>
                    changeConnection(
                      "embedding",
                      { ...forms, embedding },
                      setEmbeddingList
                    )
                  }
                  savedConnection={savedForms.embedding}
                  savedKeyMasked={
                    config.embedding.useLlmConnection
                      ? null
                      : config.embedding.apiKeyMasked
                  }
                  savedKeyUnreadable={
                    !config.embedding.useLlmConnection &&
                    config.embedding.apiKeyUnreadable
                  }
                  onSaveKey={() => handleSaveKey("embedding")}
                  keyNotice={
                    keyNotice?.target === "embedding" ? keyNotice : null
                  }
                  listResult={embeddingList}
                  onListModels={() =>
                    listModels("embedding", forms.embedding, setEmbeddingList)
                  }
                />
              </div>
            )}
            {embeddingIsOpenRouter ? (
              <p className="text-sm text-gray-600">
                OpenRouter
                では、埋め込みのモデルは、テーマごとに「埋め込み生成」の画面で選びます。
              </p>
            ) : (
              <>
                <label
                  htmlFor="embedding-model"
                  className="block text-sm font-medium text-gray-700 mb-1"
                >
                  埋め込みのモデル
                </label>
                <input
                  id="embedding-model"
                  type="text"
                  list="embedding-model-options"
                  value={forms.embeddingModel}
                  onChange={(e) =>
                    setForms({ ...forms, embeddingModel: e.target.value })
                  }
                  className="w-full border border-gray-300 rounded px-3 py-2 text-sm font-mono"
                  autoComplete="off"
                />
                <p className="text-xs text-gray-500 mt-1">
                  OpenRouter
                  以外の接続先では、この欄のモデルを使い、テーマごとの選択は使いません。埋め込みのモデルを変えると、作り直すまで以前の埋め込みは検索に使われません。
                </p>
              </>
            )}
          </section>
        </fieldset>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="bg-blue-600 text-white px-4 py-2 rounded text-sm hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? "保存中..." : "設定を保存"}
          </button>
          {savedMessage && (
            <p className="text-sm text-green-700" aria-live="polite">
              {savedMessage}
            </p>
          )}
        </div>

        {needsEmbeddingRebuild && (
          <p className="bg-yellow-50 border border-yellow-300 text-yellow-900 p-3 rounded text-sm">
            埋め込みのプロバイダーかモデルが変わりました。埋め込みを使っているテーマは、テーマの「埋め込み生成」で作り直してください。作り直すまで、以前の埋め込みは検索・クラスタリングに使われません。
          </p>
        )}

        <p className="text-xs text-gray-500">
          API キーは AES-256-GCM で暗号化してデータベースに保存されます。
          {config.envImportedAt &&
            ` この設定は、${new Date(config.envImportedAt).toLocaleString("ja-JP")} に .env から取り込みました。`}
        </p>
      </div>

      {user?.role === "admin" && config.llm.kind === "openrouter" && (
        <div className="max-w-2xl">
          {/* APIキーを入れ直したら、カードを作り直して新しいキーの利用状況を取り直す */}
          <OpenRouterUsageCard key={config.llm.apiKeyMasked ?? "未設定"} />
        </div>
      )}
    </div>
  );
};

export default SystemConfigEdit;
