/**
 * 参加者向け API の応答のテスト
 *
 * 目的: 参加者向けの REST API が、課題・解決策・重要論点を返すことを検証する。
 *       あわせて、issue #147 の PR 2 のうち、テーマ詳細が最新の「その他の意見」の要約を返し、
 *       材料にした課題の ID（problemIds）を返さないことを検証する。
 *       あわせて、下書きの重要論点（issue #272）を参加者向けの API が返さないことと、
 *       取り下げた論点（issue #272）を、テーマの設定に従って読むだけの形で返すことを検証する。
 * 前提: Mongoose モデルはモックする。
 */
import type { Request, Response } from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";

const ids = vi.hoisted(() => ({
  openThemeId: "650000000000000000000002", // 地域の防災のテーマ
  visibleQuestionId: "650000000000000000000101", // 評価への納得感の論点
  secondQuestionId: "650000000000000000000102", // 経理部の月末処理の論点
}));

vi.mock("../models/Theme.js", () => ({
  default: { find: vi.fn(), findById: vi.fn() },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    find: vi.fn(),
    findById: vi.fn(),
    countDocuments: vi.fn().mockResolvedValue(0),
  },
}));
vi.mock("../models/Problem.js", () => ({ default: { find: vi.fn() } }));
vi.mock("../models/Solution.js", () => ({ default: { find: vi.fn() } }));
vi.mock("../models/QuestionLink.js", () => ({
  default: {
    // そのまま await しても、populate を付けても、紐付けが無い（空配列）として返す
    find: vi.fn(() =>
      Object.assign(Promise.resolve([]), {
        populate: vi.fn().mockResolvedValue([]),
      })
    ),
    findOne: vi.fn(() => ({ populate: vi.fn().mockResolvedValue(null) })),
    countDocuments: vi.fn().mockResolvedValue(0),
  },
}));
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
vi.mock("../models/ReportExample.js", () => ({
  default: {
    findOne: vi.fn(() => ({
      sort: () => ({ lean: vi.fn().mockResolvedValue(null) }),
    })),
  },
}));
vi.mock("../models/OtherOpinions.js", () => ({
  default: { findOne: vi.fn() },
}));
vi.mock("../services/questionVisualReportGenerator.js", () => ({
  getVisualReport: vi.fn().mockResolvedValue(null),
}));
vi.mock("../services/debateAnalysisGenerator.js", () => ({
  getDebateAnalysis: vi.fn().mockResolvedValue(null),
}));
vi.mock("../controllers/userController.js", () => ({
  getUser: vi.fn().mockResolvedValue(null),
}));
import {
  getProblemsByTheme,
  getSolutionsByTheme,
} from "../controllers/adminController.js";
import {
  getQuestionDetails,
  getQuestionsByTheme,
} from "../controllers/questionController.js";
import { getThemeDetail } from "../controllers/themeController.js";
import { getTopPageData } from "../controllers/topPageController.js";
import OtherOpinions from "../models/OtherOpinions.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";

/** テーマのモック */
const themes = {
  open: {
    _id: ids.openThemeId,
    title: "地域の防災を考える",
    status: "active",
  },
};

/**
 * 重要論点のモック（Mongoose ドキュメントのように toObject を持つ）
 *
 * 注意: clusteringResults と sourceProblemIds は、個々の課題の ID を持つフィールドである。
 */
const createQuestionDoc = (
  questionId: string,
  themeId: string,
  createdAt = new Date("2026-11-03T10:00:00+09:00"),
  status?: "draft" | "published"
) => {
  const data = {
    _id: questionId,
    themeId,
    createdAt,
    status,
    sourceProblemIds: ["課題ID-1"],
    questionText:
      questionId === ids.secondQuestionId
        ? "経理部の月末処理の負担をどう減らすか？"
        : "評価への納得感を高めるにはどうすればよいだろうか？",
    clusteringResults: { kmeans: { clusters: [["課題ID-1", "課題ID-2"]] } },
  };
  return { ...data, toObject: () => data };
};

/** 課題・解決策のモック */
const problemDoc = {
  _id: "650000000000000000000010",
  statement: "評価基準が不透明であることが課題です。",
  createdAt: new Date("2026-11-01T10:00:00+09:00"),
};
const solutionDoc = {
  _id: "650000000000000000000020",
  statement: "評価面談で基準を説明する時間を設けるとよいと思います。",
  createdAt: new Date("2026-11-01T10:05:00+09:00"),
};

/** themeId で引けるテーマを、findById の各呼び出し方（直接 await / select().lean()）に対応させる */
const mockThemeFindById = (theme: object | null) => {
  const query = Promise.resolve(theme);
  (Theme.findById as ReturnType<typeof vi.fn>).mockReturnValue(
    Object.assign(query, {
      select: () => ({ lean: vi.fn().mockResolvedValue(theme) }),
      lean: vi.fn().mockResolvedValue(theme),
    })
  );
};

/**
 * find(...).sort(...) で配列を返すクエリのモック
 *
 * 注意: 一覧 API は sort() の結果をそのまま待ち、テーマ詳細 API は sort().lean() を待つ。
 *       どちらでも同じ配列を返すよう、lean() を持つ Promise を返す。
 */
const mockFindSorted = (model: { find: unknown }, docs: unknown[]) => {
  (model.find as ReturnType<typeof vi.fn>).mockReturnValue({
    sort: vi.fn(() =>
      Object.assign(Promise.resolve(docs), {
        lean: vi.fn().mockResolvedValue(docs),
      })
    ),
  });
};

/**
 * 最新の「その他の意見」の版を返すクエリ（findOne().sort().lean()）のモック
 *
 * 注意: 実際の版のドキュメントと同じく problemIds を含めて返す。
 *       応答から problemIds が除かれることを検証するため。
 */
const mockLatestOtherOpinions = (doc: object | null) => {
  (OtherOpinions.findOne as ReturnType<typeof vi.fn>).mockReturnValue({
    sort: () => ({ lean: vi.fn().mockResolvedValue(doc) }),
  });
};

/** リクエスト・レスポンスのモック */
const createReqRes = (params: Record<string, string>) => {
  const json = vi.fn();
  const res = {
    status: vi.fn().mockReturnThis(),
    json,
  };
  return { req: { params, query: {} }, res, json };
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("課題・解決策の一覧（GET /themes/:themeId/problems・solutions）", () => {
  test("課題の一覧を返すこと", async () => {
    mockThemeFindById(themes.open);
    mockFindSorted(Problem, [problemDoc]);
    const { req, res, json } = createReqRes({ themeId: ids.openThemeId });

    await getProblemsByTheme(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith([problemDoc]);
  });

  test("解決策の一覧を返すこと", async () => {
    mockThemeFindById(themes.open);
    mockFindSorted(Solution, [solutionDoc]);
    const { req, res, json } = createReqRes({ themeId: ids.openThemeId });

    await getSolutionsByTheme(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(json).toHaveBeenCalledWith([solutionDoc]);
  });
});

describe("テーマ詳細（GET /themes/:themeId/detail）", () => {
  const setUpThemeDetail = (theme: typeof themes.open) => {
    mockThemeFindById(theme);
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      createQuestionDoc(ids.visibleQuestionId, theme._id),
      createQuestionDoc(ids.secondQuestionId, theme._id),
    ]);
    mockFindSorted(Problem, [problemDoc]);
    mockFindSorted(Solution, [solutionDoc]);
    mockLatestOtherOpinions(null);
  };

  test("課題・解決策・すべての論点を返し、hiddenQuestionCount を含めないこと", async () => {
    setUpThemeDetail(themes.open);
    const { req, res, json } = createReqRes({ themeId: ids.openThemeId });

    await getThemeDetail(req as unknown as Request, res as unknown as Response);

    const body = json.mock.calls[0][0];
    // userId を付けずに取得したため、自分の意見の印（isMine）はすべて false になる（issue #177）
    expect(body.issues).toEqual([{ ...problemDoc, isMine: false }]);
    expect(body.solutions).toEqual([{ ...solutionDoc, isMine: false }]);
    expect(body.keyQuestions).toHaveLength(2);
    expect(body.keyQuestions[0]).toHaveProperty("clusteringResults");
    expect(body).not.toHaveProperty("hiddenQuestionCount");
  });
});

describe("テーマ詳細の「その他の意見」（GET /themes/:themeId/detail）", () => {
  /** 生成済みの「その他の意見」の版（材料にした課題の ID を含む） */
  const otherOpinionsDoc = {
    _id: "650000000000000000000301",
    version: 2,
    createdAt: new Date("2026-11-10T09:00:00+09:00"),
    groups: [
      {
        _id: "650000000000000000000311",
        summary:
          "会議の資料が直前に届き、準備の時間が足りないという意見があります。",
        problemIds: ["650000000000000000000011", "650000000000000000000012"],
      },
      {
        _id: "650000000000000000000312",
        summary: "社内の問い合わせ窓口が分かりにくいという意見があります。",
        problemIds: ["650000000000000000000013"],
      },
    ],
  };

  const setUpThemeDetail = (
    theme: typeof themes.open,
    latestOtherOpinions: object | null
  ) => {
    mockThemeFindById(theme);
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      createQuestionDoc(ids.visibleQuestionId, theme._id),
    ]);
    mockFindSorted(Problem, [problemDoc]);
    mockFindSorted(Solution, [solutionDoc]);
    mockLatestOtherOpinions(latestOtherOpinions);
  };

  test.each([["地域の防災のテーマ", themes.open]])(
    "%sでは、最新の「その他の意見」の要約とグループの ID を返し、課題の ID を返さないこと",
    async (_label, theme) => {
      setUpThemeDetail(theme, otherOpinionsDoc);
      const { req, res, json } = createReqRes({ themeId: theme._id });

      await getThemeDetail(
        req as unknown as Request,
        res as unknown as Response
      );

      expect(res.status).toHaveBeenCalledWith(200);
      const body = json.mock.calls[0][0];
      expect(body.otherOpinions).toEqual({
        createdAt: otherOpinionsDoc.createdAt,
        // グループの ID は、参加者が要約を起点に対話を始めるときに送る（issue #177）
        groups: [
          {
            _id: "650000000000000000000311",
            summary:
              "会議の資料が直前に届き、準備の時間が足りないという意見があります。",
          },
          {
            _id: "650000000000000000000312",
            summary: "社内の問い合わせ窓口が分かりにくいという意見があります。",
          },
        ],
      });
      // 材料にした課題の ID が、応答のどこにも含まれないこと
      expect(JSON.stringify(body)).not.toContain("650000000000000000000011");
      expect(JSON.stringify(body)).not.toContain("problemIds");
    }
  );

  test("「その他の意見」がまだ生成されていないテーマでは、otherOpinions に null を返すこと", async () => {
    setUpThemeDetail(themes.open, null);
    const { req, res, json } = createReqRes({ themeId: ids.openThemeId });

    await getThemeDetail(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(json.mock.calls[0][0].otherOpinions).toBeNull();
  });
});

describe("重要論点の一覧（GET /themes/:themeId/questions）", () => {
  const setUpQuestions = (themeId: string) => {
    mockFindSorted(SharpQuestion, [
      createQuestionDoc(ids.visibleQuestionId, themeId),
      createQuestionDoc(ids.secondQuestionId, themeId),
    ]);
  };

  test("すべての論点をクラスタリング結果つきで返すこと", async () => {
    mockThemeFindById(themes.open);
    setUpQuestions(ids.openThemeId);
    const { req, res, json } = createReqRes({ themeId: ids.openThemeId });

    await getQuestionsByTheme(
      req as unknown as Request,
      res as unknown as Response
    );

    const body = json.mock.calls[0][0];
    expect(body).toHaveLength(2);
    expect(body[0]).toHaveProperty("clusteringResults");
  });
});

describe("重要論点の詳細（GET /themes/:themeId/questions/:questionId/details）", () => {
  const setUpDetails = (questionId: string, theme: typeof themes.open) => {
    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createQuestionDoc(questionId, theme._id)
    );
    mockThemeFindById(theme);
    const leanQuery = (docs: unknown[]) => ({
      lean: vi.fn().mockResolvedValue(docs),
      select: () => ({ lean: vi.fn().mockResolvedValue([]) }),
    });
    (Problem.find as ReturnType<typeof vi.fn>).mockReturnValue(
      leanQuery([problemDoc])
    );
    (Solution.find as ReturnType<typeof vi.fn>).mockReturnValue(
      leanQuery([solutionDoc])
    );
  };

  test("関連する課題・解決策を返すこと", async () => {
    setUpDetails(ids.secondQuestionId, themes.open);
    const { req, res, json } = createReqRes({
      themeId: ids.openThemeId,
      questionId: ids.secondQuestionId,
    });

    await getQuestionDetails(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(200);
    const body = json.mock.calls[0][0];
    expect(body.relatedProblems).toHaveLength(1);
    expect(body.relatedSolutions).toHaveLength(1);
  });
});

describe("トップページ（GET /top-page-data）", () => {
  /** テーマの課題 */
  const openProblem = {
    _id: "650000000000000000000012",
    statement: "避難所の場所が分かりにくいです。",
    themeId: themes.open,
    createdAt: new Date("2026-11-02T09:00:00+09:00"),
  };

  /**
   * DB と同じく、themeId の条件に合う論点を新しい順に返す SharpQuestion.find を用意する
   * 注意: limit を付けた場合だけ件数を絞る（付けずに await した場合は全件を返す）
   */
  const setUpTopPageQuestions = (
    questions: ReturnType<typeof createQuestionDoc>[]
  ) => {
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockImplementation(
      (filter: {
        themeId: { $in: unknown[] };
        status?: { $nin: readonly string[] };
      }) => {
        const matched = questions
          .filter((q) => filter.themeId.$in.map(String).includes(q.themeId))
          .filter(
            (q) =>
              !filter.status ||
              q.status === undefined ||
              !filter.status.$nin.includes(q.status)
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return {
          sort: () =>
            Object.assign(Promise.resolve(matched), {
              limit: (n: number) => Promise.resolve(matched.slice(0, n)),
            }),
        };
      }
    );
  };

  beforeEach(() => {
    (Theme.find as ReturnType<typeof vi.fn>).mockReturnValue({
      sort: () => ({
        limit: vi.fn().mockResolvedValue([themes.open]),
      }),
      select: () => ({
        lean: vi.fn().mockResolvedValue([themes.open]),
      }),
    });
    setUpTopPageQuestions([
      createQuestionDoc(ids.visibleQuestionId, ids.openThemeId),
      createQuestionDoc(ids.secondQuestionId, ids.openThemeId),
    ]);
    // DB と同じく、themeId の条件に合う課題だけを返す
    (Problem.find as ReturnType<typeof vi.fn>).mockImplementation(
      (filter: { themeId: { $in: unknown[] } }) => ({
        sort: () => ({
          limit: () => ({
            populate: vi
              .fn()
              .mockResolvedValue(
                [openProblem].filter((p) =>
                  filter.themeId.$in.map(String).includes(String(p.themeId._id))
                )
              ),
          }),
        }),
      })
    );
    (Solution.find as ReturnType<typeof vi.fn>).mockReturnValue({
      sort: () => ({
        limit: () => ({ populate: vi.fn().mockResolvedValue([]) }),
      }),
    });
  });

  test("公開中のテーマの課題を最新の意見に含めること", async () => {
    const { res, json } = createReqRes({});

    await getTopPageData({} as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
    const body = json.mock.calls[0][0];
    expect(body.latestOpinions.map((o: { text: string }) => o.text)).toEqual([
      "避難所の場所が分かりにくいです。",
    ]);
  });

  test("下書きの論点（issue #272）は最新の論点に含めず、テーマごとの論点の数にも数えないこと", async () => {
    // 前提: 一般テーマに、公開中の論点と下書きの論点がある
    setUpTopPageQuestions([
      createQuestionDoc(ids.visibleQuestionId, ids.openThemeId),
      createQuestionDoc(
        "650000000000000000000103",
        ids.openThemeId,
        new Date("2026-11-04T10:00:00+09:00"),
        "draft"
      ),
    ]);
    const { res, json } = createReqRes({});

    await getTopPageData({} as Request, res as unknown as Response);

    const body = json.mock.calls[0][0];
    expect(body.latestQuestions.map((q: { _id: string }) => q._id)).toEqual([
      ids.visibleQuestionId,
    ]);
    // 論点の数は DB で数えるため、数える条件に下書きを除く条件が入っていることを確かめる
    for (const [condition] of (
      SharpQuestion.countDocuments as ReturnType<typeof vi.fn>
    ).mock.calls) {
      expect(condition.status.$nin).toEqual(
        expect.arrayContaining(["draft", "withdrawn"])
      );
    }
    expect(SharpQuestion.countDocuments).toHaveBeenCalled();
  });

  test("最新の意見が下書きの論点（issue #272）に結び付いていても、その論点の文を出さないこと", async () => {
    // 前提: 一般テーマの課題が、まだ公開していない下書きの論点に強く結び付いている
    const draftLinks = [
      {
        questionId: {
          _id: "650000000000000000000103",
          questionText: "避難所の運営を住民だけに任せるべきだろうか？",
          tagLine: "住民主体の避難所運営",
          status: "draft",
        },
      },
    ];
    (QuestionLink.find as ReturnType<typeof vi.fn>).mockReturnValue(
      Object.assign(Promise.resolve(draftLinks), {
        populate: vi.fn().mockResolvedValue(draftLinks),
      })
    );
    const { res, json } = createReqRes({});

    await getTopPageData({} as Request, res as unknown as Response);

    const body = json.mock.calls[0][0];
    expect(JSON.stringify(body.latestOpinions)).not.toContain(
      "避難所の運営を住民だけに任せるべきだろうか？"
    );
    expect(JSON.stringify(body.latestOpinions)).not.toContain(
      "住民主体の避難所運営"
    );
  });
});

describe("下書きの重要論点（issue #272）", () => {
  /** 管理者がまだ公開していない論点の ID と文 */
  const draftQuestionId = "650000000000000000000103";
  const draftQuestionDoc = () =>
    createQuestionDoc(
      draftQuestionId,
      ids.openThemeId,
      new Date("2026-11-04T10:00:00+09:00"),
      "draft"
    );

  test("論点の一覧では、参加者には下書きの論点を返さないこと", async () => {
    mockThemeFindById(themes.open);
    mockFindSorted(SharpQuestion, [
      draftQuestionDoc(),
      createQuestionDoc(ids.visibleQuestionId, ids.openThemeId),
    ]);
    const { req, res, json } = createReqRes({ themeId: ids.openThemeId });

    await getQuestionsByTheme(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(json.mock.calls[0][0].map((q: { _id: string }) => q._id)).toEqual([
      ids.visibleQuestionId,
    ]);
  });

  test("論点の一覧では、管理者には下書きの論点も返すこと（公開するかを判断するため）", async () => {
    mockThemeFindById(themes.open);
    mockFindSorted(SharpQuestion, [
      draftQuestionDoc(),
      createQuestionDoc(ids.visibleQuestionId, ids.openThemeId),
    ]);
    const { req, res, json } = createReqRes({ themeId: ids.openThemeId });

    await getQuestionsByTheme(
      { ...req, user: { role: "admin" } } as unknown as Request,
      res as unknown as Response
    );

    expect(json.mock.calls[0][0].map((q: { _id: string }) => q._id)).toEqual([
      draftQuestionId,
      ids.visibleQuestionId,
    ]);
  });

  test("論点の詳細では、下書きの論点は存在しない論点と同じく 404 を返すこと", async () => {
    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      draftQuestionDoc()
    );
    mockThemeFindById(themes.open);
    const { req, res } = createReqRes({
      themeId: ids.openThemeId,
      questionId: draftQuestionId,
    });

    await getQuestionDetails(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(404);
  });

  test("テーマ詳細では、下書きの論点を返さないこと", async () => {
    mockThemeFindById(themes.open);
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      draftQuestionDoc(),
      createQuestionDoc(ids.visibleQuestionId, ids.openThemeId),
    ]);
    mockFindSorted(Problem, [problemDoc]);
    mockFindSorted(Solution, [solutionDoc]);
    mockLatestOtherOpinions(null);
    const { req, res, json } = createReqRes({ themeId: ids.openThemeId });

    await getThemeDetail(req as unknown as Request, res as unknown as Response);

    expect(
      json.mock.calls[0][0].keyQuestions.map((q: { _id: string }) => q._id)
    ).toEqual([ids.visibleQuestionId]);
  });
});

describe("取り下げた重要論点（issue #272）", () => {
  /** 管理者が取り下げた論点の ID */
  const withdrawnQuestionId = "650000000000000000000104";
  /** 取り下げた管理者の ID。参加者には返さない */
  const withdrawingAdminId = "650000000000000000000900";

  /** 取り下げた論点のモック（取り下げの記録を持つ） */
  const createWithdrawnQuestionDoc = (questionId: string, themeId: string) => {
    const data = {
      _id: questionId,
      themeId,
      createdAt: new Date("2026-11-03T10:00:00+09:00"),
      status: "withdrawn",
      sourceProblemIds: ["課題ID-1"],
      tagLine: "避難所の住民運営",
      questionText: "避難所の運営を住民だけに任せるべきだろうか？",
      withdrawal: {
        reason: "ほかの論点と内容が重なっているため",
        withdrawnAt: new Date("2026-12-01T10:00:00+09:00"),
        withdrawnBy: withdrawingAdminId,
      },
    };
    return { ...data, toObject: () => data };
  };

  /** テーマ詳細を、取り下げた論点の表示の設定を指定して取得する */
  const fetchThemeDetail = async (theme: object, themeId: string) => {
    mockThemeFindById(theme);
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      createQuestionDoc(ids.visibleQuestionId, themeId),
      createWithdrawnQuestionDoc(withdrawnQuestionId, themeId),
    ]);
    mockFindSorted(Problem, [problemDoc]);
    mockFindSorted(Solution, [solutionDoc]);
    mockLatestOtherOpinions(null);
    const { req, res, json } = createReqRes({ themeId });
    await getThemeDetail(req as unknown as Request, res as unknown as Response);
    return json.mock.calls[0][0];
  };

  test("テーマ詳細では、取り下げた論点を重要論点に含めず、論点の文・理由・日付を別に返すこと", async () => {
    const body = await fetchThemeDetail(themes.open, ids.openThemeId);

    expect(body.keyQuestions.map((q: { _id: string }) => q._id)).toEqual([
      ids.visibleQuestionId,
    ]);
    expect(body.withdrawnQuestions).toEqual([
      {
        _id: withdrawnQuestionId,
        tagLine: "避難所の住民運営",
        questionText: "避難所の運営を住民だけに任せるべきだろうか？",
        withdrawal: {
          reason: "ほかの論点と内容が重なっているため",
          withdrawnAt: new Date("2026-12-01T10:00:00+09:00"),
        },
      },
    ]);
    // 取り下げた管理者は参加者に返さない
    expect(JSON.stringify(body)).not.toContain(withdrawingAdminId);
  });

  test("取り下げた論点を見せない設定のテーマでは、取り下げた論点を返さないこと", async () => {
    const body = await fetchThemeDetail(
      { ...themes.open, showWithdrawnQuestions: false },
      ids.openThemeId
    );

    expect(body.withdrawnQuestions).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(
      "避難所の運営を住民だけに任せるべきだろうか？"
    );
  });

  /** 取り下げた論点の詳細を、取り下げた論点の表示の設定を指定して取得する */
  const fetchWithdrawnDetails = async (theme: object) => {
    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createWithdrawnQuestionDoc(withdrawnQuestionId, ids.openThemeId)
    );
    mockThemeFindById(theme);
    const leanQuery = (docs: unknown[]) => ({
      lean: vi.fn().mockResolvedValue(docs),
      select: () => ({ lean: vi.fn().mockResolvedValue([]) }),
    });
    (Problem.find as ReturnType<typeof vi.fn>).mockReturnValue(
      leanQuery([problemDoc])
    );
    (Solution.find as ReturnType<typeof vi.fn>).mockReturnValue(
      leanQuery([solutionDoc])
    );
    const { req, res, json } = createReqRes({
      themeId: ids.openThemeId,
      questionId: withdrawnQuestionId,
    });
    await getQuestionDetails(
      req as unknown as Request,
      res as unknown as Response
    );
    return { res, body: json.mock.calls[0][0] };
  };

  test("論点の詳細では、取り下げた論点を、取り下げの理由と日付を付けて返すこと（読むだけのページのため）", async () => {
    const { res, body } = await fetchWithdrawnDetails(themes.open);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(body.question.status).toBe("withdrawn");
    expect(body.question.withdrawal).toEqual({
      reason: "ほかの論点と内容が重なっているため",
      withdrawnAt: new Date("2026-12-01T10:00:00+09:00"),
    });
    expect(JSON.stringify(body)).not.toContain(withdrawingAdminId);
  });

  test("取り下げた論点を見せない設定のテーマでは、論点の詳細は 404 を返すこと", async () => {
    const { res } = await fetchWithdrawnDetails({
      ...themes.open,
      showWithdrawnQuestions: false,
    });

    expect(res.status).toHaveBeenCalledWith(404);
  });
});
