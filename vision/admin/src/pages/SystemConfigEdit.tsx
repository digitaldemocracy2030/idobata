/**
 * システム設定編集ページ
 *
 * 目的: LLM と埋め込みの接続先（OpenRouter・OpenAI 互換・Azure OpenAI）、API キー、
 *       段（標準・上位・図表）ごとのモデルを、admin 画面から登録・変更する（Issue #552）。
 * 注意: API キーの実値はサーバーから返されない。末尾だけを表示する。
 *       キーの欄を空のまま保存すると、登録済みのキーを変えない。接続先の種類か URL を変えるときは、
 *       キーを入れ直さないとサーバーが保存を断る（登録済みのキーを別の送り先へ送らないため）。
 *       「モデルの一覧を取得」は、入力した接続先に問い合わせ、モデルの欄の候補にする（接続の確認も兼ねる）。
 *       admin には、接続先が OpenRouter のとき OpenRouter API の利用状況も表示する（issue #256）。
 */

import { useEffect, useRef, useState } from "react";
import type { FC } from "react";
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
const PROVIDER_HELP: Record<LlmProviderKind, string> = {
  openrouter:
    "OpenRouter（https://openrouter.ai/）で API キーを取得してください。URL は要りません。",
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
  apiKey: string;
}

/** モデルの一覧の取得の結果 */
type ListResult =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "loaded"; models: string[] }
  | { kind: "failed"; message: string };

/** 保存済みの設定から、入力欄の値を作る */
const toForms = (config: SystemConfig) => ({
  llm: {
    kind: config.llm.kind,
    baseUrl: config.llm.baseUrl ?? "",
    apiKey: "",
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
    apiKey: "",
  },
  embeddingModel: config.embedding.model ?? "",
});

/** 入力欄の値から、送る接続先を作る（キーが空なら送らない＝登録済みのキーのまま） */
const toConnectionPayload = (form: ConnectionForm): ConnectionPayload => ({
  kind: form.kind,
  ...(form.kind === "openrouter" ? {} : { baseUrl: form.baseUrl.trim() }),
  ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
});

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

/** 空の欄は null（登録しない）にする */
const toModelValue = (value: string): string | null => value.trim() || null;

interface ConnectionFieldsProps {
  /** 要素の id の接頭辞 */
  idPrefix: "llm" | "embedding";
  /** ラベルの接頭辞（「LLM の」「埋め込みの」） */
  labelPrefix: string;
  value: ConnectionForm;
  onChange: (value: ConnectionForm) => void;
  /** 登録済みのキーの末尾。この接続先にキーが無ければ null */
  savedKeyMasked: string | null;
  /** 登録済みのキーを復号できない */
  savedKeyUnreadable: boolean;
  listResult: ListResult;
  onListModels: () => void;
}

/** 接続先（種類・URL・API キー）の入力欄と、モデルの一覧の取得 */
const ConnectionFields: FC<ConnectionFieldsProps> = ({
  idPrefix,
  labelPrefix,
  value,
  onChange,
  savedKeyMasked,
  savedKeyUnreadable,
  listResult,
  onListModels,
}) => (
  <div className="space-y-3">
    <div>
      <label
        htmlFor={`${idPrefix}-kind`}
        className="block text-sm font-medium text-gray-700 mb-1"
      >
        {labelPrefix}接続先の種類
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
          {labelPrefix}接続先の URL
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

    <div>
      <label
        htmlFor={`${idPrefix}-api-key`}
        className="block text-sm font-medium text-gray-700 mb-1"
      >
        {`${labelPrefix} API キー`}
      </label>
      {savedKeyMasked && (
        <p className="text-xs text-gray-600 mb-1 font-mono">
          登録済みのキー: {savedKeyMasked}
        </p>
      )}
      {savedKeyUnreadable && (
        <p className="text-xs text-red-700 mb-1" role="alert">
          保存済みの API キーを復号できません。SYSTEM_CONFIG_ENCRYPTION_KEY
          が変わった可能性があります。キーを入れ直してください。
        </p>
      )}
      <input
        id={`${idPrefix}-api-key`}
        type="password"
        value={value.apiKey}
        onChange={(e) => onChange({ ...value, apiKey: e.target.value })}
        placeholder={
          savedKeyMasked ? "変えないときは空欄のまま" : "API キーを入力"
        }
        className="w-full border border-gray-300 rounded px-3 py-2 text-sm font-mono"
        autoComplete="off"
      />
      <p className="text-xs text-gray-500 mt-1">
        接続先の種類か URL を変えるときは、API キーも入れ直してください。
      </p>
    </div>

    <div>
      <button
        type="button"
        onClick={onListModels}
        disabled={listResult.kind === "loading"}
        className="bg-gray-200 text-gray-700 px-3 py-2 rounded text-sm hover:bg-gray-300 disabled:opacity-50"
      >
        {labelPrefix}モデルの一覧を取得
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
      <datalist id={`${idPrefix}-model-options`}>
        {listResult.kind === "loaded" &&
          listResult.models.map((model) => (
            <option key={model} value={model} />
          ))}
      </datalist>
    </div>
  </div>
);

const SystemConfigEdit: FC = () => {
  const { user } = useAuth();
  const [config, setConfig] = useState<SystemConfig | null>(null);
  const [forms, setForms] = useState<ReturnType<typeof toForms> | null>(null);
  const [llmList, setLlmList] = useState<ListResult>({ kind: "idle" });
  const [embeddingList, setEmbeddingList] = useState<ListResult>({
    kind: "idle",
  });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [needsEmbeddingRebuild, setNeedsEmbeddingRebuild] = useState(false);
  /**
   * 接続先の入力を変えた回数（LLM・埋め込みごと）。
   * 一覧の応答が届いたとき、問い合わせた後で接続先が変わっていれば、その結果を出さないために使う
   */
  const connectionEdits = useRef({ llm: 0, embedding: 0 });

  /**
   * モデルの一覧の結果を消し、問い合わせ中の応答も出さないようにする
   * 保存・削除で保存済みの接続先やキーが変わると、前に確かめた結果は今の設定のものではなくなるため
   */
  const resetModelLists = () => {
    connectionEdits.current.llm += 1;
    connectionEdits.current.embedding += 1;
    setLlmList({ kind: "idle" });
    setEmbeddingList({ kind: "idle" });
  };

  /** サーバーが返した設定で、表示と入力欄を作り直す */
  const applyConfig = (next: SystemConfig) => {
    setConfig(next);
    setForms(toForms(next));
    resetModelLists();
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
    target: "llm" | "embedding",
    nextForms: NonNullable<typeof forms>,
    setResult: (result: ListResult) => void
  ) => {
    connectionEdits.current[target] += 1;
    setResult({ kind: "idle" });
    setForms(nextForms);
  };

  /** 入力した接続先のモデルの一覧を取る */
  const listModels = async (
    target: "llm" | "embedding",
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

  const handleSave = async () => {
    if (!forms) return;
    setSaving(true);
    setActionError(null);
    setSavedMessage(null);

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
    const previous = config;
    const result = await apiClient.updateSystemConfig(payload);
    result.match(
      (data) => {
        // 埋め込みの接続先かモデルが変わると、以前の埋め込みは検索に使えないので作り直しを案内する
        if (previous && embeddingTarget(previous) !== embeddingTarget(data)) {
          setNeedsEmbeddingRebuild(true);
        }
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
    const result = await apiClient.deleteSystemConfig();
    result.match(
      // キーの表示と一覧の結果だけを変え、保存していないほかの欄の入力は残す
      (data) => {
        setConfig(data);
        resetModelLists();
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

  const isOpenRouter = forms.llm.kind === "openrouter";
  const embeddingIsOpenRouter = forms.embeddingUsesLlm
    ? isOpenRouter
    : forms.embedding.kind === "openrouter";

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">システム設定</h1>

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
            <h2 className="text-lg font-semibold mb-3">LLM の接続先</h2>
            <ConnectionFields
              idPrefix="llm"
              labelPrefix="LLM の"
              value={forms.llm}
              onChange={(llm) =>
                changeConnection("llm", { ...forms, llm }, setLlmList)
              }
              savedKeyMasked={config.llm.apiKeyMasked}
              savedKeyUnreadable={config.llm.apiKeyUnreadable}
              listResult={llmList}
              onListModels={() => listModels("llm", forms.llm, setLlmList)}
            />
            {config.llm.hasApiKey && (
              <button
                type="button"
                onClick={handleDeleteKey}
                disabled={deleting}
                className="mt-3 bg-red-100 text-red-700 px-3 py-2 rounded text-sm hover:bg-red-200 disabled:opacity-50"
              >
                {deleting ? "削除中..." : "LLM の API キーを削除"}
              </button>
            )}
          </section>

          <section>
            <h2 className="text-lg font-semibold mb-1">用途ごとのモデル</h2>
            <p className="text-xs text-gray-500 mb-3">
              {isOpenRouter
                ? "空欄の用途は、処理ごとの既定のモデルを使います。"
                : "OpenRouter 以外の接続先では、3 つとも登録してください。登録していない用途の処理は、エラーで止まります。"}
              テーマの AI
              パイプラインでモデルを選んでいる処理は、接続先に関わらず、そのモデルの名前をそのまま送ります。接続先で使えるモデルか確かめてください。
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
                埋め込みも LLM と同じ接続先を使う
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
                  savedKeyMasked={
                    config.embedding.useLlmConnection
                      ? null
                      : config.embedding.apiKeyMasked
                  }
                  savedKeyUnreadable={
                    !config.embedding.useLlmConnection &&
                    config.embedding.apiKeyUnreadable
                  }
                  listResult={embeddingList}
                  onListModels={() =>
                    listModels("embedding", forms.embedding, setEmbeddingList)
                  }
                />
              </div>
            )}
            <label
              htmlFor="embedding-model"
              className="block text-sm font-medium text-gray-700 mb-1"
            >
              埋め込みのモデル
            </label>
            <input
              id="embedding-model"
              type="text"
              list={
                forms.embeddingUsesLlm
                  ? "llm-model-options"
                  : "embedding-model-options"
              }
              value={forms.embeddingModel}
              onChange={(e) =>
                setForms({ ...forms, embeddingModel: e.target.value })
              }
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm font-mono"
              autoComplete="off"
            />
            <p className="text-xs text-gray-500 mt-1">
              {embeddingIsOpenRouter
                ? "OpenRouter では、テーマごとに選んだ埋め込みモデルを使います（この欄は使いません）。"
                : "OpenRouter 以外の接続先では、この欄のモデルを使い、テーマごとの選択は使いません。"}
              埋め込みのモデルを変えると、作り直すまで以前の埋め込みは検索に使われません。
            </p>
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
            埋め込みの接続先かモデルが変わりました。埋め込みを使っているテーマは、テーマの「埋め込み生成」で作り直してください。作り直すまで、以前の埋め込みは検索・クラスタリングに使われません。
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
