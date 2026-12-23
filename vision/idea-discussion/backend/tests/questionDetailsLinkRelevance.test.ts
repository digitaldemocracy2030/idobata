/**
 * 重要論点の詳細 API が、関連度の低い紐付けの意見を返さないことのテスト
 *
 * 目的: issue #263 のうち、論点詳細ページ（getQuestionDetails）について次の仕様を検証する。
 *       - 関連する課題・解決策の一覧に、関連度 0.8 未満の紐付けと関連度のない紐付けの意見を含めない
 *       - 対話数（dialogueCount）にも、それらの意見を数えない
 * 前提: Mongoose モデルと依存サービスはモックする。
 *       QuestionLink は、クエリの条件を MongoDB と同じ規則で当てはめるメモリ上の実装に置き換える。
 *       課題・解決策は、_id の $in で絞って返す。
 */
import type { Request, Response } from "express";
import { describe, expect, test, vi } from "vitest";
import type { FakeQuestionLink } from "./helpers/fakeQuestionLinks.js";

const ids = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  questionId: "650000000000000000000002",
  strongProblemId: "650000000000000000000010",
  weakProblemId: "650000000000000000000011",
  unscoredProblemId: "650000000000000000000012",
  strongSolutionId: "650000000000000000000020",
  weakSolutionId: "650000000000000000000021",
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
    relevanceScore: 0.8,
  },
  {
    questionId: ids.questionId,
    linkedItemId: ids.weakSolutionId,
    linkedItemType: "solution",
    linkType: "answers_question",
    relevanceScore: 0.6,
  },
]);

vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    findById: vi.fn().mockResolvedValue({
      themeId: ids.themeId,
      toObject: () => ({
        _id: ids.questionId,
        questionText: "在宅勤務の通信費を自己負担にするのは望ましいだろうか？",
      }),
    }),
  },
}));
vi.mock("../models/Theme.js", () => ({
  default: {
    findById: vi.fn(() => ({
      select: () => ({
        lean: vi.fn().mockResolvedValue({ _id: ids.themeId }),
      }),
    })),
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
/** _id の $in で絞った課題・解決策を、lean() でも select().lean() でも返すモデルのモック */
const createItemModelMock = vi.hoisted(
  () => (items: { _id: string; statement: string }[]) => ({
    default: {
      find: vi.fn((filter: { _id: { $in: unknown[] } }) => {
        const found = items.filter((item) =>
          filter._id.$in.map(String).includes(item._id)
        );
        return {
          lean: vi.fn().mockResolvedValue(found),
          select: () => ({ lean: vi.fn().mockResolvedValue(found) }),
        };
      }),
    },
  })
);
vi.mock("../models/Problem.js", () =>
  createItemModelMock([
    {
      _id: ids.strongProblemId,
      statement:
        "在宅勤務の通信費を自己負担にすると、若手社員の家計を圧迫します。",
    },
    {
      _id: ids.weakProblemId,
      statement: "在宅勤務の日は、同僚と雑談する機会が減って孤立感があります。",
    },
    {
      _id: ids.unscoredProblemId,
      statement: "在宅勤務の日の勤怠の記録方法が部署ごとに違います。",
    },
  ])
);
vi.mock("../models/Solution.js", () =>
  createItemModelMock([
    {
      _id: ids.strongSolutionId,
      statement: "通信費は会社が一律で月額を補助するのがよいと思います。",
    },
    {
      _id: ids.weakSolutionId,
      statement: "共用の端末を数台だけ残して貸し出すのがよいと思います。",
    },
  ])
);
vi.mock("../models/Like.js", () => ({
  default: { countDocuments: vi.fn().mockResolvedValue(0) },
}));
vi.mock("../models/ReportExample.js", () => ({
  default: {
    findOne: vi.fn(() => ({
      sort: () => ({ lean: vi.fn().mockResolvedValue(null) }),
    })),
  },
}));
vi.mock("../models/ChatThread.js", () => ({
  default: {
    distinct: vi.fn().mockResolvedValue([]),
    find: vi.fn(() => ({
      select: () => ({ lean: vi.fn().mockResolvedValue([]) }),
    })),
  },
}));
vi.mock("../services/debateAnalysisGenerator.js", () => ({
  getDebateAnalysis: vi.fn().mockResolvedValue(null),
}));
vi.mock("../services/questionVisualReportGenerator.js", () => ({
  getVisualReport: vi.fn().mockResolvedValue(null),
}));
vi.mock("../workers/debateAnalysisGenerator.js", () => ({
  generateDebateAnalysisTask: vi.fn(),
}));
vi.mock("../workers/digestGenerator.js", () => ({
  generateDigestDraft: vi.fn(),
}));
vi.mock("../workers/policyGenerator.js", () => ({
  generatePolicyDraft: vi.fn(),
}));
vi.mock("../workers/reportGenerator.js", () => ({
  generateReportExample: vi.fn(),
}));
vi.mock("../workers/visualReportGenerator.js", () => ({
  generateVisualReport: vi.fn(),
}));

import { getQuestionDetails } from "../controllers/questionController.js";

/** getQuestionDetails を呼び、200 の応答の本文を返す */
const fetchDetails = async () => {
  const req = {
    params: { themeId: ids.themeId, questionId: ids.questionId },
    query: {},
  } as unknown as Request;
  const json = vi.fn();
  const res = { status: vi.fn(() => ({ json })) } as unknown as Response;

  await getQuestionDetails(req, res);

  expect(res.status).toHaveBeenCalledWith(200);
  return json.mock.calls[0][0];
};

/** 意見の一覧から ID だけを取り出す */
const idsOf = (opinions: { _id: string }[]) => opinions.map((o) => o._id);

describe("getQuestionDetails の紐付けの関連度", () => {
  test("関連する課題・解決策に、関連度 0.8 以上の紐付けの意見だけを返すこと", async () => {
    const body = await fetchDetails();

    expect(idsOf(body.relatedProblems)).toEqual([ids.strongProblemId]);
    expect(idsOf(body.relatedSolutions)).toEqual([ids.strongSolutionId]);
  });

  test("対話数に、関連度 0.8 未満の紐付けと関連度のない紐付けの意見を数えないこと", async () => {
    const body = await fetchDetails();

    // 前提: 関連度 0.8 以上の紐付けは、課題1件・解決策1件
    expect(body.dialogueCount).toBe(2);
  });
});
