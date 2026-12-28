/**
 * 重要論点の散布図を管理画面に返すサービス（issue #301）
 *
 * 目的: クラスタリング方式で重要論点を作ったときの記録（QuestionClusterMap）を、管理画面で
 *       広聴AIのような散布図を描ける形にして返す。
 * 仕様:
 *   - テーマの論点が1件でも残っている記録のうち、最新のものを返す。下書きのセットを破棄した後は、
 *     公開中のセットを作ったときの記録に戻る
 *   - クラスタごとに、作った論点の文・見出し・状態を添える。見出しは管理画面でまとまりの表題に使う。論点にしなかったクラスタ（none）と、
 *     作ったが破棄された論点のクラスタ（deleted）を区別する。状態を持たない既存の論点は公開中として扱う
 *   - 意見の点には、座標・クラスタ・課題文の最初の1文・公開の状態を返す。課題の ID は返さない。
 *     非公開にした課題（Issue #512）も、管理者だけが見る図なので文を返し、画面で区別できるようにする
 *   - クラスタごとに、立場の判定の結果（論点の形・争点・立場ごとの意見の件数）を添える（issue #277）。
 *     意見ごとの立場と ID は返さない。論点の候補にならなかったクラスタと、立場の判定を加える前の記録では null
 */
import {
  type OpinionVisibility,
  resolveOpinionVisibility,
} from "../constants/opinionVisibility.js";
import type { QuestionStatus } from "../constants/questionStatuses.js";
import Problem from "../models/Problem.js";
import QuestionClusterMap from "../models/QuestionClusterMap.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import type { IQuestionClusterMap } from "../types/index.js";
import type { QuestionForm, StanceLabel } from "./clusterStance.js";
import { firstSentence } from "./questionClustering.js";

/** クラスタから作った論点の、いまの状態 */
type ClusterQuestionView =
  /** 下限に届かず、論点にしなかった */
  | { kind: "none" }
  /** 論点を作ったが、その後に破棄された */
  | { kind: "deleted" }
  | {
      kind: "exists";
      id: string;
      questionText: string;
      /** 論点の見出し。管理画面でまとまりの表題として使う。見出しを持たない・空の論点では null */
      tagLine: string | null;
      status: QuestionStatus;
    };

/** クラスタの立場の判定の結果の要約（issue #277） */
interface ClusterStanceView {
  form: QuestionForm;
  /** 争点になる具体的な案。無ければ null */
  proposal: string | null;
  /** 立場ごとの意見（課題と、割り当てた解決策）の件数 */
  supportCount: number;
  concernCount: number;
  neutralCount: number;
}

/** 管理画面に返す散布図 */
interface ClusterMapView {
  createdAt: Date;
  embeddingModel: string;
  threshold: IQuestionClusterMap["threshold"];
  clusters: {
    label: number;
    problemCount: number;
    writerCount: number;
    question: ClusterQuestionView;
    /** 立場の判定の結果。論点の候補にならなかったクラスタ・判定を加える前の記録では null */
    stance: ClusterStanceView | null;
  }[];
  /**
   * text は課題文の最初の1文、visibility は課題の公開の状態（Issue #512）。どちらも、削除された課題では null
   */
  points: {
    x: number;
    y: number;
    label: number;
    text: string | null;
    visibility: OpinionVisibility | null;
  }[];
}

type ClusterMapResult =
  | { kind: "themeNotFound" }
  /** 論点が残っている記録が無ければ map は null */
  | { kind: "found"; map: ClusterMapView | null };

/**
 * テーマの最新の散布図を返す
 *
 * @param themeId - テーマの ID（呼び出し側で ObjectId 形式であることを検証済みであること）
 */
export const getLatestClusterMap = async (
  themeId: string
): Promise<ClusterMapResult> => {
  const theme = await Theme.findById(themeId).select("_id").lean();
  if (!theme) {
    return { kind: "themeNotFound" };
  }

  const questions = await SharpQuestion.find({ themeId })
    .select("_id questionText tagLine status")
    .lean();
  const map = await QuestionClusterMap.findOne({
    themeId,
    "clusters.questionId": { $in: questions.map((question) => question._id) },
  })
    .sort({ createdAt: -1 })
    .lean();
  if (!map) {
    return { kind: "found", map: null };
  }

  const questionById = new Map(
    questions.map((question) => [String(question._id), question])
  );
  const toQuestionView = (
    questionId: IQuestionClusterMap["clusters"][number]["questionId"]
  ): ClusterQuestionView => {
    if (questionId === null) {
      return { kind: "none" };
    }
    const question = questionById.get(String(questionId));
    if (!question) {
      return { kind: "deleted" };
    }
    return {
      kind: "exists",
      id: String(question._id),
      questionText: question.questionText,
      // 空の見出しは表題として使えないため、持たないものと同じに扱う
      tagLine: question.tagLine || null,
      // 状態を持たない既存の論点は公開中として扱う（constants/questionStatuses.ts）
      status: question.status ?? "published",
    };
  };

  const problemById = await readProblems(
    map.points.map((point) => point.problemId)
  );

  return {
    kind: "found",
    map: {
      createdAt: map.createdAt,
      embeddingModel: map.embeddingModel,
      threshold: map.threshold,
      clusters: map.clusters.map((cluster) => ({
        label: cluster.label,
        problemCount: cluster.problemCount,
        writerCount: cluster.writerCount,
        question: toQuestionView(cluster.questionId),
        stance: cluster.stance ? toStanceView(cluster.stance) : null,
      })),
      points: map.points.map((point) => {
        const problem = problemById.get(String(point.problemId));
        return {
          x: point.x,
          y: point.y,
          label: point.label,
          text: problem?.text ?? null,
          visibility: problem?.visibility ?? null,
        };
      }),
    },
  };
};

/** 立場の判定の記録を、意見の ID を含まない要約にする */
const toStanceView = (
  stance: NonNullable<IQuestionClusterMap["clusters"][number]["stance"]>
): ClusterStanceView => {
  const countOf = (label: StanceLabel) =>
    stance.items.filter((item) => item.stance === label).length;
  return {
    form: stance.form,
    proposal: stance.proposal,
    supportCount: countOf("support"),
    concernCount: countOf("concern"),
    neutralCount: countOf("neutral"),
  };
};

/** 課題 ID → 課題文の最初の1文と公開の状態（削除された課題はエントリを持たない） */
const readProblems = async (
  problemIds: IQuestionClusterMap["points"][number]["problemId"][]
): Promise<Map<string, { text: string; visibility: OpinionVisibility }>> => {
  const problems = await Problem.find({ _id: { $in: problemIds } })
    .select("statement visibility")
    .lean();
  return new Map(
    problems.map((problem) => [
      String(problem._id),
      {
        text: firstSentence(problem.statement),
        visibility: resolveOpinionVisibility(problem.visibility),
      },
    ])
  );
};
