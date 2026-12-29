/**
 * 対話の起点にした意見の扱い（issue #177, #186）
 *
 * 目的: 参加者が他の人の意見（課題・解決策・重要論点・「その他の意見」）に反応して対話を始めるとき、
 *       または自分の課題・解決策を「この意見を直す・足す」で起点にするときの、
 *       起点の検証・取得・AI へ渡す文脈の組み立てを1か所にまとめる。
 * 内容: - parseOpinionOrigin: リクエストの origin を検証し、ドメインの型にする
 *       - findOriginStatement: 起点の文を、送信先のテーマで参加者に見えている場合だけ取得する
 *       - isOwnOpinion: 起点の課題・解決策が、参加者自身の対話から抽出したものかどうか
 *       - findActiveOrigin: スレッドの発言から、直近の起点を取り出す
 *       - buildOriginContext: 起点の文と反応別の指示から、AI へ渡す文脈を作る
 */

import mongoose from "mongoose";
import { OPINION_ORIGIN_INSTRUCTIONS } from "../constants/defaultPrompts.js";
import { isOpinionShownToParticipants } from "../constants/opinionVisibility.js";
import { isActiveQuestion } from "../constants/questionStatuses.js";
import ChatThread from "../models/ChatThread.js";
import OtherOpinions from "../models/OtherOpinions.js";
import Problem from "../models/Problem.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import {
  type IChatMessage,
  type IChatMessageOrigin,
  OPINION_ORIGIN_TYPES,
  OPINION_REACTIONS,
  type OpinionOriginType,
  type OpinionReaction,
} from "../types/index.js";
import { includesOpinionBlockingOutput } from "./opinionVisibilityService.js";
import { findGroupSourceIds } from "./otherOpinionSources.js";

/** 検証済みの起点（リクエストから読み取ったもの） */
interface ParsedOpinionOrigin {
  type: OpinionOriginType;
  id: string;
  reaction: OpinionReaction;
}

/** 値が readonly の候補配列のいずれかであるかを確かめる型ガード */
const isOneOf = <T extends string>(
  candidates: readonly T[],
  value: unknown
): value is T =>
  typeof value === "string" &&
  (candidates as readonly string[]).includes(value);

/**
 * リクエストの origin を検証する
 *
 * @param raw リクエストボディの origin（外部入力）
 * @returns 正しい形なら検証済みの起点、不正なら null
 * 注意: id は ObjectId として解釈できる文字列だけを受け付ける。DB の検索条件に使うため、
 *       文字列以外（クエリ演算子のオブジェクトなど）は拒否する。
 */
export const parseOpinionOrigin = (
  raw: unknown
): ParsedOpinionOrigin | null => {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const { type, id, reaction } = raw as Record<string, unknown>;
  if (
    !isOneOf(OPINION_ORIGIN_TYPES, type) ||
    !isOneOf(OPINION_REACTIONS, reaction) ||
    typeof id !== "string" ||
    !mongoose.Types.ObjectId.isValid(id)
  ) {
    return null;
  }
  return { type, id, reaction };
};

/** findOriginStatement の条件 */
interface FindOriginStatementOptions {
  /**
   * すでに受け付けてスレッドに記録した起点か。
   * false（新しい反応）なら、「その他の意見」は参加者に表示している最新の版のグループだけを受け付ける。
   * true なら、起点にした後で新しい版が作られてグループが無くなっても、過去の版から要約を取り出す
   * （後続の発言で AI が起点を見失わないようにするため）
   */
  acceptedOrigin: boolean;
}

/**
 * 起点の文を取得する
 *
 * @param origin 起点の種類と ID
 * @param themeId 送信先のテーマ ID
 * @param options すでに受け付けた起点か
 * @returns 起点の文。起点が存在しない、別のテーマのもの、または参加者に見えていないなら null
 * 注意: 別のテーマの意見を起点にさせると、そのテーマの意見が AI の応答から漏れるため、テーマの一致を必ず確かめる。
 */
export const findOriginStatement = async (
  origin: { type: OpinionOriginType; id: string | mongoose.Types.ObjectId },
  themeId: string,
  { acceptedOrigin }: FindOriginStatementOptions
): Promise<string | null> => {
  switch (origin.type) {
    case "problem":
    case "solution": {
      const opinion =
        origin.type === "problem"
          ? await Problem.findById(origin.id).lean()
          : await Solution.findById(origin.id).lean();
      // 非公開にした意見（Issue #512）は、すでに始めた対話の続きでも、起点の文を AI に渡さない
      if (
        !opinion ||
        String(opinion.themeId) !== themeId ||
        !isOpinionShownToParticipants(opinion)
      ) {
        return null;
      }
      return opinion.statement;
    }
    case "question": {
      const question = await SharpQuestion.findById(origin.id).lean();
      // 下書きの論点（issue #272）は参加者に見せていないため、存在しない論点と同じく扱う
      if (
        !question ||
        String(question.themeId) !== themeId ||
        !isActiveQuestion(question)
      ) {
        return null;
      }
      return question.questionText;
    }
    case "otherOpinion": {
      const version = acceptedOrigin
        ? await OtherOpinions.findOne({ themeId, "groups._id": origin.id })
            .sort({ version: -1 })
            .lean()
        : await OtherOpinions.findOne({ themeId }).sort({ version: -1 }).lean();
      const group = version?.groups.find(
        (candidate) => String(candidate._id) === String(origin.id)
      );
      // 要約に、非公開にした意見（Issue #512）の文やその言い換えが入っていることがある
      if (
        !version ||
        !group ||
        (await includesOpinionBlockingOutput(
          findGroupSourceIds(version, group),
          version.createdAt
        ))
      ) {
        return null;
      }
      return group.summary;
    }
    default: {
      const exhaustive: never = origin.type;
      throw new Error(`Unknown origin type: ${String(exhaustive)}`);
    }
  }
};

/**
 * 起点の課題・解決策が、参加者自身の対話から抽出したものかどうか（issue #186）
 *
 * @param origin 起点の種類と ID（課題・解決策）
 * @param userId 送信した参加者の ID
 * @param themeId 送信先のテーマ ID
 * @returns 起点の抽出元のスレッドが、同じテーマにある参加者自身のスレッドなら true
 * 注意: 「この意見を直す・足す」の対話からの抽出は起点の項目を書き換えうるため、
 *       他の参加者の意見を起点にさせないよう、送信のたびにサーバーで確かめる。
 *       抽出元のスレッドは別のスレッド（テーマ全体のスレッドと論点のスレッドなど）でもよい。
 */
export const isOwnOpinion = async (
  origin: { type: "problem" | "solution"; id: string },
  userId: string,
  themeId: string
): Promise<boolean> => {
  const opinion =
    origin.type === "problem"
      ? await Problem.findById(origin.id).lean()
      : await Solution.findById(origin.id).lean();
  if (!opinion || opinion.sourceOriginId == null) {
    return false;
  }
  const ownThread = await ChatThread.exists({
    _id: opinion.sourceOriginId,
    userId,
    themeId,
  });
  return ownThread !== null;
};

/**
 * スレッドの発言から、直近の起点を取り出す
 *
 * @param messages スレッドの発言（古い順）
 * @returns 最後に起点を付けて送られた参加者の発言の起点。無ければ undefined
 * 注意: 起点を付けた発言の後に続く発言も、同じ起点の対話の続きとして扱う。
 *       参加者が途中で別の話題に移っても区別しない（区別する手がかりがないため）。
 */
export const findActiveOrigin = (
  messages: IChatMessage[]
): IChatMessageOrigin | undefined =>
  [...messages]
    .reverse()
    .find((message) => message.role === "user" && message.origin)?.origin;

/**
 * 起点の種類ごとの、AI へ渡す「起点の意見」の説明（他の人の意見に反応した場合）
 * 反応別の指示（OPINION_ORIGIN_INSTRUCTIONS）は「起点の意見」と呼んで指示するため、見出しはそろえ、説明だけを変える
 */
const ORIGIN_SOURCE_DESCRIPTIONS: Record<OpinionOriginType, string> = {
  problem: "他の参加者の意見",
  solution: "他の参加者の意見",
  question: "複数の参加者の意見から作られた重要論点",
  otherOpinion: "重要論点に含まれなかった、複数の参加者の意見の要約",
};

/** 「この意見を直す・足す」で起点にした、参加者自身の意見の説明（issue #186） */
const OWN_OPINION_DESCRIPTION = "参加者自身の意見を AI が要約したもの";

/**
 * 起点の文と反応別の指示から、AI へ渡す文脈を作る
 *
 * @param statement 起点の文
 * @param origin 起点の種類と、参加者の反応の種類
 * @returns AI に system メッセージとして渡す文
 */
export const buildOriginContext = (
  statement: string,
  origin: { type: OpinionOriginType; reaction: OpinionReaction }
): string => {
  const description =
    origin.reaction === "amend"
      ? OWN_OPINION_DESCRIPTION
      : ORIGIN_SOURCE_DESCRIPTIONS[origin.type];
  return `「起点の意見」（${description}）:\n${statement}\n\n${OPINION_ORIGIN_INSTRUCTIONS[origin.reaction]}\n`;
};
