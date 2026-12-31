/**
 * 重要論点生成ワーカー
 *
 * 目的: テーマの課題から LLM を使用して HMW 形式の重要論点を生成し、DB に保存する。
 * 方式: テーマの生成方法（questionGenerationMethod）で切り替える（issue #277, #296）。
 *       未設定のテーマは DEFAULT_QUESTION_GENERATION_METHOD（llm）で生成する。
 *       - llm: 課題の全件を1回の LLM 呼び出しに渡し、論点を作る（ステージ question_generation）
 *       - clustering: 課題の最初の1文を python-service でクラスタに分け、下限を満たすクラスタごとに
 *         論点を1つ作る（ステージ question_generation_cluster）。下限は意見 DEFAULT_MIN_OPINIONS 件
 *         （インポートした意見も数える）。論点の sourceProblemIds にクラスタの課題を記録する。
 *         論点を保存できたら、散布図の記録（意見ごとの座標・クラスタ・作った論点）を保存する（issue #301）。
 *         解決策は最初の1文で python-service に渡し、クラスタ分けには加えず、最も近いクラスタに割り当てる。
 *         候補ごとに、課題と割り当てた解決策の立場を LLM で分類し（ステージ cluster_stance）、
 *         件数から論点の形（争点提示型・方向型）を決めて、論点を作る依頼で指定する（issue #277）。
 *         立場の判定の結果は散布図の記録に残す。
 * 注意: 生成後、各論点に対して linkQuestionToAllItems を非同期でトリガーする（どちらの方式でも同じ）。
 *       新しい論点は下書き（status: draft）として保存し、管理者が公開するまで参加者に見せない（issue #272）。
 *       クラスタリングの方式で論点を作れなかったとき（python-service の失敗、課題が少ない、
 *       下限を満たすまとまりが無い、LLM の応答が候補と合わない）は例外を投げ、管理画面に失敗を伝える。
 *       既存の方式には自動で切り替えない。
 *       管理者が対処できる理由（課題が無い・少ない、条件を満たすクラスタが無い、python-service に接続できない）は QuestionGenerationError にし、API が理由を管理画面に表示できるようにする（issue #296）。
 *       既存の方式も、論点を作れなかったとき（課題が無い、LLM の失敗・空の応答）は例外を投げる。
 *       どちらの方式でも、論点を1件も保存できなかったとき・保存が1件でも失敗したときは例外を投げる。作り直し（issue #293）で、
 *       生成に失敗したのに古い下書きを消さないようにするため。
 *       戻り値は保存した論点（同じ文ですでにあった論点を含む）の ID の一覧で、作り直しで残す論点を決めるのに使う。
 */

import { shownOpinionCondition } from "../constants/opinionVisibility.js";
import { DEFAULT_QUESTION_GENERATION_METHOD } from "../constants/questionGenerationMethods.js";
import Problem from "../models/Problem.js";
import QuestionClusterMap from "../models/QuestionClusterMap.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import {
  CLUSTER_STANCE_SCHEMA,
  QUESTION_FORM_NAMES,
  type QuestionFormDecision,
  type StanceClassification,
  type StanceItem,
  decideQuestionForm,
  parseStanceClassification,
} from "../services/clusterStance.js";
import {
  PythonServiceError,
  clusterProblems,
} from "../services/embedding/embeddingService.js";
import { resolveEmbeddingModel } from "../services/llmConnectionService.js";
import { callLLM } from "../services/llmService.js";
import { resolveAuthorIds } from "../services/opinionAuthors.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import {
  CLUSTERING_SEED,
  CLUSTER_QUESTIONS_SCHEMA,
  type CandidateThreshold,
  DEFAULT_MIN_OPINIONS,
  buildClusterMap,
  firstSentence,
  parseClusterQuestions,
  selectClusterCandidates,
} from "../services/questionClustering.js";
import { QuestionGenerationError } from "../services/questionGenerationErrors.js";
import type { ITheme } from "../types/index.js";
import { contentForLog } from "../utils/llmContentLog.js";
import { linkQuestionToAllItems } from "./linkingWorker.js";

/** クラスタリングの方式で使うテーマの設定 */
type ClusteringThemeSettings = Pick<ITheme, "embeddingModel">;

/** LLM が返す重要論点オブジェクトの型 */
interface GeneratedQuestionObject {
  question: string;
  tagLine?: string;
  tags?: string[];
}

/** 争点提示型の論点を作る依頼で、推進・慎重のそれぞれについて示す意見の件数の上限 */
const MAX_STANCE_EXAMPLES = 3;

/**
 * ID から値を引く。見つからなければ例外を投げる
 *
 * 注意: 引く ID は、同じ生成の中で DB と python-service から得たもので、必ず見つかるはず。
 *       見つからないのは不整合なので、空の文字列などで続けず止める（Fail-Fast）。
 */
const requireValue = <K, T>(map: Map<K, T>, id: K, what: string): T => {
  const value = map.get(id);
  if (value === undefined) {
    throw new Error(`${what}が見つかりません: ${id}`);
  }
  return value;
};

/** 候補ごとの立場の判定（判定した意見・LLM の分類・論点の形） */
interface CandidateStance {
  items: StanceItem[];
  classification: StanceClassification;
  decision: QuestionFormDecision;
}

/** 保存する重要論点の内容 */
interface DraftQuestion {
  questionText: string;
  tagLine: string;
  tags: string[];
  /** 論点の根拠になった課題の ID（クラスタリングの方式だけが持つ） */
  sourceProblemIds?: string[];
}

/** クラスタを論点の候補にする下限 */
const CANDIDATE_THRESHOLD: CandidateThreshold = {
  kind: "opinions",
  min: DEFAULT_MIN_OPINIONS,
};

/** python-service が理由を添えて断ったとき（課題が少ないなど）の HTTP ステータス */
const HTTP_STATUS_BAD_REQUEST = 400;

/**
 * python-service でクラスタに分けられなかった理由を、管理者に伝える文にする
 *
 * @param error - clusterProblems が投げたエラー（PythonServiceError。鍵を含まない）
 * @returns python-service が理由（detail）を添えて 400 で断った場合はその理由。
 *          それ以外（接続できない、処理中のエラー）は、やり直すか LLM 方式に切り替えるよう促す文
 * 注意: 接続先やスタックなどの内部の情報は、管理者に見せる文に含めない（元のエラーは cause でログに残る）。
 */
const describeClusteringFailure = (error: unknown): string => {
  if (
    error instanceof PythonServiceError &&
    error.status === HTTP_STATUS_BAD_REQUEST
  ) {
    const data: unknown = error.data;
    if (
      typeof data === "object" &&
      data !== null &&
      "detail" in data &&
      typeof data.detail === "string"
    ) {
      return data.detail;
    }
  }
  return "課題をクラスタに分けられませんでした（クラスタリングのサービスに接続できないか、処理中にエラーが起きました）。時間をおいてやり直すか、生成方法を LLM 方式に切り替えてください";
};

/**
 * 候補のなさを管理者に伝える文を作る
 */
const describeNoCandidates = (threshold: CandidateThreshold): string =>
  `意見が${threshold.min}件以上の課題のまとまりが無いため、重要論点を作れません。参加者の意見が集まってから生成してください`;

/**
 * 重要論点を下書きとして保存し、リンキングを非同期で始める
 *
 * @returns 保存した（または同じ文ですでにあった）論点の ID
 * @throws 保存に失敗した場合。1件でも保存に失敗した生成は失敗として扱い、作り直しで古い下書きを消させない（issue #293）
 * 注意: 同じ文の論点がテーマにすでにある場合は、その論点の状態（公開中など）を変えない。
 *       削除が途中で失敗した下書きなら、削除の印を外して、もう一度公開できる下書きに戻す。
 */
async function saveDraftQuestion(
  themeId: string,
  draft: DraftQuestion
): Promise<string> {
  // questionText と themeId で一意にし、新規作成のときだけ値を入れる（$setOnInsert）
  const result = await SharpQuestion.findOneAndUpdate(
    { questionText: draft.questionText, themeId },
    {
      $setOnInsert: {
        questionText: draft.questionText,
        tagLine: draft.tagLine,
        tags: draft.tags,
        themeId,
        // 新しい論点は下書きにし、管理者が公開するまで参加者に見せない（issue #272）
        status: "draft",
        createdAt: new Date(),
      },
      // 印を残すと、作り直しは成功したのに、この論点だけ公開できない
      $unset: { deletionStartedAt: "" },
      // 根拠の課題は $addToSet で足す。同じ文の論点がすでにあっても、今回の根拠を失わない
      ...(draft.sourceProblemIds
        ? {
            $addToSet: {
              sourceProblemIds: { $each: draft.sourceProblemIds },
            },
          }
        : {}),
    },
    {
      upsert: true,
      returnDocument: "after",
      setDefaultsOnInsert: true,
      runValidators: true,
    }
  );

  if (!result?._id) {
    throw new Error(`重要論点を保存できませんでした: ${draft.questionText}`);
  }
  const savedId = String(result._id);
  console.log(
    `[QuestionGenerator] Triggering linking for question ID: ${savedId}`
  );
  setTimeout(() => linkQuestionToAllItems(savedId), 0);
  return savedId;
}

/**
 * 公開中の課題が無くて論点を作れない理由を、管理者に伝える文にする
 *
 * 目的: 確認待ちの課題（Issue #512）があるときに「まだ無い」と伝えると、確認を忘れていることに気づけない。
 */
const describeNoProblems = async (themeId: string): Promise<string> => {
  const pendingCount = await Problem.countDocuments({
    themeId,
    visibility: "pending",
  });
  return pendingCount > 0
    ? `公開中の課題がまだ無いため、重要論点を作れません。確認待ちの課題が ${pendingCount} 件あります。「意見」タブで確かめて公開してから生成してください`
    : "課題がまだ無いため、重要論点を作れません。参加者の意見が集まってから生成してください";
};

/**
 * 既存の方式: 課題の全件を1回の LLM 呼び出しに渡して論点を作る
 */
async function generateQuestionsFromAllProblems(
  themeId: string
): Promise<string[]> {
  // 1. Fetch all problem statements for this theme
  // 非公開にした意見（Issue #512）は材料にしない
  const problems = await Problem.find(
    { themeId, ...shownOpinionCondition },
    "statement"
  ).lean();
  if (!problems || problems.length === 0) {
    throw new QuestionGenerationError(await describeNoProblems(themeId));
  }
  const problemStatements = problems.map((p) => p.statement);
  console.log(
    `[QuestionGenerator] Found ${problemStatements.length} problem statements for theme ${themeId}.`
  );

  // 2. パイプライン設定からシステムプロンプトとモデルを解決
  const { model: questionModel, prompt: questionPrompt } =
    await resolveStageConfig(themeId, "question_generation");

  const messages = [
    {
      role: "system" as const,
      content: questionPrompt,
    },
    {
      role: "user" as const,
      content: `Based on the following problem statements, please generate relevant questions in Japanese using the format "How Might We...":\n\n${problemStatements.join("\n- ")}\n\nFor each question, briefly describe both the current state ("現状はこう") and the desired state ("それをこうしたい") within 50-100 Japanese characters, in plain words that participants can read at a glance. Focus exclusively on describing these states without suggesting any specific means, methods, or solutions that could narrow the range of possible answers.\n\nPlease provide the output as a JSON object containing a "questions" array, where each element is an object with "question", "tagLine", and "tags" keys.`,
    },
  ];

  // 3. Call LLM
  console.log("[QuestionGenerator] Calling LLM to generate questions...");
  const llmResponse = (await callLLM(messages, true, questionModel, {
    purpose: "question_generation",
  })) as {
    questions?: GeneratedQuestionObject[];
  };

  if (
    !llmResponse ||
    !Array.isArray(llmResponse.questions) ||
    llmResponse.questions.length === 0
  ) {
    console.error(
      "[QuestionGenerator] Failed to get valid questions array from LLM response:",
      contentForLog(llmResponse)
    );
    throw new Error("LLM の応答から重要論点を読み取れませんでした");
  }

  const generatedQuestionObjects = llmResponse.questions;
  console.log(
    `[QuestionGenerator] LLM generated ${generatedQuestionObjects.length} question objects.`
  );

  // 4. Save questions to DB (avoid duplicates)
  const savedIds: string[] = [];
  for (const questionObj of generatedQuestionObjects) {
    const questionText = questionObj.question;
    if (!questionText || typeof questionText !== "string") {
      console.warn(
        "[QuestionGenerator] Skipping invalid question object (missing or invalid text):",
        questionObj
      );
      continue;
    }
    savedIds.push(
      await saveDraftQuestion(themeId, {
        questionText: questionText.trim(),
        tagLine: questionObj.tagLine || "",
        tags: questionObj.tags || [],
      })
    );
  }

  console.log(
    `[QuestionGenerator] Successfully processed ${savedIds.length} questions (new or existing).`
  );
  return savedIds;
}

/**
 * クラスタリングの方式: 課題をクラスタに分け、下限を満たすクラスタごとに論点を1つ作る（issue #277）
 *
 * 注意: LLM の応答が候補と合わない場合は、1件も保存しない（根拠の記録が欠けた論点を作らないため）。
 *       課題が少なすぎる場合は python-service が 400 を返す（件数の下限は python-service だけが持つ）。
 * @throws 論点を1つも作れない場合（理由はメッセージに書く）
 */
async function generateQuestionsFromClusters(
  themeId: string,
  theme: ClusteringThemeSettings
): Promise<string[]> {
  const threshold = CANDIDATE_THRESHOLD;

  // 非公開にした意見（Issue #512）は、クラスタ分けにも、立場の判定・代表の意見にも使わない
  const problems = await Problem.find(
    { themeId, ...shownOpinionCondition },
    "statement sourceType sourceOriginId"
  ).lean();
  const solutions = await Solution.find(
    { themeId, ...shownOpinionCondition },
    "statement sourceType sourceOriginId"
  ).lean();

  if (problems.length === 0) {
    throw new QuestionGenerationError(await describeNoProblems(themeId));
  }

  // 1. 課題の最初の1文をクラスタに分け、解決策の最初の1文を最も近いクラスタに割り当てる
  //    （埋め込みモデルはテーマの設定、無ければ既定）
  // 埋め込みのモデル（OpenRouter 以外の接続先では、登録したモデル。Issue #552）
  const embeddingModel = await resolveEmbeddingModel(theme.embeddingModel);
  const clustering = await clusterProblems(
    problems.map((problem) => ({
      id: String(problem._id),
      text: firstSentence(problem.statement),
    })),
    embeddingModel,
    CLUSTERING_SEED,
    solutions.map((solution) => ({
      id: String(solution._id),
      text: firstSentence(solution.statement),
    }))
  ).catch((error: unknown) => {
    // クラスタに分けられなかった理由を、管理者が生成方法を選び直せる形で伝える
    throw new QuestionGenerationError(describeClusteringFailure(error), {
      cause: error,
    });
  });
  console.log(
    `[QuestionGenerator] Clustered ${problems.length} problems into ${clustering.nClusters} clusters (model: ${embeddingModel}, seed: ${clustering.seed}).`
  );

  // 2. 下限を満たすクラスタを候補にする（書き手は課題と解決策の両方について求める。立場の判定で使う）
  const authorIdByItemId = await resolveAuthorIds([...problems, ...solutions]);
  const candidates = selectClusterCandidates(
    clustering.clusters,
    authorIdByItemId,
    threshold
  );
  if (candidates.length === 0) {
    throw new QuestionGenerationError(describeNoCandidates(threshold));
  }

  // 3. 候補ごとに、課題と割り当てた解決策の立場を分類し、論点の形を決める
  const problemTextById = new Map(
    problems.map((problem) => [
      String(problem._id),
      firstSentence(problem.statement),
    ])
  );
  const solutionTextById = new Map(
    solutions.map((solution) => [
      String(solution._id),
      firstSentence(solution.statement),
    ])
  );
  const assignedIdsByLabel = new Map(
    clustering.clusters.map((cluster) => [cluster.label, cluster.assignedIds])
  );
  const stanceConfig = await resolveStageConfig(themeId, "cluster_stance");
  const stanceEntries = await Promise.all(
    candidates.map(async (candidate) => {
      const items: StanceItem[] = [
        ...candidate.problemIds.map((id) => ({
          id,
          type: "problem" as const,
          text: requireValue(problemTextById, id, "課題"),
        })),
        ...requireValue(
          assignedIdsByLabel,
          candidate.label,
          "クラスタに割り当てた解決策"
        ).map((id) => ({
          id,
          type: "solution" as const,
          text: requireValue(solutionTextById, id, "解決策"),
        })),
      ];
      const response = await callLLM(
        [
          { role: "system", content: stanceConfig.prompt },
          {
            role: "user",
            content: `次のグループの意見の立場を分類してください。\n\n${items
              .map(
                (item, i) =>
                  `${i + 1}. （${item.type === "problem" ? "課題" : "解決策"}）${item.text}`
              )
              .join("\n")}`,
          },
        ],
        true,
        stanceConfig.model,
        { purpose: "cluster_stance", jsonSchema: CLUSTER_STANCE_SCHEMA }
      );
      const classification = parseStanceClassification(response, items.length);
      const decision = decideQuestionForm({
        items,
        classification,
      });
      return [candidate.label, { items, classification, decision }] as const;
    })
  );
  const stanceByLabel = new Map<number, CandidateStance>(stanceEntries);

  // 4. 候補ごとの代表の意見と論点の形を1回の LLM 呼び出しで渡し、候補ごとに論点を1つ作らせる
  const statementById = new Map(
    problems.map((problem) => [String(problem._id), problem.statement])
  );
  const textOfItem = new Map(
    stanceEntries.flatMap(([, stance]) =>
      stance.items.map((item) => [item.id, item.text] as const)
    )
  );
  const describeForm = (decision: QuestionFormDecision): string[] => {
    if (decision.form === "directional") {
      return [`形: ${QUESTION_FORM_NAMES.directional}`];
    }
    const examples = (ids: string[]) =>
      ids
        .slice(0, MAX_STANCE_EXAMPLES)
        .map((id) => `- ${requireValue(textOfItem, id, "立場を判定した意見")}`);
    return [
      `形: ${QUESTION_FORM_NAMES.contested}`,
      `争点: ${decision.proposal}`,
      "進めたい声:",
      ...examples(decision.supportIds),
      "慎重な声:",
      ...examples(decision.concernIds),
      "代表的な課題:",
    ];
  };
  const clusterSections = candidates.map((candidate) => {
    const stance = requireValue(stanceByLabel, candidate.label, "立場の判定");
    return [
      // 書き手が分からない課題だけのグループに「書き手 0 人」と書くと誤った情報になるため、書き手の人数は分かるときだけ書く
      `## グループ ${candidate.label}（${candidate.writerCount > 0 ? `書き手 ${candidate.writerCount} 人・` : ""}課題 ${candidate.problemIds.length} 件）`,
      ...describeForm(stance.decision),
      ...candidate.representativeIds.map(
        (id) => `- ${statementById.get(id) ?? ""}`
      ),
    ].join("\n");
  });
  const { model, prompt } = await resolveStageConfig(
    themeId,
    "question_generation_cluster"
  );
  const llmResponse = await callLLM(
    [
      { role: "system", content: prompt },
      {
        role: "user",
        content: `次の課題のグループごとに、指定された形で重要論点を1つずつ作ってください。各グループには、代表的な課題を挙げています。\n\n${clusterSections.join("\n\n")}`,
      },
    ],
    true,
    model,
    {
      purpose: "question_generation_cluster",
      jsonSchema: CLUSTER_QUESTIONS_SCHEMA,
    }
  );
  const questions = parseClusterQuestions(
    llmResponse,
    candidates.map((candidate) => candidate.label)
  );

  // 5. 候補ごとの論点を、根拠の課題とともに下書きで保存する
  const savedIds: string[] = [];
  const questionIdByLabel = new Map<number, string>();
  for (const candidate of candidates) {
    const question = questions.get(candidate.label);
    if (!question) {
      continue;
    }
    const savedId = await saveDraftQuestion(themeId, {
      questionText: question.question,
      tagLine: question.tagLine,
      tags: question.tags,
      sourceProblemIds: candidate.problemIds,
    });
    savedIds.push(savedId);
    questionIdByLabel.set(candidate.label, savedId);
  }

  // 6. 散布図の記録を、立場の判定の結果とともに保存する（issue #301, #277）。
  //    論点を1件も保存できなかったときは、ここに来ない
  const clusterMap = buildClusterMap(
    clustering,
    authorIdByItemId,
    questionIdByLabel
  );
  await QuestionClusterMap.create({
    themeId,
    embeddingModel,
    seed: clustering.seed,
    threshold,
    stanceModel: stanceConfig.model,
    points: clusterMap.points,
    clusters: clusterMap.clusters.map((cluster) => {
      const stance = stanceByLabel.get(cluster.label);
      return {
        ...cluster,
        // 論点の候補にならなかったクラスタは、立場を判定していない
        stance: stance
          ? {
              proposal: stance.classification.proposal,
              form: stance.decision.form,
              items: stance.items.map((item, i) => ({
                itemId: item.id,
                itemType: item.type,
                stance: stance.classification.stances[i],
              })),
            }
          : null,
      };
    }),
  });
  console.log(
    `[QuestionGenerator] Successfully processed ${savedIds.length} clustered questions (new or existing).`
  );
  return savedIds;
}

/**
 * テーマの重要論点を生成し、下書きとして保存する
 *
 * @param themeId 論点を作るテーマの ID
 * @returns 保存した論点（同じ文ですでにあった論点を含む）の ID の一覧（1件以上）
 * @throws テーマが見つからない場合、論点を1件も保存できなかった場合（理由はメッセージに書く）
 * 注意: 方式はテーマの生成方法で決める。未設定なら DEFAULT_QUESTION_GENERATION_METHOD を使う（issue #296）
 */
async function generateSharpQuestions(themeId: string): Promise<string[]> {
  const theme = await Theme.findById(themeId)
    .select("questionGenerationMethod embeddingModel")
    .lean();
  if (!theme) {
    throw new Error(`テーマ ${themeId} が見つかりません`);
  }
  const method =
    theme.questionGenerationMethod ?? DEFAULT_QUESTION_GENERATION_METHOD;
  console.log(
    `[QuestionGenerator] Starting sharp question generation for theme ${themeId} (method: ${method})...`
  );
  const savedIds =
    method === "clustering"
      ? await generateQuestionsFromClusters(themeId, theme)
      : await generateQuestionsFromAllProblems(themeId);
  if (savedIds.length === 0) {
    throw new Error("重要論点を1件も保存できませんでした");
  }
  return savedIds;
}

export { generateSharpQuestions };
