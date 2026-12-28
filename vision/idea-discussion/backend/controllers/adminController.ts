/**
 * 管理コントローラー
 *
 * 目的: 重要論点生成のトリガーおよびテーマ別の課題・解決策取得APIを提供する。
 *       テーマ別の重要論点の生成は、生成した論点で古い下書きを置き換える作り直しとして行う（issue #293）。
 */

import type { Request, Response } from "express";
import mongoose from "mongoose";
import { shownOpinionCondition } from "../constants/opinionVisibility.js";
import Problem from "../models/Problem.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import { toAdminVisibility } from "../services/opinionHidingService.js";
import { QuestionGenerationError } from "../services/questionGenerationErrors.js";
import { regenerateQuestions } from "../services/questionSetService.js";
import type { IProblem, ISolution } from "../types/index.js";
import { generateSharpQuestions } from "../workers/questionGenerator.js";

/** 管理者が対処できる理由で重要論点を作れなかったときの HTTP ステータス（issue #296） */
const HTTP_STATUS_UNPROCESSABLE_ENTITY = 422;

// Controller to trigger the sharp question generation process
const triggerQuestionGeneration = async (req: Request, res: Response) => {
  console.log(
    "[AdminController] Received request to generate sharp questions."
  );
  try {
    // Call the generation function (non-blocking, but we'll wait for it here for simplicity in manual trigger)
    // In a production scenario, this might add a job to a queue instead of direct execution.
    await (generateSharpQuestions as unknown as () => Promise<void>)();

    res.status(202).json({
      message: "Sharp question generation process started successfully.",
    });
  } catch (error) {
    console.error(
      "[AdminController] Error triggering question generation:",
      error
    );
    res
      .status(500)
      .json({ message: "Failed to start sharp question generation process." });
  }
};

/**
 * 課題・解決策の一覧を返す条件。非公開にした意見（Issue #512）は管理者にだけ返す
 */
const opinionListCondition = (req: Request) => ({
  themeId: req.params.themeId,
  ...(req.user?.role === "admin" ? {} : shownOpinionCondition),
});

/** 課題・解決策を一覧に返す形にする。管理者には、公開の状態（Issue #512）を添える */
const toListedOpinion = (req: Request, opinion: IProblem | ISolution) =>
  req.user?.role === "admin"
    ? { ...opinion.toJSON(), ...toAdminVisibility(opinion) }
    : opinion;

const getProblemsByTheme = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  console.log(`[AdminController] Fetching problems for theme ${themeId}`);
  try {
    const problems = await Problem.find(opinionListCondition(req)).sort({
      createdAt: -1,
    });
    res.status(200).json(problems.map((item) => toListedOpinion(req, item)));
  } catch (error) {
    console.error(
      "[AdminController] Error fetching problems for theme %s:",
      themeId,
      error
    );
    res.status(500).json({
      message: "Failed to fetch problems for theme",
      error: (error as Error).message,
    });
  }
};

const getSolutionsByTheme = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  console.log(`[AdminController] Fetching solutions for theme ${themeId}`);
  try {
    const solutions = await Solution.find(opinionListCondition(req)).sort({
      createdAt: -1,
    });
    res.status(200).json(solutions.map((item) => toListedOpinion(req, item)));
  } catch (error) {
    console.error(
      "[AdminController] Error fetching solutions for theme %s:",
      themeId,
      error
    );
    res.status(500).json({
      message: "Failed to fetch solutions for theme",
      error: (error as Error).message,
    });
  }
};

/**
 * POST /api/themes/:themeId/generate-questions - テーマの重要論点を作り直す（管理者用、issue #293）
 *
 * 目的: 論点を生成し、テーマの古い下書きを置き換える。公開中・取り下げた論点には触れない。
 * 応答: 200 作り直した（savedCount: 保存した論点の数、replacedDraftCount: 置き換えた古い下書きの数）/
 *       400 テーマ ID の形式が不正 / 404 テーマが無い / 409 同じテーマの生成が進行中 /
 *       422 管理者が対処できる理由で論点を作れなかった（message に理由。issue #296）/
 *       500 生成または古い下書きの削除に失敗した（生成に失敗したときは、古い下書きは残る）
 * 注意: 生成が終わってから応答する。
 */
const triggerQuestionGenerationByTheme = async (
  req: Request,
  res: Response
) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  console.log(
    `[AdminController] Received request to generate sharp questions for theme ${themeId}`
  );
  try {
    const result = await regenerateQuestions(themeId);
    switch (result.kind) {
      case "done":
        return res.status(200).json({
          message: "Sharp questions regenerated successfully.",
          savedCount: result.savedCount,
          replacedDraftCount: result.replacedDraftCount,
        });
      case "inProgress":
        return res.status(409).json({
          message:
            "このテーマの重要論点の作り直し・公開・破棄のいずれかが進行中です。終わってからやり直してください。",
        });
      case "themeNotFound":
        return res.status(404).json({ message: "Theme not found" });
      default: {
        const exhaustive: never = result;
        return exhaustive;
      }
    }
  } catch (error) {
    console.error(
      "[AdminController] Error during question generation for theme %s:",
      themeId,
      error
    );
    // 管理者が対処できる理由（課題が少ない・クラスタリングのサービスに接続できない等）は、画面に出せる理由を返す
    if (error instanceof QuestionGenerationError) {
      return res
        .status(HTTP_STATUS_UNPROCESSABLE_ENTITY)
        .json({ message: error.message });
    }
    return res.status(500).json({
      message: "Failed to generate sharp questions for theme",
      error: (error as Error).message,
    });
  }
};

export {
  triggerQuestionGeneration,
  getProblemsByTheme,
  getSolutionsByTheme,
  triggerQuestionGenerationByTheme,
};
