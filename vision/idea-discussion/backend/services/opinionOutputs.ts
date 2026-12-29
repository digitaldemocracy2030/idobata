/**
 * 参加者に見せない意見を材料にした生成物の扱い（Issue #512）
 *
 * 目的: 意見を非公開にしても、その意見から作った論点まとめ・市民意見レポート・イラストまとめには、
 *       元の文やその言い換えが残る。作り直すまで、参加者に見せないようにする。
 * 仕様:
 *   - 最新の版の材料に、参加者に見せない意見が1件でもあれば、その生成物を見せない。前の版にも戻さない
 *   - 見せるかどうかは、読むたびに意見のいまの状態で決める。意見を元に戻せば、生成物もまた見える。
 *     生成の途中で意見が非公開になっても、材料の記録に残っているため、できあがった生成物は見えない
 *   - ただし、非公開の間に文が変わった意見を元に戻したときは、戻す前に作った生成物を、作り直すまで見せない。
 *     直す前の文（個人情報などを含みうる）から作られているため。意見の outputsStaleBefore と、生成物の作成日時を比べる
 *   - 材料の記録が無い生成物（記録を加える前の市民意見レポートなど）は、論点に紐付いた意見をすべて材料とみなす。
 *     関連度で絞らない。関連度の基準が無かった頃の生成物が、基準に満たない意見を材料にしていることがあるため
 */
import type { Types } from "mongoose";
import { activeQuestionCondition } from "../constants/questionStatuses.js";
import QuestionLink from "../models/QuestionLink.js";
import ReportExample from "../models/ReportExample.js";
import SharpQuestion from "../models/SharpQuestion.js";
import { getDebateAnalysis } from "./debateAnalysisGenerator.js";
import { includesOpinionBlockingOutput } from "./opinionVisibilityService.js";
import { getVisualReport } from "./questionVisualReportGenerator.js";

/** 材料の意見を持つ生成物 */
interface OutputWithSources {
  questionId: Types.ObjectId;
  createdAt: Date;
  sourceProblemIds?: Types.ObjectId[];
  sourceSolutionIds?: Types.ObjectId[];
}

/** 作り直しが要る生成物を持つ論点 */
interface StaleQuestionOutputs {
  questionId: string;
  questionText: string;
  debate: boolean;
  report: boolean;
  visual: boolean;
}

/** 論点の最新の市民意見レポートを返す。無ければ null */
export const getReportExample = (questionId: string) =>
  ReportExample.findOne({ questionId }).sort({ version: -1 }).lean();

/** 生成物の材料になった意見（課題と解決策）の ID を返す */
const findSourceIds = async (
  output: OutputWithSources
): Promise<Types.ObjectId[]> => {
  const recorded = [
    ...(output.sourceProblemIds ?? []),
    ...(output.sourceSolutionIds ?? []),
  ];
  if (recorded.length > 0) {
    return recorded;
  }
  const links = await QuestionLink.find({ questionId: output.questionId })
    .select("linkedItemId")
    .lean();
  return links.map((link) => link.linkedItemId);
};

/**
 * 生成物を参加者に見せてよければそのまま、見せられなければ null にして返す
 *
 * @param output - 最新の版の生成物。まだ作っていなければ null
 * @returns withheld は、生成物はあるが見せられないとき true（まだ作っていないときは false）
 */
export const withholdOutput = async <T extends OutputWithSources>(
  output: T | null
): Promise<{ output: T | null; withheld: boolean }> => {
  if (output === null) {
    return { output: null, withheld: false };
  }
  const withheld = await includesOpinionBlockingOutput(
    await findSourceIds(output),
    output.createdAt
  );
  return { output: withheld ? null : output, withheld };
};

/**
 * 指定した意見を材料にした最新の生成物を、論点ごとに調べる
 *
 * 目的: 意見を非公開にした・元に戻した管理者に、どれを作り直せばよいかを伝える。
 * 注意: 取り下げた論点の生成物は作り直せないため、公開中の論点だけを調べる。
 * @param madeBefore - 指定すると、この日時までに作った生成物だけを数える
 * @returns 作り直しが要る生成物を1つでも持つ論点の一覧
 */
export const findOutputsMadeFromOpinion = async (
  themeId: string,
  opinionId: string,
  madeBefore?: Date
): Promise<StaleQuestionOutputs[]> => {
  const isMadeFromOpinion = async (output: OutputWithSources | null) =>
    output !== null &&
    (madeBefore === undefined || output.createdAt <= madeBefore) &&
    (await findSourceIds(output)).some((id) => String(id) === opinionId);

  const questions = await SharpQuestion.find({
    themeId,
    ...activeQuestionCondition,
  })
    .select("questionText")
    .lean();
  const outputs = await Promise.all(
    questions.map(async (question) => {
      const questionId = String(question._id);
      const [debate, report, visual] = await Promise.all([
        getDebateAnalysis(questionId).then(isMadeFromOpinion),
        getReportExample(questionId).then(isMadeFromOpinion),
        getVisualReport(questionId).then(isMadeFromOpinion),
      ]);
      return {
        questionId,
        questionText: question.questionText,
        debate,
        report,
        visual,
      };
    })
  );
  return outputs.filter(
    ({ debate, report, visual }) => debate || report || visual
  );
};
