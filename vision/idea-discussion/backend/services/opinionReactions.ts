/**
 * 意見に付いた反応の集計（Issue #275）
 *
 * 目的: 「私もそう思う」「自分の場合は少し違う」が、どの意見に何件付いたかを管理者が確かめられるようにする。
 * 内容: 参加者の発言の起点（ChatThread の messages.origin）を、意見（課題・解決策・「その他の意見」のグループ）ごとに数える。
 *       - 同じ参加者（userId）が同じ意見に何度反応しても 1 と数える。違う反応をした場合は、最後の反応だけを数える
 *       - 「この意見を直す・足す」（amend）は、自分の意見への操作なので数えない
 *       - 重要論点への反応は含めない（重要論点への関心は「気になる」で数えている）
 * 注意: userId は端末・ブラウザごとの区別なので、件数は正確な人数ではない。
 *       参加者とスレッドの ID は、返す値に含めない。
 */
import mongoose from "mongoose";
import {
  type OpinionVisibility,
  resolveOpinionVisibility,
} from "../constants/opinionVisibility.js";
import ChatThread from "../models/ChatThread.js";
import OtherOpinions from "../models/OtherOpinions.js";
import Problem from "../models/Problem.js";
import Solution from "../models/Solution.js";
import type { OpinionOriginType, OpinionReaction } from "../types/index.js";

/** 集計する意見の種類 */
type CountedOpinionType = Exclude<OpinionOriginType, "question">;
const COUNTED_OPINION_TYPES: readonly CountedOpinionType[] = [
  "problem",
  "solution",
  "otherOpinion",
];

/** 集計する反応の種類 */
const COUNTED_REACTIONS: readonly OpinionReaction[] = ["agree", "differ"];

/** 反応が付いた意見と、その件数 */
interface OpinionReactionSummary {
  type: CountedOpinionType;
  id: string;
  statement: string;
  createdAt: Date;
  /** 課題・解決策の公開の状態（Issue #512）。管理画面で区別できるようにする。「その他の意見」は持たない */
  visibility?: OpinionVisibility;
  /** 「私もそう思う」の件数 */
  agreeCount: number;
  /** 「自分の場合は少し違う」の件数 */
  differCount: number;
}

/** 意見ごとの件数の集計の 1 行 */
interface ReactionCountRow {
  _id: { type: CountedOpinionType; id: mongoose.Types.ObjectId };
  agreeCount: number;
  differCount: number;
}

/** 意見ごとの件数を、1 回の集計で数える */
const countReactions = (themeId: string): Promise<ReactionCountRow[]> => {
  const isCountedOrigin = {
    "messages.origin.type": { $in: COUNTED_OPINION_TYPES },
    "messages.origin.reaction": { $in: COUNTED_REACTIONS },
  };
  return ChatThread.aggregate<ReactionCountRow>([
    // aggregate は themeId を ObjectId に直さないため、ここで直す
    {
      $match: {
        themeId: new mongoose.Types.ObjectId(themeId),
        ...isCountedOrigin,
      },
    },
    {
      $project: {
        userId: 1,
        "messages.origin": 1,
        "messages.timestamp": 1,
      },
    },
    { $unwind: { path: "$messages", includeArrayIndex: "messageIndex" } },
    { $match: isCountedOrigin },
    // 同じ参加者のテーマ全体と論点ごとのスレッドをまたいで、最後の反応を選ぶ
    { $sort: { "messages.timestamp": 1, messageIndex: 1 } },
    {
      $group: {
        _id: {
          type: "$messages.origin.type",
          id: "$messages.origin.id",
          userId: "$userId",
        },
        reaction: { $last: "$messages.origin.reaction" },
      },
    },
    {
      $group: {
        _id: { type: "$_id.type", id: "$_id.id" },
        agreeCount: {
          $sum: { $cond: [{ $eq: ["$reaction", "agree"] }, 1, 0] },
        },
        differCount: {
          $sum: { $cond: [{ $eq: ["$reaction", "differ"] }, 1, 0] },
        },
      },
    },
  ]);
};

/**
 * テーマの意見のうち、反応が付いたものを件数と一緒に返す
 *
 * @param themeId - テーマ ID（ObjectId として正しい形であること）
 * @returns 反応が付いた意見。新しい意見が先。反応が無い意見と、削除された意見は含めない
 * 注意: 「その他の意見」は作り直すと別のグループになるため、作り直す前の版のグループも返す
 *       （最新の版だけにすると、作り直すたびに、それまでの反応が見えなくなるため）。
 */
export const summarizeOpinionReactions = async (
  themeId: string
): Promise<OpinionReactionSummary[]> => {
  const rows = await countReactions(themeId);
  const idsOf = (type: CountedOpinionType) =>
    rows.filter((row) => row._id.type === type).map((row) => row._id.id);

  // 意見の文は種類ごとにまとめて取る（意見ごとに問い合わせない）
  const [problems, solutions, otherOpinions] = await Promise.all([
    Problem.find({ themeId, _id: { $in: idsOf("problem") } })
      .select("statement createdAt visibility")
      .lean(),
    Solution.find({ themeId, _id: { $in: idsOf("solution") } })
      .select("statement createdAt visibility")
      .lean(),
    OtherOpinions.find({
      themeId,
      "groups._id": { $in: idsOf("otherOpinion") },
    })
      .select("groups._id groups.summary createdAt")
      .lean(),
  ]);

  const opinionByKey = new Map<
    string,
    { statement: string; createdAt: Date; visibility?: OpinionVisibility }
  >();
  for (const problem of problems) {
    opinionByKey.set(`problem:${problem._id}`, problem);
  }
  for (const solution of solutions) {
    opinionByKey.set(`solution:${solution._id}`, solution);
  }
  for (const version of otherOpinions) {
    for (const group of version.groups) {
      opinionByKey.set(`otherOpinion:${group._id}`, {
        statement: group.summary,
        createdAt: version.createdAt,
      });
    }
  }

  return rows
    .flatMap(({ _id: { type, id }, agreeCount, differCount }) => {
      const opinion = opinionByKey.get(`${type}:${id}`);
      if (!opinion) return [];
      const { statement, createdAt } = opinion;
      return [
        {
          type,
          id: String(id),
          statement,
          createdAt,
          agreeCount,
          differCount,
          ...(type === "otherOpinion"
            ? {}
            : { visibility: resolveOpinionVisibility(opinion.visibility) }),
        },
      ];
    })
    .sort(
      (a, b) =>
        b.createdAt.getTime() - a.createdAt.getTime() ||
        a.id.localeCompare(b.id)
    );
};
