/**
 * 「その他の意見」の生成（otherOpinionsGenerator）のテスト
 *
 * 目的: issue #147 の「重要論点に拾われなかった意見を、テーマごとにまとめる」生成を検証する。
 *       - 材料は、公開中の重要論点のどれにも relevanceScore 0.8 以上でリンクされていない課題と解決策
 *         （リンクがない意見・弱いリンクしかない意見）。書き手が分からない課題（インポート由来）も入れる
 *       - LLM が返したグループのうち、材料にある課題を含むものを保存する。
 *         材料にない ID と、前のグループに入った課題は除く
 * 前提: Mongoose モデル・LLM 呼び出しはモックする。
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

const ids = vi.hoisted(() => ({
  themeId: "650000000000000000000002", // 職場の働き方のテーマ
  missingThemeId: "650000000000000000000009", // 見つからないテーマ
  meetingsQuestionId: "650000000000000000000101", // 会議の論点
  nightDutyQuestionId: "650000000000000000000102", // 夜間対応の論点
}));

/** find(...).select(...).lean()・find(...).lean()・findById(...).select(...).lean() に対応するクエリのモック */
const queryReturning = vi.hoisted(() => (result: unknown) => {
  const lean = vi.fn().mockResolvedValue(result);
  return { lean, select: () => ({ lean }) };
});

vi.mock("../models/Theme.js", () => ({ default: { findById: vi.fn() } }));
vi.mock("../models/SharpQuestion.js", () => ({ default: { find: vi.fn() } }));
vi.mock("../models/QuestionLink.js", () => ({ default: { find: vi.fn() } }));
vi.mock("../models/Problem.js", () => ({ default: { find: vi.fn() } }));
vi.mock("../models/Solution.js", () => ({ default: { find: vi.fn() } }));

const saveSpy = vi.hoisted(() => vi.fn());
vi.mock("../models/OtherOpinions.js", () => {
  const Model = vi.fn(
    class {
      save = saveSpy;
      constructor(doc: object) {
        Object.assign(this, doc);
      }
    }
  );
  return {
    default: Object.assign(Model, {
      findOne: vi.fn(() => ({ sort: () => Promise.resolve(null) })),
    }),
  };
});
vi.mock("../services/llmService.js", () => ({ callLLM: vi.fn() }));
// 接続先の段のモデル。既定は、OpenRouter で段のモデルを登録していない状態（ステージの既定モデルを返す。Issue #552）
vi.mock("../services/llmConnectionService.js", () => ({
  resolveTierModel: vi.fn(
    async (_tier: string, openRouterDefault: string) => openRouterDefault
  ),
}));

import OtherOpinions from "../models/OtherOpinions.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import { resolveTierModel } from "../services/llmConnectionService.js";
import { callLLM } from "../services/llmService.js";
import { generateOtherOpinions } from "../workers/otherOpinionsGenerator.js";

/** テーマの課題（書き手の userId と、論点へのリンク） */
const problems = {
  // 会議の論点に強くリンクされている（材料に入らない）
  meetings: {
    _id: "課題-会議",
    statement: "会議が多く、集中して作業する時間がほとんど取れていません。",
    userId: "user-sato",
  },
  // 会議の論点に弱くしかリンクされていない（材料に入る）
  bossStyle: {
    _id: "課題-上司",
    statement: "上司によって指示の出し方が違い、相談しにくいと感じています。",
    userId: "user-suzuki",
  },
  // 夜間対応の論点に強くリンクされている（材料に入らない）
  nightDuty: {
    _id: "課題-夜間",
    statement: "夜間の障害対応に手当が出ず、善意に頼った運用になっています。",
    userId: "user-takahashi",
  },
  // どの論点にもリンクされていない（材料に入る）
  remoteWork: {
    _id: "課題-在宅",
    statement: "在宅勤務の許可の出し方が部署ごとに違い、不公平に感じます。",
    userId: "user-tanaka",
  },
  overtime: {
    _id: "課題-残業",
    statement: "残業を申告しづらい雰囲気があり、実際より少なく申告しています。",
    userId: "user-ito",
  },
  systems: {
    _id: "課題-システム",
    statement: "業務システムがばらばらで、同じ内容を何度も入力しています。",
    userId: "user-watanabe",
  },
  // インポートした課題（書き手が分からない）
  imported: {
    _id: "課題-インポート",
    statement: "契約書が紙で回っていて、承認までに時間がかかっています。",
    userId: null,
  },
};
type ProblemFixture = (typeof problems)[keyof typeof problems];

/** テーマの解決策 */
const solutions = {
  // 会議の論点に強くリンクされている（材料に入らない）
  shorterMeetings: {
    _id: "解決策-会議",
    statement: "定例の会議を30分に短くする。",
  },
  // どの論点にもリンクされていない賛否（材料に入る）
  keepRemote: {
    _id: "解決策-在宅継続",
    statement: "在宅勤務の制度は、廃止せずに続ける。",
  },
};

/** 論点に強くリンクされていない課題（材料） */
const uncoveredProblems = [
  problems.bossStyle,
  problems.remoteWork,
  problems.overtime,
  problems.systems,
  problems.imported,
];

/**
 * テーマのデータを用意する
 *
 * @param themeProblems - テーマの課題（既定はすべて）
 * @param themeSolutions - テーマの解決策（既定は無し）
 */
const setUpTheme = (
  themeProblems: ProblemFixture[] = Object.values(problems),
  themeSolutions: { _id: string; statement: string }[] = []
) => {
  vi.mocked(Solution.find).mockReturnValue(
    queryReturning(themeSolutions) as never
  );
  vi.mocked(Theme.findById).mockReturnValue(
    queryReturning({ _id: ids.themeId }) as never
  );
  const questions = [
    { _id: ids.meetingsQuestionId, themeId: ids.themeId },
    { _id: ids.nightDutyQuestionId, themeId: ids.themeId },
  ];
  vi.mocked(SharpQuestion.find).mockReturnValue(
    queryReturning(questions) as never
  );
  vi.mocked(QuestionLink.find).mockImplementation(((filter: {
    questionId: { $in: string[] };
  }) => {
    const allLinks = [
      {
        questionId: ids.meetingsQuestionId,
        linkedItemType: "problem",
        linkedItemId: problems.meetings._id,
        relevanceScore: 0.9,
      },
      {
        questionId: ids.meetingsQuestionId,
        linkedItemType: "problem",
        linkedItemId: problems.bossStyle._id,
        relevanceScore: 0.5,
      },
      {
        questionId: ids.nightDutyQuestionId,
        linkedItemType: "problem",
        linkedItemId: problems.nightDuty._id,
        relevanceScore: 0.9,
      },
      {
        questionId: ids.meetingsQuestionId,
        linkedItemType: "solution",
        linkedItemId: solutions.shorterMeetings._id,
        relevanceScore: 0.9,
      },
    ];
    // 問い合わせた論点のリンクだけを返す
    const queried = filter.questionId.$in.map(String);
    return queryReturning(
      allLinks.filter((link) => queried.includes(link.questionId))
    );
  }) as never);
  vi.mocked(Problem.find).mockReturnValue(
    queryReturning(
      themeProblems.map((p) => ({
        _id: p._id,
        statement: p.statement,
        sourceType: p.userId === null ? "import" : "chat",
        sourceOriginId: `thread-of-${p._id}`,
      }))
    ) as never
  );
};

/** LLM に渡したプロンプト（全メッセージ）を返す */
const promptOfCall = (callIndex: number): string =>
  vi
    .mocked(callLLM)
    .mock.calls[callIndex][0].map((m) => m.content)
    .join("\n");

/** 保存した「その他の意見」の内容 */
interface SavedOtherOpinions {
  themeId: string;
  groups: { summary: string; problemIds: string[]; solutionIds: string[] }[];
  version: number;
}

/** 保存した「その他の意見」の内容を返す（1回だけ保存したことも確かめる） */
const savedDocument = (): SavedOtherOpinions => {
  expect(saveSpy).toHaveBeenCalledTimes(1);
  return vi.mocked(OtherOpinions).mock.calls[0][0] as SavedOtherOpinions;
};

/** 働き方の課題をまとめたグループ */
const workStyleGroup = {
  summary:
    "働き方のルールや運用が人や部署によって違い、不公平さや相談のしにくさにつながっているという意見です。",
  memberIds: [
    problems.bossStyle._id,
    problems.remoteWork._id,
    problems.overtime._id,
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("generateOtherOpinions の材料", () => {
  test("論点に強くリンクされた課題は渡さず、それ以外の課題（インポートした課題を含む）を LLM に渡すこと", async () => {
    setUpTheme();
    vi.mocked(callLLM).mockResolvedValue({ groups: [workStyleGroup] });

    await generateOtherOpinions(ids.themeId);

    const prompt = promptOfCall(0);
    expect(prompt).not.toContain(problems.meetings.statement);
    expect(prompt).not.toContain(problems.nightDuty.statement);
    // 弱いリンクしかない課題・リンクがない課題・インポートした課題は渡す
    for (const problem of uncoveredProblems) {
      expect(prompt).toContain(problem.statement);
    }
  });

  test("論点に強くリンクされていない解決策も LLM に渡し、課題と分けて記録すること", async () => {
    setUpTheme([problems.remoteWork], Object.values(solutions));
    vi.mocked(callLLM).mockResolvedValue({
      groups: [
        {
          summary: "在宅勤務を、公平な形で続けてほしいという意見です。",
          memberIds: [solutions.keepRemote._id, problems.remoteWork._id],
        },
      ],
    });

    await generateOtherOpinions(ids.themeId);

    const [, user] = vi.mocked(callLLM).mock.calls[0][0];
    expect(JSON.parse(String(user.content)).opinions).toEqual([
      {
        id: problems.remoteWork._id,
        kind: "課題",
        text: problems.remoteWork.statement,
      },
      {
        id: solutions.keepRemote._id,
        kind: "解決策",
        text: solutions.keepRemote.statement,
      },
    ]);
    expect(savedDocument().groups).toEqual([
      {
        summary: "在宅勤務を、公平な形で続けてほしいという意見です。",
        problemIds: [problems.remoteWork._id],
        solutionIds: [solutions.keepRemote._id],
      },
    ]);
  });

  test("材料の課題も解決策も無ければ、LLM を呼ばずに、グループのない版を保存すること", async () => {
    setUpTheme(
      [problems.meetings, problems.nightDuty],
      [solutions.shorterMeetings]
    );

    await generateOtherOpinions(ids.themeId);

    expect(callLLM).not.toHaveBeenCalled();
    expect(savedDocument().groups).toEqual([]);
  });
});

describe("generateOtherOpinions の材料と下書きの重要論点（issue #272）", () => {
  test("下書きの論点にだけ強くリンクされた課題は、参加者に見える論点で扱われていないため LLM に渡すこと", async () => {
    // 前提: 会議の課題が強くリンクされた論点は、管理者がまだ公開していない下書き
    setUpTheme();
    vi.mocked(SharpQuestion.find).mockReturnValue(
      queryReturning([
        {
          _id: ids.meetingsQuestionId,
          themeId: ids.themeId,
          status: "draft",
        },
        { _id: ids.nightDutyQuestionId, themeId: ids.themeId },
      ]) as never
    );
    vi.mocked(callLLM).mockResolvedValue({ groups: [workStyleGroup] });

    await generateOtherOpinions(ids.themeId);

    expect(promptOfCall(0)).toContain(problems.meetings.statement);
  });
});

describe("generateOtherOpinions のモデル", () => {
  test("レポート生成ステージと同じ既定モデル（Gemini 3.8 Flash）で LLM を呼ぶこと", async () => {
    // 前提: issue #268 の検証で、重い生成処理の既定モデルを Gemini 3.8 Flash に見直した
    setUpTheme();
    vi.mocked(callLLM).mockResolvedValue({ groups: [workStyleGroup] });

    await generateOtherOpinions(ids.themeId);

    const [, , model] = vi.mocked(callLLM).mock.calls[0];
    expect(model).toBe("google/gemini-3.8-flash");
  });

  test("標準の段にモデルを登録していれば、そのモデルで LLM を呼ぶこと（Issue #552）", async () => {
    // 前提: OpenRouter 以外の接続先で、標準の段にモデルを登録している
    vi.mocked(resolveTierModel).mockImplementationOnce(
      async (tier) => `${tier} の段のモデル`
    );
    setUpTheme();
    vi.mocked(callLLM).mockResolvedValue({ groups: [workStyleGroup] });

    await generateOtherOpinions(ids.themeId);

    const [, , model] = vi.mocked(callLLM).mock.calls[0];
    expect(model).toBe("standard の段のモデル");
  });
});

describe("generateOtherOpinions の保存", () => {
  test("材料にある課題のグループを保存すること（1件だけのグループも保存する）", async () => {
    setUpTheme();
    vi.mocked(callLLM).mockResolvedValue({
      groups: [
        {
          summary: "契約や承認の手続きに時間がかかるという意見です。",
          memberIds: [problems.imported._id],
        },
      ],
    });

    await generateOtherOpinions(ids.themeId);

    expect(savedDocument().groups).toEqual([
      {
        summary: "契約や承認の手続きに時間がかかるという意見です。",
        problemIds: [problems.imported._id],
        solutionIds: [],
      },
    ]);
  });

  test("材料にない ID を除き、前のグループに入った課題しかないグループは保存しないこと", async () => {
    setUpTheme();
    vi.mocked(callLLM).mockResolvedValue({
      groups: [
        workStyleGroup,
        {
          // 前提: 働き方の課題は前のグループに入っており、会議の課題と架空の ID は材料にない
          summary: "働き方に関する意見です。",
          memberIds: [
            ...workStyleGroup.memberIds,
            problems.meetings._id,
            "存在しない課題",
          ],
        },
        {
          // 前提: 残業の課題は前のグループにも入っている。要約の材料なので、記録には残す（Issue #512）
          summary: "業務システムに関する意見です。",
          memberIds: [problems.overtime._id, problems.systems._id],
        },
      ],
    });

    await generateOtherOpinions(ids.themeId);

    expect(savedDocument().groups).toEqual([
      {
        summary: workStyleGroup.summary,
        problemIds: workStyleGroup.memberIds,
        solutionIds: [],
      },
      {
        summary: "業務システムに関する意見です。",
        problemIds: [problems.overtime._id, problems.systems._id],
        solutionIds: [],
      },
    ]);
  });

  test("前の版があれば、版の番号を1つ進めて保存すること", async () => {
    setUpTheme();
    vi.mocked(OtherOpinions.findOne).mockReturnValue({
      sort: () => Promise.resolve({ version: 2 }),
    } as never);
    vi.mocked(callLLM).mockResolvedValue({ groups: [] });

    await generateOtherOpinions(ids.themeId);

    expect(savedDocument().version).toBe(3);
  });
});

describe("generateOtherOpinions の失敗", () => {
  test("LLM の出力が想定の形でなければ、保存せずにエラーを投げること", async () => {
    setUpTheme();
    vi.mocked(callLLM).mockResolvedValue({ summaries: ["形式が違う出力"] });

    await expect(generateOtherOpinions(ids.themeId)).rejects.toThrow();
    expect(saveSpy).not.toHaveBeenCalled();
  });

  test("テーマが見つからなければ、LLM を呼ばずにエラーを投げること", async () => {
    vi.mocked(Theme.findById).mockReturnValue(queryReturning(null) as never);

    await expect(generateOtherOpinions(ids.missingThemeId)).rejects.toThrow();
    expect(callLLM).not.toHaveBeenCalled();
  });
});
