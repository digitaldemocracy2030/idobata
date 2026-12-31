/**
 * テーマ エクスポート/インポート 型定義とバリデーション
 *
 * 目的: テーマとその全関連データをJSON形式でエクスポート・インポートするための型定義と
 *       バリデーション関数を提供する。
 *
 * 設計:
 *   - _exportId: ファイル内の論理ID。プレフィックスで種別を識別（ct_, p_, s_, q_ 等）
 *   - _originalId: 元環境のMongoDB ObjectID（デバッグ用。インポート時には使用しない）
 *   - 全ての内部参照は _exportId で表現する
 *   - ChromaDB/クラスタリング関連フィールドはインポート先で再生成するため除外する
 *
 * バージョン:
 *   - "1.0.0": 初期バージョン
 *   - "1.1.0": 非公開の意見（Issue #512）を含むファイル。公開の状態を知らない v2.0.0 までの版に取り込むと、
 *     非公開の意見が公開に戻るため、版を分けて取り込みを断らせる。含まないファイルは "1.0.0" のまま書き出す
 */

import { type Result, err, ok } from "neverthrow";
import {
  type OpinionPublicationMode,
  isOpinionPublicationMode,
} from "../constants/opinionPublicationModes.js";
import {
  OPINION_VISIBILITIES,
  type OpinionHidingReason,
  type OpinionVisibility,
  isOpinionHidingReason,
} from "../constants/opinionVisibility.js";
import {
  QUESTION_GENERATION_METHODS,
  type QuestionGenerationMethod,
  isQuestionGenerationMethod,
} from "../constants/questionGenerationMethods.js";
import {
  QUESTION_STATUSES,
  type QuestionStatus,
} from "../constants/questionStatuses.js";
import {
  MAX_THEME_DOCUMENT_TOTAL_CHARS,
  type ThemeDocumentFileType,
  countThemeDocumentChars,
  isThemeDocumentFileType,
  parseThemeDocumentSourceGuide,
} from "../constants/themeDocuments.js";
import { HOST_MESSAGE_FIELDS } from "../utils/hostMessages.js";
import type { OpinionOriginType, OpinionReaction } from "./index.js";

/** サポートされているエクスポートバージョン一覧 */
export const SUPPORTED_EXPORT_VERSIONS = ["1.0.0", "1.1.0"] as const;
export type ExportVersion = (typeof SUPPORTED_EXPORT_VERSIONS)[number];

// =====================
// エクスポートデータのサブ型
// =====================

/** エクスポートされたテーマの基本情報（clusteringResults/availableEmbeddingCollections は除外） */
export interface ExportTheme {
  title: string;
  description?: string | null;
  /**
   * 結果の使い道と主催者からの返事、それぞれの更新日（Issue #638）。
   * 注意: この項目より前に書き出したファイルには無い。この項目を知らない版に取り込むと、2 つの文は落ちる
   */
  resultUsage?: string | null;
  resultUsageUpdatedAt?: string | null;
  hostReply?: string | null;
  hostReplyUpdatedAt?: string | null;
  /** エクスポート元のステータス（インポート時は常に draft に変換される） */
  status: "draft" | "active" | "closed" | "archived";
  tags: string[];
  customPrompt?: string | null;
  /** Map<stageId, {model?, prompt?}> をシリアライズしたオブジェクト */
  pipelineConfig: Record<string, { model?: string; prompt?: string }>;
  embeddingModel?: string | null;
  /**
   * 重要論点の生成方法（issue #296）。
   * 注意: この項目より前に書き出したファイルには無い。無い場合は生成方法を選んでいないテーマとして扱う
   */
  questionGenerationMethod?: QuestionGenerationMethod | null;
  /** 抽出した意見の公開のしかた（Issue #512）。この項目より前に書き出したファイルには無い */
  opinionPublicationMode?: OpinionPublicationMode | null;
  /**
   * 書き出した時点の、テーマごとの「透明性」の値（記録として出すだけ）。
   * 注意: 取り込みでは読まない。取り込んだテーマは、取り込む側のサイト設定に従う。
   *       ファイルの値で、プロンプトとモデルを参加者に公開するかどうかを変えさせないため
   */
  showTransparency?: boolean | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * エクスポートされた起点の意見への参照（issue #177）
 *
 * 注意: id は type に応じた _exportId。課題（problem）・解決策（solution）・重要論点（question）・
 *       「その他の意見」のグループ（otherOpinion）のいずれかを指す。
 *       この項目の追加前にエクスポートしたファイルとの互換のため、参照を持つ側では任意項目とする。
 */
interface ExportOpinionOriginRef {
  type: OpinionOriginType;
  id: string;
}

/**
 * エクスポートされた、AI の発言の引用（issue #273）
 *
 * 注意: documentId は参考資料（themeDocuments）の _exportId。削除済みの資料を指す引用は書き出さない。
 */
export interface ExportReferenceCitation {
  /** 発言の中のラベル（例: [資料1-段落12]） */
  label: string;
  /** 参考資料の _exportId */
  documentId: string;
  fileName: string;
  /** 引用した時点の本文の版 */
  textRevision: number;
  /** 引用した段落の番号（0 から数える） */
  paragraphIndex: number;
}

/** エクスポートされたチャットメッセージ */
export interface ExportChatMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  /** 他の人の意見を起点に始めた発言の場合だけ持つ（issue #177） */
  origin?: ExportOpinionOriginRef & { reaction: OpinionReaction };
  /** 参考資料を検索して答えた AI の発言の場合だけ持つ（issue #273） */
  referenceCitations?: ExportReferenceCitation[];
}

/** エクスポートされたチャットスレッド */
export interface ExportChatThread {
  _exportId: string;
  _originalId: string;
  userId: string;
  messages: ExportChatMessage[];
  /** Problem の _exportId 配列 */
  extractedProblemIds: string[];
  /** Solution の _exportId 配列 */
  extractedSolutionIds: string[];
  sessionId: string | null;
  /** SharpQuestion の _exportId（任意） */
  questionId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** エクスポートされたインポートアイテム */
export interface ExportImportedItem {
  _exportId: string;
  _originalId: string;
  sourceType: string;
  content: string;
  metadata?: object;
  status: "pending" | "processing" | "completed" | "failed";
  /** Problem の _exportId 配列 */
  extractedProblemIds: string[];
  /** Solution の _exportId 配列 */
  extractedSolutionIds: string[];
  createdAt: string;
  updatedAt: string;
  processedAt?: string | null;
  errorMessage?: string | null;
}

/** エクスポートされた、意見を非公開にした記録（管理者は、インポート先で再現できないため含めない） */
interface ExportOpinionHiding {
  reason: OpinionHidingReason;
  hiddenAt: string;
  /** 元に戻した日時。いまも非公開なら null */
  restoredAt: string | null;
  /** 非公開にしたときの、文の版。この項目より前に書き出したファイルには無い（文が変わったかが分からないものとして扱う） */
  hiddenVersion?: number;
}

/** エクスポートされた課題（embeddingGeneratedCollections は除外） */
export interface ExportProblem {
  _exportId: string;
  _originalId: string;
  statement: string;
  /** ChatThread または ImportedItem の _exportId */
  sourceOriginId: string;
  sourceType: string;
  originalSnippets: string[];
  sourceMetadata?: object;
  version: number;
  /** 起点を付けて始めた対話から抽出した場合だけ持つ（issue #177） */
  originOpinion?: ExportOpinionOriginRef;
  /** 公開の状態（Issue #512）。この項目より前に書き出したファイルには無い。無い場合は公開として扱う */
  visibility?: OpinionVisibility;
  /** 管理者が非公開にした記録（Issue #512）。非公開にしたことのある意見だけが持つ */
  hiding?: ExportOpinionHiding;
  /** この日時までに作った生成物は、作り直すまで参加者に見せない。非公開の間に文が変わった意見を、元に戻したときに付く */
  outputsStaleBefore?: string;
  createdAt: string;
  updatedAt: string;
}

/** エクスポートされた解決策（embeddingGeneratedCollections は除外） */
export interface ExportSolution {
  _exportId: string;
  _originalId: string;
  statement: string;
  /** ChatThread または ImportedItem の _exportId */
  sourceOriginId: string;
  sourceType: string;
  originalSnippets: string[];
  sourceMetadata?: object;
  version: number;
  /** 起点を付けて始めた対話から抽出した場合だけ持つ（issue #177） */
  originOpinion?: ExportOpinionOriginRef;
  /** 公開の状態（Issue #512）。この項目より前に書き出したファイルには無い。無い場合は公開として扱う */
  visibility?: OpinionVisibility;
  /** 管理者が非公開にした記録（Issue #512）。非公開にしたことのある意見だけが持つ */
  hiding?: ExportOpinionHiding;
  /** この日時までに作った生成物は、作り直すまで参加者に見せない。非公開の間に文が変わった意見を、元に戻したときに付く */
  outputsStaleBefore?: string;
  createdAt: string;
  updatedAt: string;
}

/** エクスポートされた重要論点（clusteringResults は除外） */
export interface ExportSharpQuestion {
  _exportId: string;
  _originalId: string;
  questionText: string;
  tagLine?: string | null;
  tags: string[];
  /** Problem の _exportId 配列 */
  sourceProblemIds: string[];
  /**
   * 公開状態（issue #272）。
   * 注意: この項目より前に書き出したファイルには無い。無い場合は公開中として扱う
   */
  status?: QuestionStatus;
  /** 取り下げの記録（issue #272）。取り下げた論点だけが持つ */
  withdrawal?: ExportQuestionWithdrawal;
  /** 文を伏せた記録（Issue #596）。伏せたことのある論点だけが持つ。この項目より前に書き出したファイルには無い */
  redaction?: ExportQuestionRedaction;
  createdAt: string;
  updatedAt: string;
}

/** エクスポートされた取り下げの記録（withdrawnBy は、インポート先で再現できないため null に変換） */
interface ExportQuestionWithdrawal {
  reason: string;
  withdrawnAt: string;
  withdrawnBy: null;
}

/** エクスポートされた、文を伏せた記録（管理者は、インポート先で再現できないため null に変換） */
interface ExportQuestionRedaction {
  reason: string;
  redactedAt: string;
  redactedBy: null;
  /** 元に戻した日時。いまも伏せていれば null */
  restoredAt: string | null;
  restoredBy: null;
}

/** エクスポートされたパイプライン設定変更ログ（changedBy は null に変換） */
export interface ExportPipelineConfigChangeLog {
  _exportId: string;
  _originalId: string;
  stageId: string;
  /** システム設定からの変更なら "system"。以前の版で書き出したファイルには無い */
  origin?: "system" | null;
  previousModel?: string | null;
  previousPrompt?: string | null;
  newModel?: string | null;
  newPrompt?: string | null;
  reason: string;
  /** 元環境の管理者IDは再現不可能なため null */
  changedBy: null;
  changedAt: string;
  createdAt: string;
  updatedAt: string;
}

/** エクスポートされた政策ドラフト */
export interface ExportPolicyDraft {
  _exportId: string;
  _originalId: string;
  /** SharpQuestion の _exportId */
  questionId: string;
  title: string;
  content: string;
  /** Problem の _exportId 配列 */
  sourceProblemIds: string[];
  /** Solution の _exportId 配列 */
  sourceSolutionIds: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** エクスポートされたダイジェストドラフト */
export interface ExportDigestDraft {
  _exportId: string;
  _originalId: string;
  /** SharpQuestion の _exportId */
  questionId: string;
  /** PolicyDraft の _exportId */
  policyDraftId: string;
  title: string;
  content: string;
  /** Problem の _exportId 配列 */
  sourceProblemIds: string[];
  /** Solution の _exportId 配列 */
  sourceSolutionIds: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** エクスポートされた議論分析の軸オプション */
export interface ExportDebateAxisOption {
  label: string;
  description: string;
}

/** エクスポートされた議論分析の軸 */
export interface ExportDebateAxis {
  title: string;
  options: ExportDebateAxisOption[];
}

/** エクスポートされた議論分析 */
export interface ExportDebateAnalysis {
  _exportId: string;
  _originalId: string;
  /** SharpQuestion の _exportId */
  questionId: string;
  questionText: string;
  axes: ExportDebateAxis[];
  agreementPoints: string[];
  disagreementPoints: string[];
  sourceProblemIds: string[];
  sourceSolutionIds: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** エクスポートされた重要論点ビジュアルレポート */
export interface ExportQuestionVisualReport {
  _exportId: string;
  _originalId: string;
  /** SharpQuestion の _exportId */
  questionId: string;
  questionText: string;
  overallAnalysis: string;
  /** Problem の _exportId 配列 */
  sourceProblemIds: string[];
  /** Solution の _exportId 配列 */
  sourceSolutionIds: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** エクスポートされた重要論点関連付け */
export interface ExportQuestionLink {
  _exportId: string;
  _originalId: string;
  /** SharpQuestion の _exportId */
  questionId: string;
  /** Problem または Solution の _exportId */
  linkedItemId: string;
  linkedItemType: "problem" | "solution";
  linkType: "prompts_question" | "answers_question";
  relevanceScore?: number | null;
  rationale?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** エクスポートされたレポートサンプルのissueアイテム */
export interface ExportReportIssue {
  title: string;
  description: string;
}

/** エクスポートされたレポートサンプル */
export interface ExportReportExample {
  _exportId: string;
  _originalId: string;
  /** SharpQuestion の _exportId */
  questionId: string;
  introduction: string;
  issues: ExportReportIssue[];
  /** 材料にした Problem・Solution の _exportId 配列（Issue #512）。この項目より前に書き出したファイルには無い */
  sourceProblemIds?: string[];
  sourceSolutionIds?: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** エクスポートされたいいね */
export interface ExportLike {
  _exportId: string;
  _originalId: string;
  userId: string;
  /** SharpQuestion/Problem/Solution の _exportId */
  targetId: string;
  targetType: "question" | "problem" | "solution";
  createdAt: string;
  updatedAt: string;
}

/**
 * 「その他の意見」の要約のグループ（issue #147）
 * グループにも _exportId を割り当て、インポート先で新しい ObjectID を振り直す
 * （参加者が要約を起点に対話を始めた記録から、グループを参照できるようにするため）
 */
interface ExportOtherOpinionsGroup {
  _exportId: string;
  _originalId: string;
  summary: string;
  /** 要約の材料にした Problem の _exportId 配列 */
  problemIds: string[];
  /** 要約の材料にした Solution の _exportId 配列。解決策を材料に加える前に書き出したファイルには無い */
  solutionIds?: string[];
}

/** 「その他の意見」の1つの版（テーマ単位。上書きせずに版を重ねる） */
export interface ExportOtherOpinions {
  _exportId: string;
  _originalId: string;
  groups: ExportOtherOpinionsGroup[];
  /** 要約の材料をすべて記録したか（Issue #512）。この項目より前に書き出したファイルには無い */
  recordsAllSources?: boolean;
  /** LLM に渡した Problem・Solution の _exportId 配列（どのグループにも入らなかった意見も含む）。この項目より前に書き出したファイルには無い */
  sourceProblemIds?: string[];
  sourceSolutionIds?: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * テーマの参考資料（issue #200）
 *
 * 注意: _exportId は、AI の発言の引用（issue #273）から資料を指すために使う。
 *       この項目を加える前に書き出したファイルには _exportId と textRevision が無いため、任意項目とする。
 *       作成者（管理者のID）は、インポート先の環境では意味を持たないため含めない
 */
export interface ExportThemeDocument {
  _exportId?: string;
  /** 本文の版。引用が、取り込んだ本文と同じ版を指しているかを見分けるために引き継ぐ */
  textRevision?: number;
  fileName: string;
  fileType: ThemeDocumentFileType;
  text: string;
  /** 生成済みのソースガイド。無い資料は null（この項目を加える前に書き出したファイルでは省略されている） */
  sourceGuide: { summary: string; topics: string[] } | null;
  createdAt: string;
  updatedAt: string;
}

// =====================
// エクスポートデータのルート型
// =====================

/**
 * テーマ全体のエクスポートデータ型
 *
 * この型のオブジェクトがエクスポートJSONのルートとなる。
 * インポート時はこの型に対してバリデーションを実施してからインポート処理を行う。
 */
export interface ThemeExportData {
  /** エクスポートフォーマットのバージョン */
  version: ExportVersion;
  /** エクスポート日時（ISO8601形式） */
  exportedAt: string;
  /** テーマの基本情報 */
  theme: ExportTheme;
  chatThreads: ExportChatThread[];
  importedItems: ExportImportedItem[];
  problems: ExportProblem[];
  solutions: ExportSolution[];
  sharpQuestions: ExportSharpQuestion[];
  pipelineConfigChangeLogs: ExportPipelineConfigChangeLog[];
  policyDrafts: ExportPolicyDraft[];
  digestDrafts: ExportDigestDraft[];
  debateAnalyses: ExportDebateAnalysis[];
  questionVisualReports: ExportQuestionVisualReport[];
  questionLinks: ExportQuestionLink[];
  reportExamples: ExportReportExample[];
  /** いいねデータ（エクスポート時のオプション設定に応じて含まれる場合がある。省略時は空配列として扱う） */
  likes: ExportLike[];
  /** 「その他の意見」の全版。この項目を加える前に書き出したファイルには無いため、省略時は空配列として扱う */
  otherOpinions: ExportOtherOpinions[];
  /** テーマの参考資料。この項目を加える前に書き出したファイルには無いため、省略時は空配列として扱う */
  themeDocuments: ExportThemeDocument[];
}

// =====================
// バリデーション
// =====================

/** バリデーションエラー型 */
export class ExportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportValidationError";
  }
}

/** 値が空でない文字列かを判定する */
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/** 値が0以上の整数かを判定する（段落番号・本文の版の検証に使う。issue #273） */
const isNonNegativeInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

/** 値が日時として読める文字列かを判定する（インポート時に new Date で Date に戻すため） */
const isDateString = (value: unknown): value is string =>
  typeof value === "string" && !Number.isNaN(Date.parse(value));

/**
 * エクスポートファイルの themeDocuments を検証し、参考資料の配列に変換する
 *
 * 検証内容: 配列であること、各資料のファイル名・形式・テキスト・日時、合計文字数の上限
 */
const parseExportThemeDocuments = (
  value: unknown
): Result<ExportThemeDocument[], ExportValidationError> => {
  if (!Array.isArray(value)) {
    return err(
      new ExportValidationError("themeDocuments は配列である必要があります")
    );
  }

  const documents: ExportThemeDocument[] = [];
  // 引用が指す資料を一意に決められるよう、_exportId の重なりを検出する
  const exportIds = new Set<string>();
  for (const [index, item] of value.entries()) {
    const label = `themeDocuments[${index}]`;
    if (typeof item !== "object" || item === null) {
      return err(
        new ExportValidationError(`${label} がオブジェクトではありません`)
      );
    }
    const {
      _exportId,
      textRevision,
      fileName,
      fileType,
      text,
      sourceGuide,
      createdAt,
      updatedAt,
    } = item as Record<string, unknown>;
    // _exportId と textRevision は、引用（issue #273）を加える前に書き出したファイルには無い
    if (_exportId !== undefined && !isNonEmptyString(_exportId)) {
      return err(new ExportValidationError(`${label}._exportId が不正です`));
    }
    if (_exportId !== undefined && exportIds.has(_exportId)) {
      return err(
        new ExportValidationError(
          `${label}._exportId "${_exportId}" が重複しています`
        )
      );
    }
    if (textRevision !== undefined && !isNonNegativeInteger(textRevision)) {
      return err(new ExportValidationError(`${label}.textRevision が不正です`));
    }
    if (!isNonEmptyString(fileName)) {
      return err(new ExportValidationError(`${label}.fileName が不正です`));
    }
    if (!isThemeDocumentFileType(fileType)) {
      return err(new ExportValidationError(`${label}.fileType が不正です`));
    }
    if (!isNonEmptyString(text)) {
      return err(new ExportValidationError(`${label}.text が不正です`));
    }
    if (!isDateString(createdAt) || !isDateString(updatedAt)) {
      return err(
        new ExportValidationError(`${label} の作成・更新日時が不正です`)
      );
    }
    const parsedSourceGuide =
      sourceGuide === undefined || sourceGuide === null
        ? null
        : parseThemeDocumentSourceGuide(sourceGuide);
    if (
      sourceGuide !== undefined &&
      sourceGuide !== null &&
      !parsedSourceGuide
    ) {
      return err(new ExportValidationError(`${label}.sourceGuide が不正です`));
    }
    if (_exportId !== undefined) {
      exportIds.add(_exportId);
    }
    documents.push({
      ...(_exportId !== undefined ? { _exportId } : {}),
      ...(textRevision !== undefined ? { textRevision } : {}),
      fileName,
      fileType,
      text,
      sourceGuide: parsedSourceGuide,
      createdAt,
      updatedAt,
    });
  }

  const totalChars = documents.reduce(
    (total, doc) => total + countThemeDocumentChars(doc.text),
    0
  );
  if (totalChars > MAX_THEME_DOCUMENT_TOTAL_CHARS) {
    return err(
      new ExportValidationError(
        `参考資料の合計文字数（${totalChars}字）が上限（${MAX_THEME_DOCUMENT_TOTAL_CHARS}字）を超えています`
      )
    );
  }
  return ok(documents);
};

/**
 * エクスポートデータのバリデーション
 *
 * @param data - バリデーション対象のデータ（unknown型でも受け付ける）
 * @returns 有効なデータは ok(data)、無効なデータは err(ExportValidationError) を返す
 *
 * 検証内容:
 *   1. version フィールドの存在とサポート対象バージョンチェック
 *   2. theme フィールドと必須フィールドの存在チェック
 *   3. 重要論点の状態と取り下げの記録の形のチェック（issue #272）、意見の公開の状態のチェック（Issue #512）
 *   4. 全コレクションの _exportId 参照整合性チェック
 */
export function validateExportData(
  data: unknown
): Result<ThemeExportData, ExportValidationError> {
  // --- 1. 基本的な型チェック ---
  if (typeof data !== "object" || data === null) {
    return err(
      new ExportValidationError(
        "エクスポートデータがオブジェクトではありません"
      )
    );
  }

  const obj = data as Record<string, unknown>;

  // --- 2. version チェック ---
  if (
    !("version" in obj) ||
    obj.version === undefined ||
    obj.version === null
  ) {
    return err(
      new ExportValidationError("必須フィールドが不足しています: version")
    );
  }

  if (!SUPPORTED_EXPORT_VERSIONS.includes(obj.version as ExportVersion)) {
    return err(
      new ExportValidationError(
        `サポートされていないエクスポートバージョンです: ${obj.version}`
      )
    );
  }

  // --- 2.5. exportedAt チェック ---
  if (
    !("exportedAt" in obj) ||
    typeof obj.exportedAt !== "string" ||
    !obj.exportedAt
  ) {
    return err(
      new ExportValidationError("必須フィールドが不足しています: exportedAt")
    );
  }

  // --- 3. theme チェック ---
  if (!("theme" in obj) || obj.theme === undefined || obj.theme === null) {
    return err(
      new ExportValidationError("必須フィールドが不足しています: theme")
    );
  }

  const theme = obj.theme as Record<string, unknown>;
  if (!theme.title || typeof theme.title !== "string") {
    return err(
      new ExportValidationError("必須フィールドが不足しています: theme.title")
    );
  }

  // --- 4. コレクションの存在チェック（配列であること）---
  // likes は省略可能（エクスポート時に includeLikes: false の場合は含まれない）
  const requiredArrayFields = [
    "chatThreads",
    "importedItems",
    "problems",
    "solutions",
    "sharpQuestions",
    "pipelineConfigChangeLogs",
    "policyDrafts",
    "digestDrafts",
    "debateAnalyses",
    "questionVisualReports",
    "questionLinks",
    "reportExamples",
  ];

  for (const field of requiredArrayFields) {
    if (!Array.isArray(obj[field])) {
      return err(
        new ExportValidationError(
          `必須フィールドが不足しています: ${field}（配列であること）`
        )
      );
    }
  }

  // otherOpinions は省略可能（この項目を加える前に書き出したファイルには無い）。
  // ただし、ある場合に配列でなければ壊れたファイルとして扱う
  if (obj.otherOpinions !== undefined && !Array.isArray(obj.otherOpinions)) {
    return err(
      new ExportValidationError("otherOpinions は配列である必要があります")
    );
  }

  // themeDocuments は省略可能（この項目を加える前に書き出したファイルには無い）。
  // 参考資料はそのまま DB に入り、チャットAIに渡るため、資料ごとの形と合計文字数をここで検証する
  const themeDocumentsResult =
    obj.themeDocuments === undefined
      ? ok<ExportThemeDocument[], ExportValidationError>([])
      : parseExportThemeDocuments(obj.themeDocuments);
  if (themeDocumentsResult.isErr()) {
    return err(themeDocumentsResult.error);
  }

  // 重要論点の生成方法も DB の enum に入るため、ここで検証する。無い・null は選んでいないテーマとして受け付ける
  if (
    theme.questionGenerationMethod !== undefined &&
    theme.questionGenerationMethod !== null &&
    !isQuestionGenerationMethod(theme.questionGenerationMethod)
  ) {
    return err(
      new ExportValidationError(
        // 受け取った値は文字列にできないこともあるため（{"toString": null} など）、メッセージに含めない
        `theme.questionGenerationMethod が不正です（${QUESTION_GENERATION_METHODS.join("・")} のいずれか）`
      )
    );
  }

  // 主催者の文（Issue #638）は参加者にそのまま見せるため、型を検証する。無い・null は空の欄として受け付ける
  for (const field of HOST_MESSAGE_FIELDS) {
    const text = theme[field] ?? null;
    const updatedAt = theme[`${field}UpdatedAt`] ?? null;
    if (text !== null && typeof text !== "string") {
      return err(
        new ExportValidationError(`theme.${field} は文字列で指定してください`)
      );
    }
    if (
      updatedAt !== null &&
      (typeof updatedAt !== "string" || Number.isNaN(Date.parse(updatedAt)))
    ) {
      return err(
        new ExportValidationError(
          `theme.${field}UpdatedAt が日時ではありません`
        )
      );
    }
  }

  // 公開のしかた（Issue #512）が壊れたファイルは、確かめる前の意見が参加者に見えるおそれがあるため取り込まない
  if (
    theme.opinionPublicationMode !== undefined &&
    theme.opinionPublicationMode !== null &&
    !isOpinionPublicationMode(theme.opinionPublicationMode)
  ) {
    return err(
      new ExportValidationError("theme.opinionPublicationMode が不正です")
    );
  }

  // 重要論点の状態は DB の enum に入るため、取り込みで書き込みを始める前にここで検証する
  const questionStatusError = findInvalidQuestionStatus(obj.sharpQuestions);
  if (questionStatusError !== null) {
    return err(questionStatusError);
  }

  // 意見の公開の状態（Issue #512）が壊れたファイルは、非公開の意見が参加者に見えるおそれがあるため取り込まない
  for (const field of ["problems", "solutions"] as const) {
    const opinionVisibilityError = findInvalidOpinionVisibility(
      field,
      obj[field] as unknown[]
    );
    if (opinionVisibilityError !== null) {
      return err(opinionVisibilityError);
    }
  }

  // likes・otherOpinions が省略されている場合は空配列に正規化する（元オブジェクトを変更しないようコピーする）
  const raw = data as ThemeExportData;
  const exportData: ThemeExportData = {
    ...raw,
    likes: Array.isArray(raw.likes) ? raw.likes : [],
    otherOpinions: Array.isArray(raw.otherOpinions) ? raw.otherOpinions : [],
    themeDocuments: themeDocumentsResult.value,
  };

  // --- 5. 参照整合性チェック ---
  try {
    const referenceCheckResult = validateReferences(exportData);
    if (referenceCheckResult.isErr()) {
      return err(referenceCheckResult.error);
    }
  } catch (e) {
    return err(
      new ExportValidationError(
        `参照整合性チェック中にエラーが発生しました: ${e instanceof Error ? e.message : String(e)}`
      )
    );
  }

  return ok(exportData);
}

/**
 * 課題・解決策の公開の状態と、非公開にした記録の形を検証する（Issue #512）
 *
 * @param field - 検証する項目の名前（エラーの文に使う）
 * @param opinions - 課題または解決策の配列
 * @returns 不正な意見があればその内容を示すエラー、無ければ null
 * 注意: 状態の無い意見は、状態を加える前に書き出した意見として受け付ける（公開として取り込む）。
 *       記録と状態の食い違い（非公開なのに記録が無い、戻した日時が無いのに公開など）も不正とする。
 */
function findInvalidOpinionVisibility(
  field: "problems" | "solutions",
  opinions: unknown[]
): ExportValidationError | null {
  for (const [index, opinion] of opinions.entries()) {
    if (typeof opinion !== "object" || opinion === null) {
      return new ExportValidationError(
        `${field}[${index}] がオブジェクトではありません`
      );
    }
    const { visibility, hiding, outputsStaleBefore } = opinion as Record<
      string,
      unknown
    >;
    // 壊れた値を無いものとして取り込むと、止めていた生成物が参加者に見えるため、取り込まない
    if (outputsStaleBefore !== undefined && !isDateString(outputsStaleBefore)) {
      return new ExportValidationError(
        `${field}[${index}] の outputsStaleBefore が不正です`
      );
    }
    if (
      visibility !== undefined &&
      !OPINION_VISIBILITIES.some((known) => known === visibility)
    ) {
      return new ExportValidationError(
        `${field}[${index}] の公開の状態が不正です`
      );
    }
    const isHidden = visibility === "hidden";
    if (hiding === undefined && !isHidden) continue;
    const { reason, hiddenAt, restoredAt, hiddenVersion } = (hiding ??
      {}) as Record<string, unknown>;
    const isRestored = restoredAt !== undefined && restoredAt !== null;
    if (
      !isOpinionHidingReason(reason) ||
      !isDateString(hiddenAt) ||
      (hiddenVersion !== undefined && typeof hiddenVersion !== "number") ||
      (isRestored && !isDateString(restoredAt)) ||
      isHidden === isRestored
    ) {
      return new ExportValidationError(
        `${field}[${index}] の、非公開にした記録が不正です`
      );
    }
  }
  return null;
}

/** 文を伏せた記録（Issue #596）が、理由と日時を正しく持つかを判定する */
function isValidRedactionRecord(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const { reason, redactedAt, restoredAt } = value as Record<string, unknown>;
  return (
    typeof reason === "string" &&
    reason.length > 0 &&
    isDateString(redactedAt) &&
    (restoredAt === undefined ||
      restoredAt === null ||
      isDateString(restoredAt))
  );
}

/**
 * 重要論点の状態と、取り下げの記録・文を伏せた記録の形を検証する（issue #272, #596）
 *
 * @param sharpQuestions - エクスポートデータの sharpQuestions（配列であることは確認済み）
 * @returns 不正な論点があればその内容を示すエラー、無ければ null
 *
 * 注意: 状態の無い論点は、状態を加える前に書き出した以前の論点として受け付ける（公開中として取り込む）。
 *       取り下げた論点は、理由と取り下げた日時の記録を必ず持つ（取り込み先で参加者に表示するため）。
 *       文を伏せた記録が壊れているときは取り込まない。無いものとして取り込むと、伏せた文が参加者に見えるため。
 */
function findInvalidQuestionStatus(
  sharpQuestions: unknown
): ExportValidationError | null {
  if (!Array.isArray(sharpQuestions)) return null;
  for (const question of sharpQuestions) {
    // 壊れた・手で編集したファイルでは要素が null などになりうる。分割代入で例外にせず検証エラーにする（issue #283）
    if (typeof question !== "object" || question === null) {
      return new ExportValidationError(
        `重要論点の要素がオブジェクトではありません: ${String(question)}`
      );
    }
    const { _exportId, status, withdrawal, redaction } = question as Record<
      string,
      unknown
    >;
    if (
      redaction !== undefined &&
      (status !== "withdrawn" || !isValidRedactionRecord(redaction))
    ) {
      return new ExportValidationError(
        `重要論点 ${String(_exportId)} の、文を伏せた記録が不正です`
      );
    }
    if (status === undefined) continue;
    if (!QUESTION_STATUSES.includes(status as QuestionStatus)) {
      return new ExportValidationError(
        `重要論点 ${String(_exportId)} の状態が不正です: ${String(status)}`
      );
    }
    if (status !== "withdrawn") continue;
    const record = withdrawal as Record<string, unknown> | null | undefined;
    const hasValidRecord =
      typeof record === "object" &&
      record !== null &&
      typeof record.reason === "string" &&
      record.reason.length > 0 &&
      typeof record.withdrawnAt === "string" &&
      !Number.isNaN(Date.parse(record.withdrawnAt));
    if (!hasValidRecord) {
      return new ExportValidationError(
        `取り下げた重要論点 ${String(_exportId)} に、取り下げの理由と日時の記録がありません`
      );
    }
  }
  return null;
}

/**
 * エクスポートデータ内の _exportId 参照整合性を検証する
 *
 * 全ての _exportId 参照先が実際に存在することを確認する。
 * 参照元 -> 参照先の関係:
 *   - chatThread.extractedProblemIds -> problems
 *   - chatThread.extractedSolutionIds -> solutions
 *   - chatThread.questionId -> sharpQuestions
 *   - importedItem.extractedProblemIds -> problems
 *   - importedItem.extractedSolutionIds -> solutions
 *   - problem.sourceOriginId -> chatThreads | importedItems
 *   - chatThread.messages[].origin.id / problem.originOpinion.id / solution.originOpinion.id
 *       -> problems | solutions | sharpQuestions | otherOpinions[].groups（origin の type に応じて）
 *   - solution.sourceOriginId -> chatThreads | importedItems
 *   - sharpQuestion.sourceProblemIds -> problems
 *   - policyDraft.questionId -> sharpQuestions
 *   - policyDraft.sourceProblemIds -> problems
 *   - policyDraft.sourceSolutionIds -> solutions
 *   - digestDraft.questionId -> sharpQuestions
 *   - digestDraft.policyDraftId -> policyDrafts
 *   - digestDraft.sourceProblemIds -> problems
 *   - digestDraft.sourceSolutionIds -> solutions
 *   - debateAnalysis.questionId -> sharpQuestions
 *   - questionVisualReport.questionId -> sharpQuestions
 *   - questionLink.questionId -> sharpQuestions
 *   - questionLink.linkedItemId -> problems | solutions
 *   - reportExample.questionId -> sharpQuestions
 *   - reportExample.sourceProblemIds -> problems / reportExample.sourceSolutionIds -> solutions（Issue #512）
 *   - like.targetId -> sharpQuestions | problems | solutions
 *   - otherOpinions[].groups[].problemIds -> problems
 *   - otherOpinions[].groups[].solutionIds -> solutions
 *   - chatThread.messages[].referenceCitations[].documentId -> themeDocuments（issue #273）
 */
function validateReferences(
  data: ThemeExportData
): Result<void, ExportValidationError> {
  // _exportId のセットを構築
  const problemIds = new Set(data.problems.map((p) => p._exportId));
  const solutionIds = new Set(data.solutions.map((s) => s._exportId));
  const chatThreadIds = new Set(data.chatThreads.map((ct) => ct._exportId));
  const importedItemIds = new Set(data.importedItems.map((ii) => ii._exportId));
  const sharpQuestionIds = new Set(data.sharpQuestions.map((q) => q._exportId));
  const policyDraftIds = new Set(data.policyDrafts.map((pd) => pd._exportId));
  const sourceOriginIds = new Set([...chatThreadIds, ...importedItemIds]);
  const otherOpinionGroupIds = new Set(
    data.otherOpinions.flatMap((oo) => oo.groups.map((g) => g._exportId))
  );
  const themeDocumentIds = new Set(
    data.themeDocuments.flatMap((doc) =>
      doc._exportId === undefined ? [] : [doc._exportId]
    )
  );

  /** 指定された _exportId が指定のセットに存在するか検証するヘルパー */
  function checkRef(
    id: string,
    validSet: Set<string>,
    context: string
  ): Result<void, ExportValidationError> {
    if (!validSet.has(id)) {
      return err(
        new ExportValidationError(
          `参照整合性エラー: ${context} で参照されている _exportId "${id}" が見つかりません`
        )
      );
    }
    return ok(undefined);
  }

  /**
   * 起点の意見への参照を検証するヘルパー（issue #177）
   * 起点の種類に応じた参照先に _exportId があるかを確かめ、種類と参照先の食い違いも検出する。
   * ファイルは外部入力のため、未知の種類も err にする
   */
  function checkOriginRef(
    origin: ExportOpinionOriginRef,
    context: string
  ): Result<void, ExportValidationError> {
    switch (origin.type) {
      case "problem":
        return checkRef(origin.id, problemIds, context);
      case "solution":
        return checkRef(origin.id, solutionIds, context);
      case "question":
        return checkRef(origin.id, sharpQuestionIds, context);
      case "otherOpinion":
        return checkRef(origin.id, otherOpinionGroupIds, context);
      default:
        return err(
          new ExportValidationError(
            `参照整合性エラー: ${context} の起点の種類 "${String(origin.type)}" は不明です`
          )
        );
    }
  }

  /**
   * AI の発言の引用（issue #273）の形と、引用が指す参考資料を検証するヘルパー
   * 引用はそのまま DB に入り参加者の画面に出るため、形も外部入力として確かめる
   */
  function checkReferenceCitations(
    citations: unknown,
    context: string
  ): Result<void, ExportValidationError> {
    if (!Array.isArray(citations)) {
      return err(new ExportValidationError(`${context} が配列ではありません`));
    }
    for (const citation of citations) {
      if (typeof citation !== "object" || citation === null) {
        return err(
          new ExportValidationError(`${context} に不正な引用があります`)
        );
      }
      const { label, documentId, fileName, textRevision, paragraphIndex } =
        citation as Record<string, unknown>;
      if (
        !isNonEmptyString(label) ||
        !isNonEmptyString(documentId) ||
        !isNonEmptyString(fileName) ||
        !isNonNegativeInteger(textRevision) ||
        !isNonNegativeInteger(paragraphIndex)
      ) {
        return err(
          new ExportValidationError(`${context} に不正な引用があります`)
        );
      }
      const r = checkRef(documentId, themeDocumentIds, context);
      if (r.isErr()) return r;
    }
    return ok(undefined);
  }

  // chatThread の参照チェック
  for (const ct of data.chatThreads) {
    for (const pid of ct.extractedProblemIds) {
      const r = checkRef(
        pid,
        problemIds,
        `chatThread(${ct._exportId}).extractedProblemIds`
      );
      if (r.isErr()) return r;
    }
    for (const sid of ct.extractedSolutionIds) {
      const r = checkRef(
        sid,
        solutionIds,
        `chatThread(${ct._exportId}).extractedSolutionIds`
      );
      if (r.isErr()) return r;
    }
    if (ct.questionId !== null && ct.questionId !== undefined) {
      const r = checkRef(
        ct.questionId,
        sharpQuestionIds,
        `chatThread(${ct._exportId}).questionId`
      );
      if (r.isErr()) return r;
    }
    for (const m of ct.messages) {
      if (m.origin) {
        const r = checkOriginRef(
          m.origin,
          `chatThread(${ct._exportId}).messages[].origin`
        );
        if (r.isErr()) return r;
      }
      if (m.referenceCitations !== undefined) {
        const r = checkReferenceCitations(
          m.referenceCitations,
          `chatThread(${ct._exportId}).messages[].referenceCitations`
        );
        if (r.isErr()) return r;
      }
    }
  }

  // importedItem の参照チェック
  for (const ii of data.importedItems) {
    for (const pid of ii.extractedProblemIds) {
      const r = checkRef(
        pid,
        problemIds,
        `importedItem(${ii._exportId}).extractedProblemIds`
      );
      if (r.isErr()) return r;
    }
    for (const sid of ii.extractedSolutionIds) {
      const r = checkRef(
        sid,
        solutionIds,
        `importedItem(${ii._exportId}).extractedSolutionIds`
      );
      if (r.isErr()) return r;
    }
  }

  // problem の参照チェック
  for (const p of data.problems) {
    const r = checkRef(
      p.sourceOriginId,
      sourceOriginIds,
      `problem(${p._exportId}).sourceOriginId`
    );
    if (r.isErr()) return r;
    if (p.originOpinion) {
      const originResult = checkOriginRef(
        p.originOpinion,
        `problem(${p._exportId}).originOpinion`
      );
      if (originResult.isErr()) return originResult;
    }
  }

  // solution の参照チェック
  for (const s of data.solutions) {
    const r = checkRef(
      s.sourceOriginId,
      sourceOriginIds,
      `solution(${s._exportId}).sourceOriginId`
    );
    if (r.isErr()) return r;
    if (s.originOpinion) {
      const originResult = checkOriginRef(
        s.originOpinion,
        `solution(${s._exportId}).originOpinion`
      );
      if (originResult.isErr()) return originResult;
    }
  }

  // sharpQuestion の参照チェック
  for (const q of data.sharpQuestions) {
    for (const pid of q.sourceProblemIds) {
      const r = checkRef(
        pid,
        problemIds,
        `sharpQuestion(${q._exportId}).sourceProblemIds`
      );
      if (r.isErr()) return r;
    }
  }

  // policyDraft の参照チェック
  for (const pd of data.policyDrafts) {
    const r1 = checkRef(
      pd.questionId,
      sharpQuestionIds,
      `policyDraft(${pd._exportId}).questionId`
    );
    if (r1.isErr()) return r1;
    for (const pid of pd.sourceProblemIds) {
      const r = checkRef(
        pid,
        problemIds,
        `policyDraft(${pd._exportId}).sourceProblemIds`
      );
      if (r.isErr()) return r;
    }
    for (const sid of pd.sourceSolutionIds) {
      const r = checkRef(
        sid,
        solutionIds,
        `policyDraft(${pd._exportId}).sourceSolutionIds`
      );
      if (r.isErr()) return r;
    }
  }

  // digestDraft の参照チェック
  for (const dd of data.digestDrafts) {
    const r1 = checkRef(
      dd.questionId,
      sharpQuestionIds,
      `digestDraft(${dd._exportId}).questionId`
    );
    if (r1.isErr()) return r1;
    const r2 = checkRef(
      dd.policyDraftId,
      policyDraftIds,
      `digestDraft(${dd._exportId}).policyDraftId`
    );
    if (r2.isErr()) return r2;
    for (const pid of dd.sourceProblemIds) {
      const r = checkRef(
        pid,
        problemIds,
        `digestDraft(${dd._exportId}).sourceProblemIds`
      );
      if (r.isErr()) return r;
    }
    for (const sid of dd.sourceSolutionIds) {
      const r = checkRef(
        sid,
        solutionIds,
        `digestDraft(${dd._exportId}).sourceSolutionIds`
      );
      if (r.isErr()) return r;
    }
  }

  // debateAnalysis の参照チェック
  for (const da of data.debateAnalyses) {
    const r = checkRef(
      da.questionId,
      sharpQuestionIds,
      `debateAnalysis(${da._exportId}).questionId`
    );
    if (r.isErr()) return r;
    for (const pid of da.sourceProblemIds) {
      const r2 = checkRef(
        pid,
        problemIds,
        `debateAnalysis(${da._exportId}).sourceProblemIds`
      );
      if (r2.isErr()) return r2;
    }
    for (const sid of da.sourceSolutionIds) {
      const r2 = checkRef(
        sid,
        solutionIds,
        `debateAnalysis(${da._exportId}).sourceSolutionIds`
      );
      if (r2.isErr()) return r2;
    }
  }

  // questionVisualReport の参照チェック
  for (const qvr of data.questionVisualReports) {
    const r = checkRef(
      qvr.questionId,
      sharpQuestionIds,
      `questionVisualReport(${qvr._exportId}).questionId`
    );
    if (r.isErr()) return r;
    for (const pid of qvr.sourceProblemIds) {
      const r2 = checkRef(
        pid,
        problemIds,
        `questionVisualReport(${qvr._exportId}).sourceProblemIds`
      );
      if (r2.isErr()) return r2;
    }
    for (const sid of qvr.sourceSolutionIds) {
      const r2 = checkRef(
        sid,
        solutionIds,
        `questionVisualReport(${qvr._exportId}).sourceSolutionIds`
      );
      if (r2.isErr()) return r2;
    }
  }

  // questionLink の参照チェック
  for (const ql of data.questionLinks) {
    const r1 = checkRef(
      ql.questionId,
      sharpQuestionIds,
      `questionLink(${ql._exportId}).questionId`
    );
    if (r1.isErr()) return r1;
    const linkedSet =
      ql.linkedItemType === "problem" ? problemIds : solutionIds;
    const r2 = checkRef(
      ql.linkedItemId,
      linkedSet,
      `questionLink(${ql._exportId}).linkedItemId`
    );
    if (r2.isErr()) return r2;
  }

  // reportExample の参照チェック
  for (const re of data.reportExamples) {
    const r = checkRef(
      re.questionId,
      sharpQuestionIds,
      `reportExample(${re._exportId}).questionId`
    );
    if (r.isErr()) return r;
    for (const pid of re.sourceProblemIds ?? []) {
      const r2 = checkRef(
        pid,
        problemIds,
        `reportExample(${re._exportId}).sourceProblemIds`
      );
      if (r2.isErr()) return r2;
    }
    for (const sid of re.sourceSolutionIds ?? []) {
      const r2 = checkRef(
        sid,
        solutionIds,
        `reportExample(${re._exportId}).sourceSolutionIds`
      );
      if (r2.isErr()) return r2;
    }
  }

  // 「その他の意見」の参照チェック（材料にした課題と解決策）
  for (const oo of data.otherOpinions) {
    for (const [field, known] of [
      ["sourceProblemIds", problemIds],
      ["sourceSolutionIds", solutionIds],
    ] as const) {
      const ids: unknown = oo[field];
      if (ids === undefined) continue;
      // 壊れた記録を無いものとして取り込むと、非公開にした意見の入った要約が参加者に見えるため、取り込まない
      if (!Array.isArray(ids)) {
        return err(
          new ExportValidationError(
            `otherOpinions(${oo._exportId}).${field} は配列である必要があります`
          )
        );
      }
      for (const id of ids) {
        const r = checkRef(
          id,
          known,
          `otherOpinions(${oo._exportId}).${field}`
        );
        if (r.isErr()) return r;
      }
    }
    for (const group of oo.groups) {
      for (const pid of group.problemIds) {
        const r = checkRef(
          pid,
          problemIds,
          `otherOpinions(${oo._exportId}).groups(${group._exportId}).problemIds`
        );
        if (r.isErr()) return r;
      }
      if (
        group.solutionIds !== undefined &&
        !Array.isArray(group.solutionIds)
      ) {
        return err(
          new ExportValidationError(
            `otherOpinions(${oo._exportId}).groups(${group._exportId}).solutionIds は配列である必要があります`
          )
        );
      }
      for (const sid of group.solutionIds ?? []) {
        const r = checkRef(
          sid,
          solutionIds,
          `otherOpinions(${oo._exportId}).groups(${group._exportId}).solutionIds`
        );
        if (r.isErr()) return r;
      }
    }
  }

  // like の参照チェック
  for (const lk of data.likes) {
    const targetSet =
      lk.targetType === "question"
        ? sharpQuestionIds
        : lk.targetType === "problem"
          ? problemIds
          : solutionIds;
    const r = checkRef(
      lk.targetId,
      targetSet,
      `like(${lk._exportId}).targetId`
    );
    if (r.isErr()) return r;
  }

  return ok(undefined);
}
