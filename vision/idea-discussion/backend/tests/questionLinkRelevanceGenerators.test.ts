/**
 * 重要論点ごとの生成処理が、関連度の低い紐付けを入力に入れないことのテスト
 *
 * 目的: issue #263 の受け入れ条件のうち、次の仕様を検証する。
 *       - 関連度（relevanceScore）が閾値 0.8 未満の紐付けの課題・解決策は、
 *         レポート例・論点分析（討論分析）・ビジュアルレポート・ダイジェスト・政策ドラフトの
 *         生成で LLM に渡さない
 *       - 関連度 0.8 以上の紐付けの課題・解決策は、従来どおり LLM に渡す
 *       - 関連度が記録されていない紐付けも、関連が確かめられないため渡さない
 * 前提: Mongoose モデル・LLM 呼び出し・パイプライン設定はモックする。
 *       QuestionLink は、クエリの条件を MongoDB と同じ規則で当てはめるメモリ上の実装に置き換える。
 */
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { FakeQuestionLink } from "./helpers/fakeQuestionLinks.js";

const ids = vi.hoisted(() => ({
  themeId: "650000000000000000000002",
  questionId: "650000000000000000000101",
  strongProblemId: "650000000000000000000201",
  weakProblemId: "650000000000000000000202",
  unscoredProblemId: "650000000000000000000203",
  strongSolutionId: "650000000000000000000301",
  weakSolutionId: "650000000000000000000302",
}));

/** 論点「在宅勤務の通信費を自己負担にするのは望ましいか」に寄せられた意見 */
const statements = vi.hoisted(() => ({
  // 論点に直接関係する課題（関連度 0.9）
  strongProblem:
    "在宅勤務の通信費を自己負担にすると、若手社員の家計を圧迫します。",
  // 同じ在宅勤務のテーマだが、論点の問いには答えていない課題（関連度 0.5）
  weakProblem: "在宅勤務の日は、同僚と雑談する機会が減って孤立感があります。",
  // 関連度が記録されていない課題
  unscoredProblem: "在宅勤務の日の勤怠の記録方法が部署ごとに違います。",
  // 論点に直接答える解決策（関連度 0.85）
  strongSolution: "通信費は会社が一律で月額を補助するのがよいと思います。",
  // 同じテーマだが、論点の問いには答えていない解決策（関連度 0.6）
  weakSolution: "共用の端末を数台だけ残して貸し出すのがよいと思います。",
}));

const links = vi.hoisted<FakeQuestionLink[]>(() => [
  {
    questionId: ids.questionId,
    linkedItemId: ids.strongProblemId,
    linkedItemType: "problem",
    linkType: "prompts_question",
    relevanceScore: 0.9,
  },
  {
    questionId: ids.questionId,
    linkedItemId: ids.weakProblemId,
    linkedItemType: "problem",
    linkType: "prompts_question",
    relevanceScore: 0.5,
  },
  {
    questionId: ids.questionId,
    linkedItemId: ids.unscoredProblemId,
    linkedItemType: "problem",
    linkType: "prompts_question",
  },
  {
    questionId: ids.questionId,
    linkedItemId: ids.strongSolutionId,
    linkedItemType: "solution",
    linkType: "answers_question",
    relevanceScore: 0.85,
  },
  {
    questionId: ids.questionId,
    linkedItemId: ids.weakSolutionId,
    linkedItemType: "solution",
    linkType: "answers_question",
    relevanceScore: 0.6,
  },
]);

/** 生成物のモデルのモック（new で作り、save だけを持つ） */
const createOutputModelMock = vi.hoisted(() => (latest: unknown) => {
  const Model = vi.fn(
    class {
      _id = "生成物ID";
      version = 1;
      save = vi.fn().mockResolvedValue(undefined);
    }
  );
  // findOne(...).sort(...) と findOne(...).sort(...).limit(...) の両方に対応する
  const sorted = Object.assign(Promise.resolve(latest), {
    limit: () => Promise.resolve(latest),
  });
  return {
    default: Object.assign(Model, {
      findOne: vi.fn(() => ({ sort: () => sorted })),
    }),
  };
});

vi.mock("../models/PolicyDraft.js", () =>
  // ダイジェストの生成は、最新の政策ドラフトを入力に使う
  createOutputModelMock({
    _id: "政策ドラフトID",
    title: "在宅勤務の通信費の扱い",
    content: "通信費の負担について意見が寄せられました。",
  })
);
vi.mock("../models/DigestDraft.js", () => createOutputModelMock(null));
vi.mock("../models/ReportExample.js", () => createOutputModelMock(null));
vi.mock("../models/QuestionVisualReport.js", () => createOutputModelMock(null));
vi.mock("../models/DebateAnalysis.js", () => createOutputModelMock(null));
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    findById: vi.fn().mockResolvedValue({
      _id: ids.questionId,
      themeId: ids.themeId,
      questionText:
        "現状は在宅勤務の通信費を会社が負担しているが、それが自己負担になるのは望ましいだろうか？",
    }),
  },
}));
vi.mock("../models/QuestionLink.js", async () => {
  const { fakeQuery, matchesLinkFilter } = await import(
    "./helpers/fakeQuestionLinks.js"
  );
  return {
    default: {
      find: vi.fn((filter: Record<string, unknown>) =>
        fakeQuery(links.filter((link) => matchesLinkFilter(link, filter)))
      ),
    },
  };
});
/** _id の $in で絞った課題・解決策を返すモデルのモック */
const createItemModelMock = vi.hoisted(
  () => (items: { _id: string; statement: string }[]) => ({
    default: {
      find: vi.fn(async (filter: { _id: { $in: unknown[] } }) =>
        items.filter((item) => filter._id.$in.map(String).includes(item._id))
      ),
    },
  })
);
vi.mock("../models/Problem.js", () =>
  createItemModelMock([
    { _id: ids.strongProblemId, statement: statements.strongProblem },
    { _id: ids.weakProblemId, statement: statements.weakProblem },
    { _id: ids.unscoredProblemId, statement: statements.unscoredProblem },
  ])
);
vi.mock("../models/Solution.js", () =>
  createItemModelMock([
    { _id: ids.strongSolutionId, statement: statements.strongSolution },
    { _id: ids.weakSolutionId, statement: statements.weakSolution },
  ])
);
vi.mock("../services/llmService.js", () => ({ callLLM: vi.fn() }));
// 接続先の段のモデル。既定は、OpenRouter で段のモデルを登録していない状態（ステージの既定モデルを返す。Issue #552）
vi.mock("../services/llmConnectionService.js", () => ({
  resolveTierModel: vi.fn(
    async (_tier: string, openRouterDefault: string) => openRouterDefault
  ),
}));
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn().mockResolvedValue({
    model: "openai/gpt-5.4-mini",
    prompt: "",
  }),
}));

import { generateDebateAnalysis } from "../services/debateAnalysisGenerator.js";
import { resolveTierModel } from "../services/llmConnectionService.js";
import { callLLM } from "../services/llmService.js";
import { generateQuestionVisualReport } from "../services/questionVisualReportGenerator.js";
import { generateDigestDraft } from "../workers/digestGenerator.js";
import { generatePolicyDraft } from "../workers/policyGenerator.js";
import { generateReportExample } from "../workers/reportGenerator.js";

/** 生成物の本文（原文を含まない要約） */
const SUMMARY = "通信費の負担について意見が寄せられました。";

/** 各生成処理と、LLM が返す出力の形 */
const generators = [
  {
    name: "レポート例",
    run: () => generateReportExample(ids.questionId),
    llmOutput: {
      introduction: SUMMARY,
      issues: [{ title: "通信費の負担", description: SUMMARY }],
    },
  },
  {
    name: "論点分析（討論分析）",
    run: () => generateDebateAnalysis(ids.questionId),
    llmOutput: {
      axes: [
        {
          title: "費用負担",
          options: [{ label: "会社", description: SUMMARY }],
        },
      ],
      agreementPoints: [SUMMARY],
      disagreementPoints: [],
    },
  },
  {
    name: "ビジュアルレポート",
    run: () => generateQuestionVisualReport(ids.questionId),
    llmOutput: `<section><p>${SUMMARY}</p></section>`,
  },
  {
    name: "ダイジェスト",
    run: () => generateDigestDraft(ids.questionId),
    llmOutput: { title: "通信費の負担", content: SUMMARY },
  },
  {
    name: "政策ドラフト",
    run: () => generatePolicyDraft(ids.questionId),
    llmOutput: { title: "通信費の負担", content: SUMMARY },
  },
];

/** 最初の LLM 呼び出しに渡したメッセージを、1つの文字列にまとめて返す */
const firstLLMInput = (): string => {
  const messages = (callLLM as ReturnType<typeof vi.fn>).mock.calls[0][0];
  return messages.map((m: { content: string }) => m.content).join("\n");
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe.each(generators)("$name の生成", (generator) => {
  test("関連度 0.8 以上の紐付けの課題・解決策を LLM に渡すこと", async () => {
    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue(
      generator.llmOutput
    );

    await generator.run();

    const input = firstLLMInput();
    expect(input).toContain(statements.strongProblem);
    expect(input).toContain(statements.strongSolution);
  });

  test("関連度 0.8 未満の紐付けと、関連度のない紐付けの課題・解決策を LLM に渡さないこと", async () => {
    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue(
      generator.llmOutput
    );

    await generator.run();

    const input = firstLLMInput();
    expect(input).not.toContain(statements.weakProblem);
    expect(input).not.toContain(statements.unscoredProblem);
    expect(input).not.toContain(statements.weakSolution);
  });
});

describe.each([
  {
    name: "ダイジェスト",
    run: () => generateDigestDraft(ids.questionId),
    llmOutput: { title: "通信費の負担", content: SUMMARY },
  },
  {
    name: "政策ドラフト",
    run: () => generatePolicyDraft(ids.questionId),
    llmOutput: { title: "通信費の負担", content: SUMMARY },
  },
])("$name のモデル（Issue #552）", (generator) => {
  test("標準の段にモデルを登録していれば、そのモデルで LLM を呼ぶこと", async () => {
    // 前提: OpenRouter 以外の接続先で、標準の段にモデルを登録している
    vi.mocked(resolveTierModel).mockImplementationOnce(
      async (tier) => `${tier} の段のモデル`
    );
    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue(
      generator.llmOutput
    );

    await generator.run();

    const [, , model] = (callLLM as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(model).toBe("standard の段のモデル");
  });
});
