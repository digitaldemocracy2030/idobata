/**
 * クラスタから重要論点を作るための処理（issue #277）
 *
 * 目的: 重要論点をクラスタリングから作る方式（テーマの生成方法 clustering。issue #296）で使う、
 *       DB や外部サービスに依存しない処理をまとめる。
 *       - firstSentence: 課題文の最初の1文を切り出す
 *       - selectClusterCandidates: 下限（意見の件数）を満たすクラスタを論点の候補にし、代表的な意見を選ぶ
 *       - parseClusterQuestions: LLM の応答を検証し、候補ごとの論点を取り出す
 *       - buildClusterMap: 散布図のために、意見ごとの座標とクラスタ、クラスタごとの件数・書き手の人数・
 *         作った論点を1つの記録にまとめる（issue #301）
 * 注意: 書き手は resolveAuthorIds（services/opinionAuthors.ts）で求めたものを受け取る。
 *       書き手が分からない課題（インポート由来など）は、書き手の人数に数えない。
 */
import type { LLMJsonSchema } from "./llmService.js";

/** クラスタリングに使う乱数の種。同じ課題なら同じ分け方になるよう固定する */
export const CLUSTERING_SEED = 0;

/** 論点にする意見の件数の下限（仮の値。issue #277） */
export const DEFAULT_MIN_OPINIONS = 3;

/** LLM に渡す、1つの候補あたりの代表的な意見の件数の上限 */
const MAX_REPRESENTATIVES = 8;

const SENTENCE_END = "。";

/** python-service が返す1つのクラスタ（memberIds・assignedIds は重心に近い順） */
export interface ProblemCluster {
  label: number;
  /** クラスタに属する課題の ID */
  memberIds: string[];
  /** クラスタ分けには加えず、このクラスタに割り当てた解決策の ID（issue #277） */
  assignedIds: string[];
}

/** 課題の分け方だけを見る処理（候補の選択・散布図の記録）が使う、クラスタの項目 */
type ClusterMembers = Pick<ProblemCluster, "label" | "memberIds">;

/** python-service が返す、意見ごとの2次元の座標（クラスタ分けに使った UMAP の座標。issue #301） */
export interface ProblemCoordinate {
  id: string;
  x: number;
  y: number;
}

/**
 * クラスタを論点の候補にする下限
 *
 * - opinions: 意見（課題）が min 件以上。書き手が分からない意見（インポート由来など）も数える
 * 注意: 散布図の記録（QuestionClusterMap）に kind ごと保存するため、判別子 kind を残している。
 */
export type CandidateThreshold = { kind: "opinions"; min: number };

/** 論点の候補になるクラスタ */
interface ClusterCandidate {
  label: number;
  /** クラスタに属する課題の ID（重心に近い順） */
  problemIds: string[];
  /** 書き手が分かる課題の、異なる書き手の人数 */
  writerCount: number;
  /** LLM に渡す代表的な課題の ID */
  representativeIds: string[];
}

/** 候補ごとに LLM が作った論点 */
interface ClusterQuestion {
  question: string;
  tagLine: string;
  tags: string[];
}

/**
 * 課題文の最初の1文（最初の句点まで）を返す
 *
 * 抽出された課題文の後半には「この課題は、ユーザーが…」という経緯の説明が付くことがあり、
 * 埋め込みのまとまりを乱すため、クラスタリングには最初の1文だけを使う。
 */
export const firstSentence = (text: string): string => {
  const end = text.indexOf(SENTENCE_END);
  return end === -1 ? text : text.slice(0, end + 1);
};

/**
 * 課題の異なる書き手の人数を数える（書き手が分からない課題は数えない）
 */
const countWriters = (
  problemIds: string[],
  authorIdByProblemId: Map<string, string>
): number =>
  new Set(
    problemIds.flatMap((id) => {
      const authorId = authorIdByProblemId.get(id);
      return authorId === undefined ? [] : [authorId];
    })
  ).size;

/**
 * クラスタから、下限を満たすものを論点の候補にする
 *
 * @param clusters - python-service が返したクラスタ（memberIds は重心に近い順）
 * @param authorIdByProblemId - 課題 ID → 書き手。書き手が分からない課題はエントリを持たない
 * @param threshold - 論点にする下限（意見の件数）
 * @param maxRepresentatives - 代表的な意見の件数の上限
 * @returns 候補を書き手の多い順（同数なら課題の多い順）に並べたもの
 * 注意: 代表的な意見は重心に近い順に選び、同じ書き手の意見は1件だけにする。
 *       書き手が分からない課題は、ほかの課題と重ならないものとして代表に含めてよい。
 */
export const selectClusterCandidates = (
  clusters: ClusterMembers[],
  authorIdByProblemId: Map<string, string>,
  threshold: CandidateThreshold,
  maxRepresentatives: number = MAX_REPRESENTATIVES
): ClusterCandidate[] => {
  const candidates: ClusterCandidate[] = [];
  for (const cluster of clusters) {
    const writerCount = countWriters(cluster.memberIds, authorIdByProblemId);
    if (cluster.memberIds.length < threshold.min) {
      continue;
    }

    const representativeIds: string[] = [];
    const seenWriters = new Set<string>();
    for (const id of cluster.memberIds) {
      if (representativeIds.length === maxRepresentatives) {
        break;
      }
      const authorId = authorIdByProblemId.get(id);
      if (authorId !== undefined) {
        if (seenWriters.has(authorId)) {
          continue;
        }
        seenWriters.add(authorId);
      }
      representativeIds.push(id);
    }

    candidates.push({
      label: cluster.label,
      problemIds: cluster.memberIds,
      writerCount,
      representativeIds,
    });
  }
  return candidates.sort(
    (a, b) =>
      b.writerCount - a.writerCount || b.problemIds.length - a.problemIds.length
  );
};

/**
 * LLM に指定する、候補ごとの論点の出力の形
 *
 * 注意: どのプロバイダーでも受け付けられるよう、数値の範囲などの制約は書かない（linkingWorker と同じ方針）。
 *       候補ごとにちょうど1つの論点があるかは、parseClusterQuestions で検証する。
 */
export const CLUSTER_QUESTIONS_SCHEMA: LLMJsonSchema = {
  name: "cluster_questions",
  schema: {
    type: "object",
    properties: {
      questions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            clusterId: { type: "integer" },
            question: { type: "string" },
            tagLine: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
          },
          required: ["clusterId", "question", "tagLine", "tags"],
          additionalProperties: false,
        },
      },
    },
    required: ["questions"],
    additionalProperties: false,
  },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * LLM の応答を検証し、候補の label → 論点 の対応にする
 *
 * @param response - callLLM が返した、JSON をパースした値
 * @param labels - 論点を作らせた候補の label
 * @throws 形が不正な場合、候補に論点が無い・2つある場合、候補に無い clusterId がある場合、
 *         2つの候補に同じ文の論点がある場合
 * 注意: 一部の候補だけ保存すると、どのクラスタが論点になったかの記録が欠けるため、
 *       1つでも合わなければ全体を不正として扱う（呼び出し側は1件も保存しない）。
 */
export const parseClusterQuestions = (
  response: unknown,
  labels: number[]
): Map<number, ClusterQuestion> => {
  if (!isRecord(response) || !Array.isArray(response.questions)) {
    throw new Error(
      `クラスタごとの論点の応答に questions 配列がありません: ${JSON.stringify(response)}`
    );
  }
  const expected = new Set(labels);
  const questions = new Map<number, ClusterQuestion>();
  // 論点は文で一意に保存するため、同じ文が2つの候補にあると片方の根拠が失われる
  const seenTexts = new Set<string>();
  for (const item of response.questions) {
    if (
      !isRecord(item) ||
      typeof item.clusterId !== "number" ||
      typeof item.question !== "string" ||
      item.question.trim() === ""
    ) {
      throw new Error(`論点の形が不正です: ${JSON.stringify(item)}`);
    }
    if (!expected.has(item.clusterId)) {
      throw new Error(
        `候補に無い clusterId の論点があります: ${item.clusterId}`
      );
    }
    if (questions.has(item.clusterId)) {
      throw new Error(`同じ候補に論点が2つあります: ${item.clusterId}`);
    }
    const questionText = item.question.trim();
    if (seenTexts.has(questionText)) {
      throw new Error(`2つの候補に同じ文の論点があります: ${questionText}`);
    }
    seenTexts.add(questionText);
    questions.set(item.clusterId, {
      question: questionText,
      tagLine: typeof item.tagLine === "string" ? item.tagLine : "",
      tags: Array.isArray(item.tags)
        ? item.tags.filter((tag): tag is string => typeof tag === "string")
        : [],
    });
  }
  const missing = labels.filter((label) => !questions.has(label));
  if (missing.length > 0) {
    throw new Error(`論点が無い候補があります: ${missing.join(", ")}`);
  }
  return questions;
};

/** 散布図の記録（issue #301）。保存するのは ID と座標だけで、意見の文は表示のときに読む */
interface ClusterMapRecord {
  /** 意見ごとの座標と、属するクラスタの label（python-service の座標の順） */
  points: { problemId: string; x: number; y: number; label: number }[];
  /** クラスタごとの意見の件数・異なる書き手の人数・作った論点（論点にしなかったクラスタは null） */
  clusters: {
    label: number;
    problemCount: number;
    writerCount: number;
    questionId: string | null;
  }[];
}

/**
 * クラスタリングの結果と作った論点から、散布図の記録を作る
 *
 * @param clustering - python-service が返したクラスタと、意見ごとの座標
 * @param authorIdByProblemId - 課題 ID → 書き手。書き手が分からない課題はエントリを持たない
 * @param questionIdByLabel - 論点にしたクラスタの label → 保存した論点の ID
 * @throws 座標の無い意見や、どのクラスタにも属さない座標、同じ意見の座標が2つある場合（python-service の応答の不整合）
 * 注意: 書き手の人数は、論点の候補を選ぶときと同じ数え方（countWriters）にする。
 */
export const buildClusterMap = (
  clustering: { clusters: ClusterMembers[]; coordinates: ProblemCoordinate[] },
  authorIdByProblemId: Map<string, string>,
  questionIdByLabel: Map<number, string>
): ClusterMapRecord => {
  const labelByProblemId = new Map(
    clustering.clusters.flatMap((cluster) =>
      cluster.memberIds.map((id) => [id, cluster.label] as const)
    )
  );
  const coordinateIds = new Set(clustering.coordinates.map(({ id }) => id));
  // 件数だけでなく ID の重なりも確かめ、同じ意見の座標が2つあって別の意見の座標が無い応答を受け付けない
  if (
    labelByProblemId.size !== clustering.coordinates.length ||
    coordinateIds.size !== clustering.coordinates.length
  ) {
    throw new Error(
      `クラスタの意見と座標が1対1に対応しません（意見 ${labelByProblemId.size} 件・座標 ${clustering.coordinates.length} 件・座標の意見 ${coordinateIds.size} 件）`
    );
  }
  const points = clustering.coordinates.map(({ id, x, y }) => {
    const label = labelByProblemId.get(id);
    if (label === undefined) {
      throw new Error(`どのクラスタにも属さない座標があります: ${id}`);
    }
    return { problemId: id, x, y, label };
  });
  return {
    points,
    clusters: clustering.clusters.map((cluster) => ({
      label: cluster.label,
      problemCount: cluster.memberIds.length,
      writerCount: countWriters(cluster.memberIds, authorIdByProblemId),
      questionId: questionIdByLabel.get(cluster.label) ?? null,
    })),
  };
};
