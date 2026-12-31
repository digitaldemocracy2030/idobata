/**
 * トップページコントローラー
 *
 * 目的: トップページ表示に必要なテーマ・質問・意見のデータを一括取得するAPIを提供する。
 */

import type { Request, Response } from "express";
import { shownOpinionCondition } from "../constants/opinionVisibility.js";
import { relevantQuestionLinkCondition } from "../constants/questionLinkRelevance.js";
import {
  activeQuestionCondition,
  isActiveQuestion,
  omitQuestionMaterials,
} from "../constants/questionStatuses.js";
import type { ThemeStatus } from "../constants/themeStatuses.js";
import ChatThread from "../models/ChatThread.js";
import Like from "../models/Like.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import { findOpinionIdsNotShown } from "../services/opinionVisibilityService.js";
import type { ISharpQuestion, ITheme } from "../types/index.js";
import { getUser } from "./userController.js";

/** トップページに出す最新の論点の上限件数 */
const LATEST_QUESTIONS_LIMIT = 100;

/** 投稿者名を出さないときに表示する名前 */
const ANONYMOUS_AUTHOR_NAME = "匿名ユーザー";

/**
 * トップページ用のテーマ・質問・意見データを取得する
 */
export const getTopPageData = async (req: Request, res: Response) => {
  const anonymizeAuthorNames = process.env.ANONYMIZE_AUTHOR_NAMES === "true";
  try {
    const themeStatusFilter = {
      status: { $in: ["active", "closed"] satisfies ThemeStatus[] },
    };

    // トップページ表示用テーマ一覧（新着順・上限100件）
    const themes = await Theme.find(themeStatusFilter)
      .sort({ createdAt: -1 })
      .limit(100);

    // フィード用テーマ ID 一覧（表示上限と分離し、全 active/closed テーマを対象にする）
    // 理由: themes は表示用に100件に絞っているため、101件目以降のテーマの意見が欠落しないようにする
    const visibleThemes = await Theme.find(themeStatusFilter)
      .select("_id")
      .lean();
    const opinionThemeIds = visibleThemes.map((t) => t._id);

    // active/closed テーマに属する論点を新しい順に最大100件取得する
    // 下書きの論点（issue #272）は参加者に見せない
    const questions = await SharpQuestion.find({
      themeId: { $in: opinionThemeIds },
      ...activeQuestionCondition,
    })
      .sort({ createdAt: -1 })
      .limit(LATEST_QUESTIONS_LIMIT);

    // Get latest problems and solutions (active/closed テーマのみ)
    // 非公開にした意見（Issue #512）は、件数を絞る前に除く
    const latestProblems = await Problem.find({
      themeId: { $in: opinionThemeIds },
      ...shownOpinionCondition,
    })
      .sort({ createdAt: -1 })
      .limit(15)
      .populate<{ themeId: ITheme }>("themeId");

    const latestSolutions = await Solution.find({
      themeId: { $in: opinionThemeIds },
      ...shownOpinionCondition,
    })
      .sort({ createdAt: -1 })
      .limit(15)
      .populate<{ themeId: ITheme }>("themeId");

    // Combine and sort opinions by creation date
    const allOpinions = [
      ...latestProblems.map((p) => ({
        _id: p._id,
        type: "problem" as const,
        statement: p.statement,
        themeId: p.themeId,
        createdAt: p.createdAt,
      })),
      ...latestSolutions.map((s) => ({
        _id: s._id,
        type: "solution" as const,
        statement: s.statement,
        themeId: s.themeId,
        createdAt: s.createdAt,
      })),
    ]
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
      .slice(0, 15);

    // Get sharp question details for opinions
    const opinionsWithQuestions = await Promise.all(
      allOpinions.map(async (opinion) => {
        // Find which sharp question this opinion is linked to
        // 下書き・取り下げた論点（issue #272）への紐付けは使わない。
        // 1件だけ取ると、その論点が下書き・取り下げのときに、公開中の論点への紐付けを見落とすため、
        // 関連する紐付けをすべて取り、受け付け中の論点の最初の1件を選ぶ
        const questionLinks = await QuestionLink.find({
          linkedItemId: opinion._id,
          linkedItemType: opinion.type,
          ...relevantQuestionLinkCondition,
        }).populate<{ questionId: ISharpQuestion }>("questionId");
        const linkedQuestion =
          questionLinks
            .map((link) => link.questionId)
            .find((question) => question && isActiveQuestion(question)) ?? null;

        // Get author info from chat thread
        const chatThread = await ChatThread.findOne({
          $or: [
            { extractedProblemIds: opinion._id },
            { extractedSolutionIds: opinion._id },
          ],
        });

        let authorName = ANONYMOUS_AUTHOR_NAME;
        // 企業研修用のインスタンスでは、少人数の参加者が表示名から特定されないよう名前を出さない
        if (!anonymizeAuthorNames && chatThread?.userId) {
          // 書き手の名前を読めなくても、意見の一覧は返す
          const user = await getUser(chatThread.userId).catch(() => null);
          if (user?.displayName) {
            authorName = user.displayName;
          }
        }

        // Get like and comment counts
        const likeCount = await Like.countDocuments({
          targetId: opinion._id,
          targetType: opinion.type,
        });

        return {
          id: opinion._id,
          type: opinion.type,
          text: opinion.statement,
          authorName,
          questionTitle:
            linkedQuestion?.questionText || opinion.themeId?.title || "質問",
          questionTagline: linkedQuestion?.tagLine || "",
          questionId: linkedQuestion?._id || "",
          themeId: opinion.themeId?._id || "",
          themeName: opinion.themeId?.title || "",
          createdAt: opinion.createdAt,
          likeCount,
          commentCount: 0, // You can implement comment counting if needed
        };
      })
    );

    const enhancedThemes = await Promise.all(
      themes.map(async (theme) => {
        const keyQuestionCount = await SharpQuestion.countDocuments({
          themeId: theme._id,
          ...activeQuestionCondition,
        });

        const commentCount = await ChatThread.countDocuments({
          themeId: theme._id,
        });

        return {
          _id: theme._id,
          title: theme.title,
          description: theme.description || "",
          status: theme.status,
          keyQuestionCount,
          commentCount,
        };
      })
    );

    const opinionIdsNotShown = await findOpinionIdsNotShown(opinionThemeIds);
    const enhancedQuestions = await Promise.all(
      questions.map(async (question) => {
        const questionId = question._id;

        const issueCount = await QuestionLink.countDocuments({
          questionId,
          linkedItemType: "problem",
          linkedItemId: { $nin: opinionIdsNotShown },
          ...relevantQuestionLinkCondition,
        });

        const solutionCount = await QuestionLink.countDocuments({
          questionId,
          linkedItemType: "solution",
          linkedItemId: { $nin: opinionIdsNotShown },
          ...relevantQuestionLinkCondition,
        });

        const likeCount = await Like.countDocuments({
          targetId: questionId,
          targetType: "question",
        });

        // Get unique participant count from chat threads
        const uniqueParticipantCount = await ChatThread.distinct("userId", {
          themeId: question.themeId,
        }).then((userIds) => userIds.filter((userId) => userId).length);

        const questionObject = omitQuestionMaterials(question.toObject());

        return {
          ...questionObject,
          issueCount,
          solutionCount,
          likeCount,
          uniqueParticipantCount,
        };
      })
    );

    return res.status(200).json({
      latestThemes: enhancedThemes,
      latestQuestions: enhancedQuestions,
      latestOpinions: opinionsWithQuestions,
    });
  } catch (error) {
    console.error("Error fetching top page data:", error);
    return res.status(500).json({
      message: "Error fetching top page data",
      error: (error as Error).message,
    });
  }
};
