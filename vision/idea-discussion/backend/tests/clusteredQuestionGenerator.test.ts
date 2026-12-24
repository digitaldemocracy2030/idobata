/**
 * 重要論点の生成方法の切り替えと、クラスタリングから作る方式のテスト（issue #277, #296）
 *
 * 目的: テーマの生成方法（questionGenerationMethod）が clustering のとき、generateSharpQuestions が次のように動くことを確かめる。
 *       - 課題の最初の1文を、テーマの埋め込みモデルと固定の種で python-service に渡してクラスタに分ける
 *       - 意見が3件未満のクラスタからは論点を作らない。インポートした意見も数える
 *       - 候補ごとの代表の意見を1回の LLM 呼び出しで渡し、論点を下書きとして保存する
 *       - 論点の sourceProblemIds に、クラスタに属する課題を記録する
 *       - LLM の応答が候補と合わなければ、1件も保存しない
 *       - 論点を保存できたら、散布図の記録（意見ごとの座標・クラスタ・作った論点）を保存する（issue #301）
 *       - テーマの解決策を最初の1文で python-service に渡し、最も近いクラスタに割り当てる
 *       - 候補ごとに、課題と割り当てた解決策の立場を LLM（ステージ cluster_stance）で分類し、
 *         立場が分かれていれば争点提示型、分かれていなければ方向型を、論点を作る依頼で指定する
 *       - 立場の判定の結果を散布図の記録に残す。判定の応答が不正なら、1件も保存しない
 *       - 論点を作れなかったときは例外を投げ、管理画面に失敗を伝える。管理者が対処できる理由
 *         （条件を満たすクラスタが無い、課題が少ない、python-service に接続できない）は
 *         QuestionGenerationError にし、管理画面に理由を表示できるようにする（issue #296）
 *       生成方法が llm か未設定のときは、既存の方式（課題の全件を LLM に渡す）で動くことも確かめる。
 *       方式は廃止した環境変数 CLUSTERED_QUESTION_GENERATION ではなく、テーマの設定だけで決まる。
 * 前提: DB・python-service・LLM・リンキングはモックする。課題と書き手は架空のものを使う。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const THEME_ID = "650000000000000000000001";

/** 架空のテーマの課題。最初の1文のあとに、抽出時に付く経緯の説明がある */
const PROBLEMS = [
  {
    _id: "650000000000000000000101",
    statement:
      "バスの本数が少なく通院に困る。この課題は、ユーザーが通院の話をした際に述べたものである。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000201",
  },
  {
    _id: "650000000000000000000102",
    statement: "夕方の便がなく買い物に行けない。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000202",
  },
  {
    _id: "650000000000000000000103",
    statement: "乗り継ぎの待ち時間が長い。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000203",
  },
  {
    _id: "650000000000000000000104",
    statement: "運賃が高く通学の負担が重い。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000204",
  },
  {
    _id: "650000000000000000000105",
    statement: "運賃の割引が分かりにくい。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000205",
  },
];

/** 架空のテーマの解決策。最初の1文のあとに、抽出時に付く経緯の説明がある */
const SOLUTIONS = [
  {
    _id: "650000000000000000000301",
    statement:
      "夜の便を増やすべきだ。この解決策は、ユーザーが帰りの便の話をした際に述べたものである。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000206",
  },
  {
    _id: "650000000000000000000302",
    statement: "通学の運賃を割り引く。",
    sourceType: "chat",
    sourceOriginId: "650000000000000000000207",
  },
];

/** 課題・解決策 ID → 書き手。本数の話題は課題3人と解決策1人、運賃の話題は課題2人と解決策1人 */
const AUTHOR_IDS = new Map([
  ["650000000000000000000101", "user-山田"],
  ["650000000000000000000102", "user-佐藤"],
  ["650000000000000000000103", "user-鈴木"],
  ["650000000000000000000104", "user-田中"],
  ["650000000000000000000105", "user-高橋"],
  ["650000000000000000000301", "user-伊藤"],
  ["650000000000000000000302", "user-渡辺"],
]);

const themeFindById = vi.fn();
vi.mock("../models/Theme.js", () => ({
  default: {
    findById: (...args: unknown[]) => ({
      select: () => ({ lean: () => themeFindById(...args) }),
    }),
  },
}));
vi.mock("../models/Problem.js", () => ({
  default: {
    find: vi.fn(() => ({ lean: vi.fn().mockResolvedValue(PROBLEMS) })),
  },
}));
vi.mock("../models/Solution.js", () => ({
  default: {
    find: vi.fn(() => ({ lean: vi.fn().mockResolvedValue(SOLUTIONS) })),
  },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    findOneAndUpdate: vi.fn().mockResolvedValue({
      _id: "650000000000000000000011",
    }),
  },
}));
vi.mock("../models/QuestionClusterMap.js", () => ({
  default: { create: vi.fn().mockResolvedValue({}) },
}));
vi.mock("../services/embedding/embeddingService.js", async (importOriginal) => {
  // python-service のエラーの型（PythonServiceError）は本物を使う
  const original =
    await importOriginal<
      typeof import("../services/embedding/embeddingService.js")
    >();
  return {
    PythonServiceError: original.PythonServiceError,
    clusterProblems: vi.fn(),
  };
});
// 埋め込みモデルの解決（OpenRouter: テーマの選択か既定のモデル。Issue #552）
vi.mock("../services/llmConnectionService.js", () => ({
  resolveEmbeddingModel: vi.fn(
    async (themeModel: string | null | undefined) =>
      themeModel ?? "openai/text-embedding-3-small"
  ),
}));
vi.mock("../services/opinionAuthors.js", () => ({
  resolveAuthorIds: vi.fn(),
}));
vi.mock("../services/llmService.js", () => ({
  callLLM: vi.fn(),
}));
/** ステージごとのモデルとプロンプト（テーマの設定を解決した結果として返す） */
const STAGE_CONFIGS: Record<string, { model: string; prompt: string }> = {
  question_generation_cluster: {
    model: "google/gemini-3.8-flash",
    prompt: "クラスタごとに重要論点を作ってください。",
  },
  cluster_stance: {
    model: "openai/gpt-stance-model",
    prompt: "グループの意見の立場を分類してください。",
  },
  // LLM 方式（課題の全件を1回の LLM 呼び出しに渡す）
  question_generation: {
    model: "google/gemini-3.8-flash",
    prompt: "課題から重要論点を作ってください。",
  },
};
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn(async (_themeId: string, stageId: string) => {
    const config = STAGE_CONFIGS[stageId];
    if (!config) {
      throw new Error(`テストで想定していないステージです: ${stageId}`);
    }
    return config;
  }),
}));
vi.mock("../workers/linkingWorker.js", () => ({
  linkQuestionToAllItems: vi.fn(),
}));

import QuestionClusterMap from "../models/QuestionClusterMap.js";
import SharpQuestion from "../models/SharpQuestion.js";
import {
  PythonServiceError,
  clusterProblems,
} from "../services/embedding/embeddingService.js";
import { callLLM } from "../services/llmService.js";
import { resolveAuthorIds } from "../services/opinionAuthors.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import { CLUSTERING_SEED } from "../services/questionClustering.js";
import { QuestionGenerationError } from "../services/questionGenerationErrors.js";
import { generateSharpQuestions } from "../workers/questionGenerator.js";

/** python-service が返す、2つの話題のクラスタ（並びは重心に近い順） */
const TWO_CLUSTERS = {
  nClusters: 2,
  seed: 0,
  clusters: [
    {
      label: 0,
      memberIds: [
        "650000000000000000000102",
        "650000000000000000000101",
        "650000000000000000000103",
      ],
      // 夜の便の解決策は、本数の話題に割り当てられる
      assignedIds: ["650000000000000000000301"],
    },
    {
      label: 1,
      memberIds: ["650000000000000000000104", "650000000000000000000105"],
      assignedIds: ["650000000000000000000302"],
    },
  ],
  // 散布図のための意見ごとの座標（課題の順）
  coordinates: [
    { id: "650000000000000000000101", x: 1.25, y: 3.5 },
    { id: "650000000000000000000102", x: 1.5, y: 3 },
    { id: "650000000000000000000103", x: 2, y: 3.25 },
    { id: "650000000000000000000104", x: -4, y: -1 },
    { id: "650000000000000000000105", x: -3.5, y: -1.5 },
  ],
};

/** 保存に渡した $setOnInsert を取り出す */
const savedInserts = () =>
  vi
    .mocked(SharpQuestion.findOneAndUpdate)
    .mock.calls.map(
      (call) =>
        (call[1] as unknown as { $setOnInsert: Record<string, unknown> })
          .$setOnInsert
    );

/** 保存に渡した $addToSet の根拠の課題を取り出す */
const savedAddedSourceProblemIds = () =>
  vi.mocked(SharpQuestion.findOneAndUpdate).mock.calls.map(
    (call) =>
      (
        call[1] as unknown as {
          $addToSet?: { sourceProblemIds?: { $each: string[] } };
        }
      ).$addToSet?.sourceProblemIds?.$each
  );

/** LLM への依頼の1回分（callLLM の引数） */
type LlmCall = Parameters<typeof callLLM>;

/** 出力の形の名前（cluster_stance か cluster_questions）で、LLM への依頼を絞り込む */
const llmCallsFor = (schemaName: string): LlmCall[] =>
  vi
    .mocked(callLLM)
    .mock.calls.filter((call) => call[3]?.jsonSchema?.name === schemaName);

/** 論点を作る依頼（1回だけ）の、ユーザーの依頼文 */
const questionsPrompt = (): string => {
  const calls = llmCallsFor("cluster_questions");
  expect(calls).toHaveLength(1);
  return String(calls[0][0][1].content);
};

/** 依頼文の番号付きの意見（「1. 〜」の行）の件数を数える */
const countNumberedItems = (content: string): number =>
  content.match(/^\d+\. /gm)?.length ?? 0;

/**
 * LLM のモックが返す応答
 *
 * - questions: 論点を作る依頼への応答
 * - stance: 立場の判定の依頼への応答を、依頼文から作る関数。既定では、争点になる案が無く、
 *   すべての意見が「どちらでもない」とする（方向型になる）
 */
let llmResponses: {
  questions: object;
  stance: (content: string) => object;
};

/** 方向型になる立場の判定の応答（争点になる案が無い） */
const neutralStance = (content: string) => ({
  proposal: "",
  labels: Array.from({ length: countNumberedItems(content) }, (_, i) => ({
    index: i + 1,
    stance: "neutral",
  })),
});

describe("generateSharpQuestions（クラスタリングの方式）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    themeFindById.mockResolvedValue({
      questionGenerationMethod: "clustering",
      embeddingModel: "openai/text-embedding-3-small",
    });
    vi.mocked(clusterProblems).mockResolvedValue(TWO_CLUSTERS);
    vi.mocked(resolveAuthorIds).mockResolvedValue(AUTHOR_IDS);
    llmResponses = {
      questions: {
        questions: [
          {
            clusterId: 0,
            question: "どうすれば、通院や買い物に使えるバスの便を保てるか？",
            tagLine: "暮らしを支える便",
            tags: ["本数"],
          },
        ],
      },
      stance: neutralStance,
    };
    // 出力の形の名前で、立場の判定と論点づくりの応答を出し分ける
    vi.mocked(callLLM).mockImplementation(
      async (messages, _json, _model, options) => {
        const content = String(messages[1].content);
        if (options?.jsonSchema?.name === "cluster_stance") {
          return llmResponses.stance(content);
        }
        if (options?.jsonSchema?.name === "cluster_questions") {
          return llmResponses.questions;
        }
        throw new Error(
          `テストで想定していない LLM への依頼です: ${options?.jsonSchema?.name}`
        );
      }
    );
  });

  test("課題の最初の1文を、テーマの埋め込みモデルと固定の種でクラスタに分ける", async () => {
    await generateSharpQuestions(THEME_ID);

    expect(clusterProblems).toHaveBeenCalledWith(
      [
        {
          id: "650000000000000000000101",
          text: "バスの本数が少なく通院に困る。",
        },
        {
          id: "650000000000000000000102",
          text: "夕方の便がなく買い物に行けない。",
        },
        { id: "650000000000000000000103", text: "乗り継ぎの待ち時間が長い。" },
        {
          id: "650000000000000000000104",
          text: "運賃が高く通学の負担が重い。",
        },
        { id: "650000000000000000000105", text: "運賃の割引が分かりにくい。" },
      ],
      "openai/text-embedding-3-small",
      CLUSTERING_SEED,
      // 解決策も最初の1文だけを渡し、クラスタ分けには加えず、最も近いクラスタに割り当てさせる
      [
        { id: "650000000000000000000301", text: "夜の便を増やすべきだ。" },
        { id: "650000000000000000000302", text: "通学の運賃を割り引く。" },
      ]
    );
  });

  test("保存した論点の ID を返す（issue #293）", async () => {
    // 前提: 意見3件以上のクラスタは1つで、その論点が ID 650000000000000000000011 で保存される
    const savedIds = await generateSharpQuestions(THEME_ID);

    expect(savedIds).toEqual(["650000000000000000000011"]);
  });

  test("論点の保存にすべて失敗したときは、例外を投げる（issue #293）", async () => {
    vi.mocked(SharpQuestion.findOneAndUpdate).mockRejectedValueOnce(
      new Error("DB への接続が切れました")
    );

    await expect(generateSharpQuestions(THEME_ID)).rejects.toThrow();
  });

  test("論点を保存したら、散布図の記録（座標・クラスタ・作った論点・生成の条件）を保存する（issue #301）", async () => {
    // 前提: 意見3件以上の本数の話題（label 0）だけが論点になり、ID 650000000000000000000011 で保存される
    await generateSharpQuestions(THEME_ID);

    expect(QuestionClusterMap.create).toHaveBeenCalledTimes(1);
    expect(QuestionClusterMap.create).toHaveBeenCalledWith({
      themeId: THEME_ID,
      embeddingModel: "openai/text-embedding-3-small",
      seed: 0,
      threshold: { kind: "opinions", min: 3 },
      // 立場の判定に使ったモデル（ステージ cluster_stance の設定）
      stanceModel: "openai/gpt-stance-model",
      points: [
        { problemId: "650000000000000000000101", x: 1.25, y: 3.5, label: 0 },
        { problemId: "650000000000000000000102", x: 1.5, y: 3, label: 0 },
        { problemId: "650000000000000000000103", x: 2, y: 3.25, label: 0 },
        { problemId: "650000000000000000000104", x: -4, y: -1, label: 1 },
        { problemId: "650000000000000000000105", x: -3.5, y: -1.5, label: 1 },
      ],
      clusters: [
        {
          label: 0,
          problemCount: 3,
          writerCount: 3,
          questionId: "650000000000000000000011",
          // 立場の判定の結果（課題を重心に近い順に並べ、そのあとに割り当てた解決策）
          stance: {
            proposal: null,
            form: "directional",
            items: [
              {
                itemId: "650000000000000000000102",
                itemType: "problem",
                stance: "neutral",
              },
              {
                itemId: "650000000000000000000101",
                itemType: "problem",
                stance: "neutral",
              },
              {
                itemId: "650000000000000000000103",
                itemType: "problem",
                stance: "neutral",
              },
              {
                itemId: "650000000000000000000301",
                itemType: "solution",
                stance: "neutral",
              },
            ],
          },
        },
        // 意見が2件で下限に届かず、論点にしなかったクラスタ。立場は判定しない
        {
          label: 1,
          problemCount: 2,
          writerCount: 2,
          questionId: null,
          stance: null,
        },
      ],
    });
  });

  test("テーマに埋め込みモデルの設定が無ければ、既定のモデルを使う", async () => {
    themeFindById.mockResolvedValue({
      questionGenerationMethod: "clustering",
    });

    await generateSharpQuestions(THEME_ID);

    expect(vi.mocked(clusterProblems).mock.calls[0][1]).toBe(
      "openai/text-embedding-3-small"
    );
  });

  test("意見3件以上のクラスタだけを論点にし、根拠の課題を記録して下書きで保存する", async () => {
    await generateSharpQuestions(THEME_ID);

    expect(resolveStageConfig).toHaveBeenCalledWith(
      THEME_ID,
      "question_generation_cluster"
    );
    // LLM には、意見3件の「本数」のクラスタだけを渡す（運賃は2件なので渡さない）
    const prompt = questionsPrompt();
    expect(prompt).toContain("夕方の便がなく買い物に行けない。");
    expect(prompt).not.toContain("運賃が高く通学の負担が重い。");

    expect(savedInserts()).toEqual([
      expect.objectContaining({
        questionText: "どうすれば、通院や買い物に使えるバスの便を保てるか？",
        tagLine: "暮らしを支える便",
        tags: ["本数"],
        status: "draft",
      }),
    ]);
    // 根拠の課題は $addToSet で足す。同じ文の論点がすでにあっても、根拠が失われない
    expect(savedAddedSourceProblemIds()).toEqual([
      [
        "650000000000000000000102",
        "650000000000000000000101",
        "650000000000000000000103",
      ],
    ]);
  });

  test("論点の候補ごとに、課題と割り当てた解決策の立場を、ステージ cluster_stance の設定で LLM に分類させる", async () => {
    // 前提: 意見3件以上の本数の話題（label 0）だけが候補になる
    await generateSharpQuestions(THEME_ID);

    const stanceCalls = llmCallsFor("cluster_stance");
    expect(stanceCalls).toHaveLength(1);
    const [messages, jsonOutput, model] = stanceCalls[0];
    expect(jsonOutput).toBe(true);
    expect(model).toBe("openai/gpt-stance-model");
    expect(messages[0]).toEqual({
      role: "system",
      content: "グループの意見の立場を分類してください。",
    });
    // 課題3件と、割り当てた解決策1件に、1から番号を振って渡す（最初の1文だけ）
    const content = String(messages[1].content);
    expect(countNumberedItems(content)).toBe(4);
    expect(content).toContain("夕方の便がなく買い物に行けない。");
    expect(content).toContain("夜の便を増やすべきだ。");
    expect(content).not.toContain("この解決策は、ユーザーが");
    // 候補にならなかった運賃の話題は渡さない
    expect(content).not.toContain("通学の運賃を割り引く。");
  });

  test("立場が分かれていないグループには、方向型の論点を作るよう指定する", async () => {
    await generateSharpQuestions(THEME_ID);

    const prompt = questionsPrompt();
    expect(prompt).toContain("形: 方向型");
    expect(prompt).not.toContain("形: 争点提示型");
  });

  test("立場が分かれているグループには、争点と両方の声を添えて、争点提示型の論点を作るよう指定し、判定を記録する", async () => {
    // 前提: 夜の便の増便を進めたい声が2件、運行の負担を心配する声が2件で、立場が分かれている
    llmResponses.stance = () => ({
      proposal: "夜の便の増便",
      labels: [
        { index: 1, stance: "support" },
        { index: 2, stance: "concern" },
        { index: 3, stance: "concern" },
        { index: 4, stance: "support" },
      ],
    });

    await generateSharpQuestions(THEME_ID);

    const prompt = questionsPrompt();
    expect(prompt).toContain("形: 争点提示型");
    expect(prompt).toContain("争点: 夜の便の増便");
    // 両方の側の意見を示す（1件目の課題と解決策が推進、2・3件目の課題が慎重）
    expect(prompt).toMatch(
      /進めたい声:\n- 夕方の便がなく買い物に行けない。\n- 夜の便を増やすべきだ。/
    );
    expect(prompt).toMatch(
      /慎重な声:\n- バスの本数が少なく通院に困る。\n- 乗り継ぎの待ち時間が長い。/
    );
    const record = vi.mocked(QuestionClusterMap.create).mock.calls[0][0] as {
      clusters: { label: number; stance: unknown }[];
    };
    expect(record.clusters[0].stance).toEqual(
      expect.objectContaining({ proposal: "夜の便の増便", form: "contested" })
    );
  });

  test("立場の判定の応答が不正なら、論点を作らず、1件も保存せずに例外を投げる", async () => {
    // 前提: 4件の意見のうち、1件にしか立場が付いていない
    llmResponses.stance = () => ({
      proposal: "夜の便の増便",
      labels: [{ index: 1, stance: "support" }],
    });

    await expect(generateSharpQuestions(THEME_ID)).rejects.toThrow();

    expect(llmCallsFor("cluster_questions")).toHaveLength(0);
    expect(SharpQuestion.findOneAndUpdate).not.toHaveBeenCalled();
    expect(QuestionClusterMap.create).not.toHaveBeenCalled();
  });

  test("LLM の応答に論点が欠けた候補があれば、1件も保存せず、管理者に失敗を伝えるため例外を投げる", async () => {
    // 候補（本数の話題）はあるのに、論点が1つも返ってこない
    llmResponses.questions = { questions: [] };

    await expect(generateSharpQuestions(THEME_ID)).rejects.toThrow();

    expect(SharpQuestion.findOneAndUpdate).not.toHaveBeenCalled();
    // 論点が無い散布図は作らない
    expect(QuestionClusterMap.create).not.toHaveBeenCalled();
  });

  test("書き手が分からない課題（インポート由来）だけでも論点を作る", async () => {
    vi.mocked(resolveAuthorIds).mockResolvedValue(new Map());

    await generateSharpQuestions(THEME_ID);

    expect(savedInserts().map((insert) => insert.questionText)).toEqual([
      "どうすれば、通院や買い物に使えるバスの便を保てるか？",
    ]);
    // 書き手が分からないグループに「書き手 0 人」と書くと LLM に誤った情報を渡すため、書き手の人数は書かない
    const prompt = questionsPrompt();
    expect(prompt).toContain("課題 3 件");
    expect(prompt).not.toContain("書き手 0 人");
  });

  test("意見が3件以上のクラスタが無ければ、LLM を呼ばず、理由を添えて例外を投げる", async () => {
    vi.mocked(clusterProblems).mockResolvedValue({
      nClusters: 3,
      seed: 0,
      clusters: [
        {
          label: 0,
          memberIds: ["650000000000000000000101", "650000000000000000000102"],
          assignedIds: [],
        },
        { label: 1, memberIds: ["650000000000000000000103"], assignedIds: [] },
        {
          label: 2,
          memberIds: ["650000000000000000000104", "650000000000000000000105"],
          assignedIds: [],
        },
      ],
      coordinates: TWO_CLUSTERS.coordinates,
    });

    const generation = generateSharpQuestions(THEME_ID);
    await expect(generation).rejects.toBeInstanceOf(QuestionGenerationError);
    await expect(generation).rejects.toThrow("意見が3件以上");

    expect(callLLM).not.toHaveBeenCalled();
    expect(SharpQuestion.findOneAndUpdate).not.toHaveBeenCalled();
  });

  test("テーマが見つからなければ、論点を作らず例外を投げる", async () => {
    themeFindById.mockResolvedValue(null);

    await expect(generateSharpQuestions(THEME_ID)).rejects.toThrow(
      "見つかりません"
    );

    expect(clusterProblems).not.toHaveBeenCalled();
    expect(callLLM).not.toHaveBeenCalled();
  });

  test("python-service が課題の少なさなどで断ったとき（400）は、python-service が返した理由を管理者に伝える", async () => {
    // 前提: python-service は、課題が4件未満なら理由（detail）を添えて 400 を返す
    vi.mocked(clusterProblems).mockRejectedValue(
      new PythonServiceError(
        "Error clustering problems for questions: Request failed with status code 400",
        400,
        { detail: "課題が4件未満のため、クラスタに分けられません（3件）" }
      )
    );

    const generation = generateSharpQuestions(THEME_ID);
    await expect(generation).rejects.toBeInstanceOf(QuestionGenerationError);
    await expect(generation).rejects.toThrow(
      "課題が4件未満のため、クラスタに分けられません（3件）"
    );

    expect(callLLM).not.toHaveBeenCalled();
    expect(SharpQuestion.findOneAndUpdate).not.toHaveBeenCalled();
  });

  test("python-service に接続できないときは、LLM 方式に切り替える手があることを管理者に伝える", async () => {
    // 前提: python-service のコンテナが起動していない
    vi.mocked(clusterProblems).mockRejectedValue(
      new PythonServiceError(
        "Error clustering problems for questions: getaddrinfo ENOTFOUND python-service",
        undefined,
        undefined
      )
    );

    const generation = generateSharpQuestions(THEME_ID);
    await expect(generation).rejects.toBeInstanceOf(QuestionGenerationError);
    await expect(generation).rejects.toThrow("LLM 方式");

    expect(callLLM).not.toHaveBeenCalled();
  });
});

describe("generateSharpQuestions（生成方法が LLM 方式か未設定のとき）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(callLLM).mockResolvedValue({
      questions: [
        {
          question: "どうすれば、バスの便を保てるか？",
          tagLine: "便",
          tags: [],
        },
      ],
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test.each([
    ["LLM 方式を選んだテーマ", { questionGenerationMethod: "llm" }],
    ["生成方法を選んでいないテーマ", {}],
  ])(
    "%s では、既存の方式（課題の全件を1回の LLM 呼び出しに渡す）で生成し、クラスタリングは呼ばない",
    async (_label, theme) => {
      themeFindById.mockResolvedValue(theme);

      await generateSharpQuestions(THEME_ID);

      expect(clusterProblems).not.toHaveBeenCalled();
      expect(resolveStageConfig).toHaveBeenCalledWith(
        THEME_ID,
        "question_generation"
      );
      expect(savedInserts().map((insert) => insert.questionText)).toEqual([
        "どうすれば、バスの便を保てるか？",
      ]);
    }
  );

  test("廃止した環境変数 CLUSTERED_QUESTION_GENERATION が true のまま残っていても、テーマの設定に従う", async () => {
    vi.stubEnv("CLUSTERED_QUESTION_GENERATION", "true");
    themeFindById.mockResolvedValue({});

    await generateSharpQuestions(THEME_ID);

    expect(clusterProblems).not.toHaveBeenCalled();
  });
});
