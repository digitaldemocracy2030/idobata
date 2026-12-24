/**
 * 参考資料パネル（issue #200）
 *
 * 目的: テーマ編集画面で、チャットAIが前提として参照する参考資料を添付・閲覧・編集・削除できるようにする。
 *       テーマ編集画面では「設定」タブのフォームの下に置く。各操作はその場で保存され、フォームの「更新」とは関係しない。
 * 仕様: テーマの保存済みステータスによって、できる操作が変わる（バックエンドの制限と同じ）。
 *       - draft: 理由なしで添付・テキストの編集・削除ができる
 *       - active: すべての変更に変更理由が必要。理由は変更履歴に残る
 *       - closed / archived: テキストとソースガイドの閲覧だけができる
 *       ソースガイド（LLM が生成する要約と主なトピック）は、準備中のテーマでは自動で作らない。
 *       管理者が資料をそろえてから「ソースガイドを作成」でまとめて作る（API の費用を抑えるため。issue #273）。
 *       ボタンには、作成に使うモデルの単価で計算した費用の目安を添える。
 *       意見募集中のテーマでは、資料の添付・テキストの編集の保存時にバックエンドが作り直す。
 *       生成には数秒〜数分かかるため、管理者は「再読み込み」で結果を確かめる。
 *       意見募集中のテーマでは、公開中のソースガイドは再生成できない（直すときは編集する）。
 * 注意: 抽出したテキストと生成済みのソースガイドは、参加者にも公開される。
 *       公開前に個人名などを取り除けるよう、テキストとソースガイドの編集を用意している。
 *       各操作の後は、合計文字数をバックエンドの値にそろえるため、一覧を読み直す。
 *       一覧の応答は順序が入れ替わりうるため、最後に始めた読み込みの結果だけを反映する。
 *       添付・保存・削除の処理中は入力を変えられず、ダイアログも閉じられない。
 *       処理の完了時に、送った内容と画面の内容が食い違わないようにするため。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "../../services/api/apiClient";
import type {
  ThemeDocument,
  ThemeDocumentList,
  ThemeDocumentSourceGuideStatus,
  ThemeStatus,
} from "../../services/api/types";
import { type ModelListResult, findModelDetail } from "../../utils/modelList";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import ThemeDocumentSourceGuideDialog from "./ThemeDocumentSourceGuideDialog";

interface ThemeDocumentsPanelProps {
  themeId: string;
  /** テーマの保存済みのステータス（未保存のフォームの値ではない） */
  themeStatus: ThemeStatus;
  /** 接続先のモデルの一覧（費用の目安の単価に使う） */
  modelList: ModelListResult;
  /** 変えると読み直す（AIパイプラインを保存して、作成に使うモデルが変わったとき） */
  modelSettingsVersion?: number;
}

/**
 * 一覧の読み込みの状態
 * - loading: 読み込み中
 * - loaded: 読み込み済み
 * - failed: 読み込みに失敗した
 */
type LoadState =
  | { kind: "loading" }
  | { kind: "loaded"; list: ThemeDocumentList }
  | { kind: "failed" };

/** テキストの表示・編集ダイアログの状態（null は閉じている） */
interface EditState {
  document: ThemeDocument;
  text: string;
  reason: string;
  saving: boolean;
  error: string | null;
}

/** 削除の確認ダイアログの状態（null は閉じている） */
interface DeleteState {
  document: ThemeDocument;
  reason: string;
  deleting: boolean;
  error: string | null;
}

/** 生成済みでないソースガイドの状態ごとの表示 */
const SOURCE_GUIDE_STATUS_MESSAGES = {
  generating: "ソースガイドを生成しています。",
  failed: "ソースガイドの生成に失敗しました。",
  none: "ソースガイドはまだ作成していません。",
  stale:
    "本文を編集したため、ソースガイドが古くなっています（参加者には表示されません）。",
} as const;

/** 一括作成の対象にする、ソースガイドの状態（バックエンドの一括作成の対象と同じ） */
const STATUSES_TO_GENERATE: readonly ThemeDocumentSourceGuideStatus[] = [
  "none",
  "stale",
  "failed",
];

/** 100万トークン（単価の単位） */
const TOKENS_PER_MILLION = 1_000_000;

/** 費用の目安を「$0.01 未満」と表す境目（米ドル） */
const MIN_DISPLAYED_COST_USD = 0.01;

/**
 * ソースガイドの一括作成の費用の目安を、管理者に示す文にする
 *
 * 仕様: 資料ごとの見積もり（呼び出し回数・トークン数）を合計し、作成に使うモデルの単価を掛ける。
 *       単価が分からないモデル（一覧にないモデル）は、金額ではなくトークン数を示す。
 *
 * @param documents - 作成の対象にする資料
 * @param modelId - 作成に使うモデル
 * @param modelList - 接続先のモデルの一覧（単価を含むのは OpenRouter だけ）
 */
const describeGenerationCost = (
  documents: ThemeDocument[],
  modelId: string,
  modelList: ModelListResult
): string => {
  const total = documents.reduce(
    (sum, doc) => ({
      llmCalls: sum.llmCalls + doc.sourceGuideEstimate.llmCalls,
      inputTokens: sum.inputTokens + doc.sourceGuideEstimate.inputTokens,
      outputTokens: sum.outputTokens + doc.sourceGuideEstimate.outputTokens,
    }),
    { llmCalls: 0, inputTokens: 0, outputTokens: 0 }
  );
  const pricing = findModelDetail(modelList, modelId);
  if (
    !pricing ||
    pricing.inputUsdPerMillionTokens === null ||
    pricing.outputUsdPerMillionTokens === null
  ) {
    return `費用の目安: 入力 約${formatNumber(total.inputTokens)} トークン・出力 約${formatNumber(total.outputTokens)} トークン（${modelId} の単価が分からないため、金額は計算できません。AI の呼び出し ${total.llmCalls} 回）`;
  }
  const costUsd =
    (total.inputTokens / TOKENS_PER_MILLION) *
      pricing.inputUsdPerMillionTokens +
    (total.outputTokens / TOKENS_PER_MILLION) *
      pricing.outputUsdPerMillionTokens;
  const cost =
    costUsd < MIN_DISPLAYED_COST_USD
      ? `$${MIN_DISPLAYED_COST_USD} 未満`
      : `約 $${costUsd.toFixed(2)}`;
  return `費用の目安: ${cost}（${pricing.name} の単価で計算。AI の呼び出し ${total.llmCalls} 回。日本語の1文字を1トークンとした概算です）`;
};

/** 添付できる形式（バックエンドは拡張子で判定する） */
const ACCEPTED_FILE_EXTENSIONS = ".pdf,.docx,.txt,.md";

/** 数値を日本語の桁区切りで表す */
const formatNumber = (value: number) => value.toLocaleString("ja-JP");

/** 絵文字などを2文字と数えないよう、バックエンドと同じくコードポイント単位で文字数を数える */
const countChars = (text: string) => Array.from(text).length;

const ThemeDocumentsPanel = ({
  themeId,
  themeStatus,
  modelList,
  modelSettingsVersion = 0,
}: ThemeDocumentsPanelProps) => {
  const isReadOnly = themeStatus === "closed" || themeStatus === "archived";
  const requiresReason = themeStatus === "active";

  const [loadState, setLoadState] = useState<LoadState>({ kind: "loading" });
  // 最後に始めた一覧の読み込みの番号。古い読み込みの応答で新しい一覧を上書きしないために使う
  const latestLoadId = useRef(0);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  // ファイル入力は値を直接空にできないため、key を変えて作り直す
  const [fileInputKey, setFileInputKey] = useState(0);
  const [uploadReason, setUploadReason] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [editState, setEditState] = useState<EditState | null>(null);
  const [deleteState, setDeleteState] = useState<DeleteState | null>(null);
  // ソースガイドを編集している資料（null は閉じている）
  const [guideTarget, setGuideTarget] = useState<ThemeDocument | null>(null);
  // 再生成の起動に失敗したときの理由
  const [regenerateError, setRegenerateError] = useState<string | null>(null);
  // 再生成を起動している資料のID（二重に送らないため、処理中はボタンを押せなくする）
  const [regeneratingIds, setRegeneratingIds] = useState<ReadonlySet<string>>(
    new Set()
  );
  // ソースガイドの一括作成を起動している最中か（二重に送らないため）
  const [isGeneratingAll, setIsGeneratingAll] = useState(false);
  // 一括作成の起動に失敗したときの理由
  const [generateAllError, setGenerateAllError] = useState<string | null>(null);

  /**
   * ソースガイドを再生成できるか
   *
   * 生成中は不可。意見募集中のテーマでは、公開中（生成済み）のソースガイドがない場合だけ可（バックエンドの制限と同じ）
   */
  const canRegenerate = (document: ThemeDocument) =>
    !isReadOnly &&
    document.sourceGuideStatus !== "generating" &&
    (!requiresReason || document.sourceGuideStatus !== "ready");

  /** 意見募集中のテーマでは理由を送り、下書きのテーマでは送らない */
  const reasonToSend = (reason: string) =>
    requiresReason ? reason.trim() : undefined;

  /** 意見募集中のテーマで、理由が入力されていない */
  const lacksReason = (reason: string) =>
    requiresReason && reason.trim() === "";

  /** 資料の一覧を読み込む */
  const load = useCallback(async () => {
    latestLoadId.current += 1;
    const loadId = latestLoadId.current;
    const result = await apiClient.getThemeDocuments(themeId);
    if (loadId !== latestLoadId.current) return;
    result.match(
      (list) => setLoadState({ kind: "loaded", list }),
      (error) => {
        console.error(
          "Failed to fetch theme documents for theme %s:",
          themeId,
          error
        );
        setLoadState({ kind: "failed" });
      }
    );
  }, [themeId]);

  // modelSettingsVersion は、変わったら読み直すための合図
  useEffect(() => {
    load();
  }, [load, modelSettingsVersion]);

  /** 選んだファイルを添付する */
  const handleUpload = async () => {
    if (selectedFile === null) return;
    setIsUploading(true);
    setUploadError(null);

    const result = await apiClient.uploadThemeDocument(
      themeId,
      selectedFile,
      reasonToSend(uploadReason)
    );
    if (result.isOk()) {
      setSelectedFile(null);
      setFileInputKey((key) => key + 1);
      setUploadReason("");
      await load();
    } else {
      console.error(
        "Failed to upload theme document for theme %s:",
        themeId,
        result.error
      );
      setUploadError(result.error.message);
    }
    setIsUploading(false);
  };

  /** 編集したテキストを保存する */
  const handleSave = async () => {
    if (editState === null) return;
    setEditState({ ...editState, saving: true, error: null });

    const reason = reasonToSend(editState.reason);
    const result = await apiClient.updateThemeDocument(
      themeId,
      editState.document._id,
      reason === undefined
        ? { text: editState.text }
        : { text: editState.text, reason }
    );
    if (result.isOk()) {
      setEditState(null);
      await load();
    } else {
      console.error(
        "Failed to update theme document %s:",
        editState.document._id,
        result.error
      );
      setEditState({
        ...editState,
        saving: false,
        error: result.error.message,
      });
    }
  };

  /** 確認した資料を削除する */
  const handleDelete = async () => {
    if (deleteState === null) return;
    setDeleteState({ ...deleteState, deleting: true, error: null });

    const result = await apiClient.deleteThemeDocument(
      themeId,
      deleteState.document._id,
      reasonToSend(deleteState.reason)
    );
    if (result.isOk()) {
      setDeleteState(null);
      await load();
    } else {
      console.error(
        "Failed to delete theme document %s:",
        deleteState.document._id,
        result.error
      );
      setDeleteState({
        ...deleteState,
        deleting: false,
        error: result.error.message,
      });
    }
  };

  /** ソースガイドの再生成を起動し、生成中になった一覧を読み直す */
  const handleRegenerate = async (document: ThemeDocument) => {
    setRegenerateError(null);
    setRegeneratingIds((ids) => new Set(ids).add(document._id));
    const result = await apiClient.regenerateThemeDocumentSourceGuide(
      themeId,
      document._id
    );
    setRegeneratingIds((ids) => {
      const next = new Set(ids);
      next.delete(document._id);
      return next;
    });
    if (result.isErr()) {
      console.error(
        "Failed to regenerate source guide of theme document %s:",
        document._id,
        result.error
      );
      setRegenerateError(result.error.message);
      return;
    }
    await load();
  };

  /** ソースガイドが未作成・古い・失敗の資料について、まとめて作成を始め、一覧を読み直す */
  const handleGenerateAll = async () => {
    setGenerateAllError(null);
    setIsGeneratingAll(true);
    const result = await apiClient.generateThemeDocumentSourceGuides(themeId);
    setIsGeneratingAll(false);
    if (result.isErr()) {
      console.error(
        "Failed to generate source guides for theme %s:",
        themeId,
        result.error
      );
      setGenerateAllError(result.error.message);
      return;
    }
    await load();
  };

  /** ソースガイドの一括作成のボタンと費用の目安を描画する（作成が必要な資料がなければ描画しない） */
  const renderGenerateAll = (list: ThemeDocumentList) => {
    const targets = list.documents.filter((document) =>
      STATUSES_TO_GENERATE.includes(document.sourceGuideStatus)
    );
    if (isReadOnly || targets.length === 0) {
      return null;
    }
    return (
      <div className="mb-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm">
        <p>
          ソースガイドが未作成・古い・作成に失敗した資料が {targets.length}{" "}
          件あります。
        </p>
        <p className="mt-1 text-muted-foreground">
          {describeGenerationCost(targets, list.sourceGuideModel, modelList)}
        </p>
        <Button
          type="button"
          className="mt-2"
          onClick={handleGenerateAll}
          disabled={isGeneratingAll}
        >
          {`ソースガイドを作成（${targets.length}件）`}
        </Button>
      </div>
    );
  };

  /** 資料のソースガイド（生成済みなら要約とトピック、それ以外は状態）を描画する */
  const renderSourceGuide = (document: ThemeDocument) => {
    if (document.sourceGuideStatus === "ready" && document.sourceGuide) {
      return (
        <div className="mt-2 text-sm">
          <p>{document.sourceGuide.summary}</p>
          <ul className="mt-1 flex flex-wrap gap-1" aria-label="主なトピック">
            {document.sourceGuide.topics.map((topic, index) => (
              <li
                // 同じトピックが重なってもキーが衝突しないよう、位置も含める
                key={`${index}-${topic}`}
                className="rounded bg-secondary px-2 py-0.5 text-xs text-secondary-foreground"
              >
                {topic}
              </li>
            ))}
          </ul>
        </div>
      );
    }
    const status =
      document.sourceGuideStatus === "ready"
        ? "none"
        : document.sourceGuideStatus;
    return (
      <p className="mt-2 text-sm text-muted-foreground">
        {SOURCE_GUIDE_STATUS_MESSAGES[status]}
      </p>
    );
  };

  /** 読み込んだ一覧を描画する */
  const renderList = () => {
    switch (loadState.kind) {
      case "loading":
        return <p className="text-muted-foreground">読み込み中...</p>;
      case "failed":
        return (
          <p className="text-destructive" role="alert">
            参考資料の読み込みに失敗しました。
          </p>
        );
      case "loaded": {
        const { documents, totalChars, maxTotalChars } = loadState.list;
        return (
          <div>
            <p className="text-sm text-muted-foreground mb-2">
              合計 {formatNumber(totalChars)} / {formatNumber(maxTotalChars)} 字
            </p>
            {renderGenerateAll(loadState.list)}
            {documents.length === 0 ? (
              <p className="text-muted-foreground">
                参考資料はまだ登録されていません。
              </p>
            ) : (
              <ul className="divide-y border rounded">
                {documents.map((document) => (
                  <li
                    key={document._id}
                    className="flex items-start justify-between gap-4 p-3"
                  >
                    <div className="min-w-0">
                      <p className="font-medium truncate">
                        {document.fileName}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        <span>{formatNumber(document.charCount)}字</span>
                        <span className="ml-3">
                          更新:{" "}
                          {new Date(document.updatedAt).toLocaleString("ja-JP")}
                        </span>
                      </p>
                      {renderSourceGuide(document)}
                    </div>
                    <div className="flex flex-wrap justify-end gap-2 shrink-0 max-w-xs">
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`${document.fileName} のテキストを${isReadOnly ? "表示" : "編集"}`}
                        onClick={() =>
                          setEditState({
                            document,
                            text: document.text,
                            reason: "",
                            saving: false,
                            error: null,
                          })
                        }
                      >
                        {isReadOnly ? "テキストを表示" : "テキストを編集"}
                      </Button>
                      {!isReadOnly && (
                        <Button
                          type="button"
                          variant="outline"
                          aria-label={`${document.fileName} のソースガイドを編集`}
                          disabled={document.sourceGuideStatus === "generating"}
                          onClick={() => setGuideTarget(document)}
                        >
                          ソースガイドを編集
                        </Button>
                      )}
                      {canRegenerate(document) && (
                        <Button
                          type="button"
                          variant="outline"
                          aria-label={`${document.fileName} のソースガイドを再生成`}
                          disabled={regeneratingIds.has(document._id)}
                          onClick={() => handleRegenerate(document)}
                        >
                          再生成
                        </Button>
                      )}
                      {!isReadOnly && (
                        <Button
                          type="button"
                          variant="destructive"
                          aria-label={`${document.fileName} を削除`}
                          onClick={() =>
                            setDeleteState({
                              document,
                              reason: "",
                              deleting: false,
                              error: null,
                            })
                          }
                        >
                          削除
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      }
      default: {
        const _exhaustive: never = loadState;
        return _exhaustive;
      }
    }
  };

  return (
    <section className="rounded-lg border border-border p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">参考資料</h2>
          {/* テーマのフォームと同じタブに置くため、「更新」とは別に保存されることを示す */}
          <span className="text-sm bg-muted text-muted-foreground px-2 py-0.5 rounded-full">
            変更はすぐ反映されます
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={load}
          disabled={loadState.kind === "loading"}
        >
          再読み込み
        </Button>
      </div>
      <p className="text-sm text-muted-foreground mb-2">
        登録した資料のテキストは、チャットAIが対話の前提として参照します。PDF・Word（docx）・テキスト・Markdown
        に対応し、1ファイル5MBまで、テーマ全体で100万字まで登録できます。合計が10万字を超えると、チャットAIは全文ではなく、ソースガイドと目次を手がかりに資料を検索して読みます。
      </p>
      <p className="text-sm text-muted-foreground mb-2">
        ソースガイド（資料の要約と主なトピック）は、準備中のテーマでは自動で作りません。資料をそろえてから「ソースガイドを作成」を押してください。公開するには、すべての資料のソースガイドが必要です。意見募集中のテーマでは、資料の追加・編集を保存したときに作り直します。
      </p>
      <p className="text-sm text-amber-700 mb-4">
        資料のテキストとソースガイドは、参加者にも公開されます（下書きのテーマは参加者に見えません）。個人名など公開できない内容は「テキストを編集」「ソースガイドを編集」で取り除いてください。
      </p>

      {isReadOnly ? (
        <p className="text-sm text-muted-foreground mb-4">
          意見募集を終えたテーマの参考資料は変更できません。
        </p>
      ) : (
        <div className="mb-4 space-y-2">
          <div>
            <label
              htmlFor="themeDocumentFile"
              className="block text-sm font-medium mb-1"
            >
              追加する資料
            </label>
            <input
              key={fileInputKey}
              id="themeDocumentFile"
              disabled={isUploading}
              type="file"
              accept={ACCEPTED_FILE_EXTENSIONS}
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              className="text-sm"
            />
          </div>
          {requiresReason && (
            <div>
              <label
                htmlFor="themeDocumentUploadReason"
                className="block text-sm font-medium mb-1"
              >
                追加の理由
                <span className="text-destructive ml-1" aria-hidden="true">
                  *
                </span>
              </label>
              <input
                id="themeDocumentUploadReason"
                disabled={isUploading}
                required
                type="text"
                value={uploadReason}
                onChange={(e) => setUploadReason(e.target.value)}
                placeholder="例: 手当の経緯を前提として共有するため"
                className="w-full h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <p className="text-xs text-muted-foreground mt-1">
                意見募集中のテーマでは、理由と変更内容が変更履歴に残ります。
              </p>
            </div>
          )}
          <Button
            type="button"
            onClick={handleUpload}
            disabled={
              selectedFile === null || isUploading || lacksReason(uploadReason)
            }
          >
            {isUploading ? "追加しています..." : "資料を追加"}
          </Button>
          {uploadError && (
            <p className="text-destructive text-sm" role="alert">
              {uploadError}
            </p>
          )}
        </div>
      )}

      {regenerateError && (
        <p className="text-destructive text-sm mb-2" role="alert">
          {regenerateError}
        </p>
      )}
      {generateAllError && (
        <p className="text-destructive text-sm mb-2" role="alert">
          {generateAllError}
        </p>
      )}

      {renderList()}

      {guideTarget && (
        <ThemeDocumentSourceGuideDialog
          themeId={themeId}
          document={guideTarget}
          requiresReason={requiresReason}
          onClose={() => setGuideTarget(null)}
          onSaved={load}
        />
      )}

      {/* テキストの表示・編集ダイアログ */}
      <Dialog
        open={editState !== null}
        onOpenChange={(open) => {
          // 保存の処理中は閉じない（完了時に、閉じた後の別の資料の編集を上書きしないため）
          if (!open && !editState?.saving) setEditState(null);
        }}
      >
        {editState && (
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle>{editState.document.fileName}</DialogTitle>
              <DialogDescription>
                {isReadOnly
                  ? "チャットAIが参照している資料のテキストです。"
                  : "チャットAIが参照するテキストを編集できます。公開できない内容や文字化けを直してください。"}
              </DialogDescription>
            </DialogHeader>
            <div>
              <label
                htmlFor="themeDocumentText"
                className="block text-sm font-medium mb-1"
              >
                資料のテキスト
              </label>
              <textarea
                id="themeDocumentText"
                value={editState.text}
                readOnly={isReadOnly || editState.saving}
                onChange={(e) =>
                  setEditState({ ...editState, text: e.target.value })
                }
                rows={16}
                className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm font-mono"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {formatNumber(countChars(editState.text))}字
              </p>
            </div>
            {!isReadOnly && requiresReason && (
              <div>
                <label
                  htmlFor="themeDocumentEditReason"
                  className="block text-sm font-medium mb-1"
                >
                  変更理由
                  <span className="text-destructive ml-1" aria-hidden="true">
                    *
                  </span>
                </label>
                <input
                  id="themeDocumentEditReason"
                  disabled={editState.saving}
                  required
                  type="text"
                  value={editState.reason}
                  onChange={(e) =>
                    setEditState({ ...editState, reason: e.target.value })
                  }
                  placeholder="例: 担当者名を公開しないため"
                  className="w-full h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            )}
            {editState.error && (
              <p className="text-destructive text-sm" role="alert">
                {editState.error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setEditState(null)}
                disabled={editState.saving}
              >
                {isReadOnly ? "閉じる" : "キャンセル"}
              </Button>
              {!isReadOnly && (
                <Button
                  type="button"
                  onClick={handleSave}
                  disabled={
                    editState.saving ||
                    editState.text.trim() === "" ||
                    editState.text === editState.document.text ||
                    lacksReason(editState.reason)
                  }
                >
                  {editState.saving ? "保存しています..." : "保存"}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      {/* 削除の確認ダイアログ */}
      <Dialog
        open={deleteState !== null}
        onOpenChange={(open) => {
          // 削除の処理中は閉じない（完了時に、閉じた後の別の資料の確認を上書きしないため）
          if (!open && !deleteState?.deleting) setDeleteState(null);
        }}
      >
        {deleteState && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>資料を削除</DialogTitle>
              <DialogDescription>
                「{deleteState.document.fileName}
                」を削除します。チャットAIはこの資料を参照しなくなります。
              </DialogDescription>
            </DialogHeader>
            {requiresReason && (
              <div>
                <label
                  htmlFor="themeDocumentDeleteReason"
                  className="block text-sm font-medium mb-1"
                >
                  変更理由
                  <span className="text-destructive ml-1" aria-hidden="true">
                    *
                  </span>
                </label>
                <input
                  id="themeDocumentDeleteReason"
                  disabled={deleteState.deleting}
                  required
                  type="text"
                  value={deleteState.reason}
                  onChange={(e) =>
                    setDeleteState({ ...deleteState, reason: e.target.value })
                  }
                  placeholder="例: 古い規程を参照させないため"
                  className="w-full h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            )}
            {deleteState.error && (
              <p className="text-destructive text-sm" role="alert">
                {deleteState.error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDeleteState(null)}
                disabled={deleteState.deleting}
              >
                キャンセル
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={handleDelete}
                disabled={
                  deleteState.deleting || lacksReason(deleteState.reason)
                }
              >
                {deleteState.deleting ? "削除しています..." : "削除する"}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
};

export default ThemeDocumentsPanel;
