/**
 * トップページが、関連度の低い紐付けを使わないことのテスト
 *
 * 目的: issue #263 のうち、トップページ（getTopPageData）について次の仕様を検証する。
 *       - 重要論点の課題数・解決策数に、関連度 0.8 未満の紐付けと関連度のない紐付けを数えない
 *       - 最新の意見に添える重要論点は、関連度 0.8 以上の紐付けの論点から選ぶ
 *       - 意見が取り下げた論点（issue #272）にも紐付いていて、その紐付けが先に見つかっても、
 *         参加者に見せる論点（公開中）を添える
 * 前提: Mongoose モデル・寄与人数の判定・userController の getUser はモックする。
 *       QuestionLink は、クエリの条件を MongoDB と同じ規則で当てはめるメモリ上の実装に置き換える。
 */
import type { Request, Response } from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";

// 非公開の意見（Issue #512）は無いものとする
vi.mock(
  "../services/opinionVisibilityService.js",
  () => import("./helpers/noHiddenOpinions.js")
);
import type { FakeQuestionLink } from "./helpers/fakeQuestionLinks.js";

const ids = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  // トップページに表示する論点（意見に直接関係する論点）
  relatedQuestionId: "650000000000000000000101",
  // 意見と同じテーマだが、意見とは関連の薄い論点
  looselyRelatedQuestionId: "650000000000000000000102",
  // 管理者が取り下げた論点（issue #272）
  withdrawnQuestionId: "650000000000000000000103",
  latestProblemId: "650000000000000000000201",
  otherProblemId: "650000000000000000000202",
  unscoredProblemId: "650000000000000000000203",
  strongSolutionId: "650000000000000000000301",
  weakSolutionId: "650000000000000000000302",
}));

const questions = vi.hoisted(() => ({
  [ids.relatedQuestionId]: {
    _id: ids.relatedQuestionId,
    questionText: "在宅勤務の通信費を自己負担にするのは望ましいだろうか？",
    tagLine: "通信費は誰が持つ？",
  },
  [ids.looselyRelatedQuestionId]: {
    _id: ids.looselyRelatedQuestionId,
    questionText: "在宅勤務の日の孤立感をどう減らせるだろうか？",
    tagLine: "在宅勤務の孤立感",
  },
  [ids.withdrawnQuestionId]: {
    _id: ids.withdrawnQuestionId,
    questionText: "在宅勤務の手当を廃止するべきだろうか？",
    tagLine: "在宅勤務の手当",
    status: "withdrawn",
  },
}));

const links = vi.hoisted<FakeQuestionLink[]>(() => [
  // 最新の意見は、関連の薄い論点にも紐付いている（先に見つかる位置に置く）
  {
    questionId: ids.looselyRelatedQuestionId,
    linkedItemId: ids.latestProblemId,
    linkedItemType: "problem",
    linkType: "prompts_question",
    relevanceScore: 0.5,
  },
  // 最新の意見は、取り下げた論点にも強く紐付いている（公開中の論点より先に見つかる位置に置く）
  {
    questionId: ids.withdrawnQuestionId,
    linkedItemId: ids.latestProblemId,
    linkedItemType: "problem",
    linkType: "prompts_question",
    relevanceScore: 0.95,
  },
  {
    questionId: ids.relatedQuestionId,
    linkedItemId: ids.latestProblemId,
    linkedItemType: "problem",
    linkType: "prompts_question",
    relevanceScore: 0.9,
  },
  {
    questionId: ids.relatedQuestionId,
    linkedItemId: ids.otherProblemId,
    linkedItemType: "problem",
    linkType: "prompts_question",
    relevanceScore: 0.4,
  },
  {
    questionId: ids.relatedQuestionId,
    linkedItemId: ids.unscoredProblemId,
    linkedItemType: "problem",
    linkType: "prompts_question",
  },
  {
    questionId: ids.relatedQuestionId,
    linkedItemId: ids.strongSolutionId,
    linkedItemType: "solution",
    linkType: "answers_question",
    relevanceScore: 0.8,
  },
  {
    questionId: ids.relatedQuestionId,
    linkedItemId: ids.weakSolutionId,
    linkedItemType: "solution",
    linkType: "answers_question",
    relevanceScore: 0.79,
  },
]);

vi.mock("../models/Theme.js", () => ({
  default: {
    find: vi.fn(() => ({
      sort: () => ({ limit: vi.fn().mockResolvedValue([]) }),
      select: () => ({
        lean: vi.fn().mockResolvedValue([{ _id: ids.themeId }]),
      }),
    })),
  },
}));
// テーマの論点として、関連する論点を1件だけ返す
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    find: vi.fn((filter: { themeId: { $in: unknown[] } }) => {
      const found = filter.themeId.$in.map(String).includes(ids.themeId)
        ? [
            {
              ...questions[ids.relatedQuestionId],
              themeId: ids.themeId,
              createdAt: new Date("2026-12-01T10:00:00+09:00"),
              toObject: () => questions[ids.relatedQuestionId],
            },
          ]
        : [];
      return {
        sort: () =>
          Object.assign(Promise.resolve(found), {
            limit: vi.fn().mockResolvedValue(found),
          }),
      };
    }),
  },
}));
vi.mock("../models/Problem.js", () => ({
  default: {
    find: vi.fn(() => ({
      sort: () => ({
        limit: () => ({
          populate: vi.fn().mockResolvedValue([
            {
              _id: ids.latestProblemId,
              statement:
                "在宅勤務の通信費を自己負担にすると、若手社員の家計を圧迫します。",
              themeId: { _id: ids.themeId, title: "在宅勤務の働き方" },
              createdAt: new Date("2026-12-02T10:00:00+09:00"),
            },
          ]),
        }),
      }),
    })),
  },
}));
vi.mock("../models/Solution.js", () => ({
  default: {
    find: vi.fn(() => ({
      sort: () => ({
        limit: () => ({ populate: vi.fn().mockResolvedValue([]) }),
      }),
    })),
  },
}));
vi.mock("../models/QuestionLink.js", async () => {
  const { matchesLinkFilter } = await import("./helpers/fakeQuestionLinks.js");
  const matching = (filter: Record<string, unknown>) =>
    links.filter((link) => matchesLinkFilter(link, filter));
  return {
    default: {
      // 条件に一致する最初の紐付けを、論点を populate した形で返す
      findOne: vi.fn((filter: Record<string, unknown>) => ({
        populate: vi.fn(async () => {
          const [link] = matching(filter);
          return link
            ? { ...link, questionId: questions[link.questionId] }
            : null;
        }),
      })),
      // 条件に一致するすべての紐付けを、論点を populate した形で（登録順に）返す
      find: vi.fn((filter: Record<string, unknown>) => ({
        populate: vi.fn(async () =>
          matching(filter).map((link) => ({
            ...link,
            questionId: questions[link.questionId],
          }))
        ),
      })),
      countDocuments: vi.fn(
        async (filter: Record<string, unknown>) => matching(filter).length
      ),
    },
  };
});
vi.mock("../models/ChatThread.js", () => ({
  default: {
    findOne: vi.fn().mockResolvedValue(null),
    countDocuments: vi.fn().mockResolvedValue(0),
    distinct: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock("../models/Like.js", () => ({
  default: { countDocuments: vi.fn().mockResolvedValue(0) },
}));
vi.mock("../controllers/userController.js", () => ({
  getUser: vi.fn().mockResolvedValue(null),
}));

import { getTopPageData } from "../controllers/topPageController.js";

/** getTopPageData を呼び、レスポンスの本文を返す */
const fetchTopPage = async () => {
  const json = vi.fn();
  const res = { status: vi.fn(() => ({ json })) } as unknown as Response;
  await getTopPageData({} as Request, res);
  expect(res.status).toHaveBeenCalledWith(200);
  return json.mock.calls[0][0];
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getTopPageData の紐付けの関連度", () => {
  test("論点の課題数・解決策数に、関連度 0.8 未満の紐付けと関連度のない紐付けを数えないこと", async () => {
    const body = await fetchTopPage();

    // 前提: 課題は 0.9・0.4・関連度なし、解決策は 0.8・0.79 の紐付けがある
    const [question] = body.latestQuestions;
    expect(question.issueCount).toBe(1);
    expect(question.solutionCount).toBe(1);
  });

  test("最新の意見に添える論点は、関連度 0.8 以上で紐付いた論点であること", async () => {
    const body = await fetchTopPage();

    const [opinion] = body.latestOpinions;
    expect(opinion.questionId).toBe(ids.relatedQuestionId);
    expect(opinion.questionTitle).toBe(
      "在宅勤務の通信費を自己負担にするのは望ましいだろうか？"
    );
  });

  test("取り下げた論点との紐付けが先に見つかっても、公開中の論点を添えること", async () => {
    const body = await fetchTopPage();

    // 前提: 最新の意見は、取り下げた論点（0.95）と公開中の論点（0.9）の両方に紐付いている
    const [opinion] = body.latestOpinions;
    expect(opinion.questionId).toBe(ids.relatedQuestionId);
  });
});
