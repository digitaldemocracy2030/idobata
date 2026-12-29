import type { Dispatch, SetStateAction } from "react";

// React関連の型定義
export interface OutletContext {
  userId: string | null;
  setUserId: Dispatch<SetStateAction<string | null>>;
}

// メッセージ関連の型定義
export interface Message {
  content: string;
  createdAt: Date;
  isStreaming?: boolean;
  id?: string;
}

export class UserMessage implements Message {
  content: string;
  createdAt: Date;
  isStreaming?: boolean;
  id?: string;
  constructor(
    content: string,
    createdAt: Date = new Date(),
    isStreaming = false,
    id?: string
  ) {
    this.content = content;
    this.createdAt = createdAt;
    this.isStreaming = isStreaming;
    this.id = id;
  }
}

/**
 * AI の発言の引用（issue #273）
 *
 * 資料を検索して答えた AI の発言で、本文中のラベル（[資料N-段落M]）が指す資料の段落。
 * 注意: label は角括弧を含まない（例: 資料1-段落12）。paragraphIndex は textRevision の版の本文での段落番号。
 */
export interface ReferenceCitation {
  label: string;
  documentId: string;
  fileName: string;
  textRevision: number;
  paragraphIndex: number;
}

export class SystemMessage implements Message {
  content: string;
  createdAt: Date;
  isStreaming?: boolean;
  id?: string;
  /** 資料を検索して答えた発言の引用。全文方式の発言や、引用の無い発言では undefined */
  referenceCitations?: ReferenceCitation[];
  constructor(
    content: string,
    createdAt: Date = new Date(),
    isStreaming = false,
    id?: string,
    referenceCitations?: ReferenceCitation[]
  ) {
    this.content = content;
    this.createdAt = createdAt;
    this.isStreaming = isStreaming;
    this.id = id;
    this.referenceCitations = referenceCitations;
  }
}

export class SystemNotification implements Message {
  content: string;
  createdAt: Date;
  isStreaming?: boolean;
  id?: string;
  /**
   * 通知を開いたときにだけ表示する補足（例: 登録された課題・解決策の全文）。
   * 指定がない通知は、content だけを表示する。
   */
  detail?: string;
  constructor(
    content: string,
    createdAt: Date = new Date(),
    isStreaming = false,
    id?: string,
    detail?: string
  ) {
    this.content = content;
    this.createdAt = createdAt;
    this.isStreaming = isStreaming;
    this.id = id;
    this.detail = detail;
  }
}

// 通知関連の型定義
export interface NotificationType {
  message: string;
  type: string;
  id: string;
}

export interface PreviousExtractions {
  problems: Problem[];
  solutions: Solution[];
}

// ドメインオブジェクトの型定義
export interface Problem {
  _id: string;
  statement: string;
  version?: number;
  sourceType?: string;
  createdAt?: string;
  /**
   * 参加者自身の対話から抽出した意見か（issue #177）。
   * テーマ詳細・重要論点の詳細の API だけが返す。true の意見には「私もそう思う」等の代わりに「この意見を直す・足す」を出す（issue #186）
   */
  isMine?: boolean;
}

export interface Solution {
  _id: string;
  statement: string;
  version?: number;
  sourceType?: string;
  createdAt?: string;
  /**
   * 参加者自身の対話から抽出した意見か（issue #177）。
   * テーマ詳細・重要論点の詳細の API だけが返す。true の意見には「私もそう思う」等の代わりに「この意見を直す・足す」を出す（issue #186）
   */
  isMine?: boolean;
}

export interface Question {
  _id: string;
  questionText: string;
  tagLine?: string;
  tags?: string[];
  createdAt?: string;
  issueCount?: number; // 追加: 関連する課題の数
  solutionCount?: number; // 追加: 関連する解決策の数
  likeCount?: number;
  themeId?: string;
  /**
   * 公開の状態（issue #272）。参加者向けの API は、受け付け中の論点と取り下げた論点だけを返す。
   * 状態を持たない以前の論点は公開中として扱う
   */
  status?: "published" | "withdrawn";
  /** 取り下げの記録（取り下げた論点だけが持つ） */
  withdrawal?: QuestionWithdrawal;
}

/** 重要論点の取り下げの記録のうち、参加者に見せる部分（issue #272） */
interface QuestionWithdrawal {
  /** 管理者が書いた取り下げの理由 */
  reason: string;
  /** 取り下げた日時（ISO 8601 形式） */
  withdrawnAt: string;
}

/** 取り下げた重要論点の文を伏せた記録のうち、参加者に見せる部分（Issue #596） */
export interface QuestionRedaction {
  /** 管理者が書いた、伏せた理由 */
  reason: string;
  /** 伏せた日時（ISO 8601 形式） */
  redactedAt: string;
}

/** テーマ詳細の API が返す、管理者が取り下げた重要論点（issue #272） */
export interface WithdrawnQuestion {
  _id: string;
  tagLine?: string;
  /** 管理者が文を伏せた論点では、API が返さない（Issue #596） */
  questionText?: string;
  withdrawal: QuestionWithdrawal;
  redaction?: QuestionRedaction;
}

/** 管理者が意見を非公開にした理由の区分（Issue #512） */
export type HiddenOpinionReason =
  | "personal_info"
  | "defamation"
  | "author_request"
  | "other";

/** テーマ詳細の API が返す、管理者が非公開にした意見の件数（Issue #512）。個々の意見の文や ID は含まない */
export interface HiddenOpinions {
  total: number;
  byReason: Record<HiddenOpinionReason, number>;
}

export interface RelatedProblem extends Problem {
  relevanceScore: number;
}

export interface RelatedSolution extends Solution {
  relevanceScore: number;
}

export interface QuestionDetails {
  question: Question;
  relatedProblems: RelatedProblem[];
  relatedSolutions: RelatedSolution[];
}

// UI関連の型定義
export type TabType = "questions" | "problems" | "solutions" | "policies";

export interface Theme {
  _id: string;
  title: string;
  description?: string;
  /** 結果の使い道と主催者からの返事（Issue #638）。日時は ISO 8601 文字列。空の欄と、以前のテーマには無い */
  resultUsage?: string;
  resultUsageUpdatedAt?: string | null;
  hostReply?: string;
  hostReplyUpdatedAt?: string | null;
  /** テーマのライフサイクルステータス。draft: 非公開、active: 公開中、closed: 募集終了（閲覧可）、archived: 完全非公開 */
  status?: "draft" | "active" | "closed" | "archived";
  /**
   * 抜き出した意見をいつ見せるか（Issue #512）。after_review なら、管理者が確かめるまで見せない。
   * 注意: 選んでいないテーマと、この項目より前のバックエンドは返さない（すぐに見せる）
   */
  opinionPublicationMode?: "automatic" | "after_review";
  keyQuestionCount?: number;
  commentCount?: number;
  tags?: string[];
}

/**
 * テーマ詳細の API が返す「その他の意見」（issue #147）
 *
 * 注意: バックエンドは材料にした課題の ID を返さないため、要約だけを持つ。
 */
export interface OtherOpinions {
  /** 最新の版を作成した日時（ISO 8601 文字列） */
  createdAt: string;
  /** 趣旨が近い意見をまとめた要約の一覧。_id は要約を起点に対話を始めるときに送る（issue #177） */
  groups: { _id: string; summary: string }[];
}

export interface Opinion {
  id: string;
  type: "problem" | "solution";
  text: string;
  authorName: string;
  questionTagline: string;
  questionId: string;
  themeId: string;
  themeName: string;
  createdAt: string | Date;
  likeCount?: number;
  commentCount?: number;
}

export type MessageType = "user" | "system" | "system-message";
