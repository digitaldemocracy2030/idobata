/**
 * 重要論点の公開・破棄・取り下げ API と、下書き・取り下げた論点での生成の制限のテスト（issue #272・#293・#593）
 *
 * 目的: 会を開く人が、論点を選んで公開・追加・取り下げできることを検証する。
 *       - 下書きを1件だけ公開・破棄でき、公開中の論点を理由とともに1件だけ取り下げられる
 *       - 下書きをまとめて公開するときは、公開中の論点（状態を持たない既存の論点を含む）を、残す（add）か、
 *         同じ理由でまとめて取り下げる（replace）かを選ぶ。取り下げる論点があるときは、理由が必須
 *       - 古いセットを取り下げてから新しいセットを公開する。公開に失敗しても下書きが残り、やり直せる
 *       - 下書きのセットはまとめて破棄でき、ひもづくレポート類・「気になる」も消える（参加者の会話は残す）
 *       - 作り直し・公開・破棄のいずれかが進行中なら、409 で断る
 *       - 下書きと取り下げた論点では、レポート類（論点まとめ・イラストまとめ・市民意見レポート等）を生成できない
 *       - 管理者でなければ操作できない
 * 対象: POST /api/themes/:themeId/questions/drafts/publish
 *       DELETE /api/themes/:themeId/questions/drafts
 *       POST /api/themes/:themeId/questions/:questionId/publish・withdraw
 *       DELETE /api/themes/:themeId/questions/:questionId
 *       POST /api/themes/:themeId/questions/:questionId/generate-*
 * 前提: 実際の Express ルーター（themeQuestionRoutes）と、論点のセットのサービスを使う。
 *       重要論点とテーマのモデルは、メモリ上のデータを条件で検索・更新・削除する簡易版に置き換える。
 *       ほかの Mongoose モデル・JWT の検証はモックする。
 *       レポート類の生成を始めるコントローラーはモックし、到達したかどうかだけを見る。
 */
import express from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

const fixtures = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  otherThemeId: "650000000000000000000002",
  draftQuestionId: "650000000000000000000011",
  secondDraftQuestionId: "650000000000000000000012",
  publishedQuestionId: "650000000000000000000013",
  legacyQuestionId: "650000000000000000000014",
  withdrawnQuestionId: "650000000000000000000015",
  otherThemeDraftId: "650000000000000000000016",
  otherThemePublishedId: "650000000000000000000017",
  adminToken: "admin-token-of-hr-manager",
  adminUserId: "650000000000000000000100",
}));

/** メモリ上の重要論点とテーマ（テストごとに作り直す） */
type StoredQuestion = {
  _id: string;
  themeId: string;
  questionText: string;
  status?: "draft" | "published" | "withdrawn";
  deletionStartedAt?: Date;
  withdrawal?: { reason: string; withdrawnAt: Date; withdrawnBy: unknown };
};
type StoredTheme = {
  _id: string;
  status: string;
  questionSetLockedAt?: Date | null;
};
const store = vi.hoisted(() => ({
  questions: [] as StoredQuestion[],
  theme: null as StoredTheme | null,
}));

/**
 * 検索条件に文書が当てはまるかを判定する
 * （このテストで使う、値の一致・null（未設定を含む）・$in・$nin・$exists・$lt・$or だけに対応）
 */
const matches = vi.hoisted(() => {
  const matchesCondition = (
    doc: Record<string, unknown>,
    condition: Record<string, unknown>
  ): boolean =>
    Object.entries(condition).every(([key, expected]) => {
      if (key === "$or") {
        return (expected as Record<string, unknown>[]).some((sub) =>
          matchesCondition(doc, sub)
        );
      }
      const actual = doc[key];
      if (expected === null) {
        return actual === null || actual === undefined;
      }
      if (expected instanceof Date) {
        return (
          actual instanceof Date && actual.getTime() === expected.getTime()
        );
      }
      if (typeof expected === "object") {
        const operators = expected as Record<string, unknown>;
        if ("$in" in operators) {
          return (operators.$in as unknown[])
            .map(String)
            .includes(String(actual));
        }
        if ("$nin" in operators) {
          return !(operators.$nin as unknown[])
            .map(String)
            .includes(String(actual));
        }
        if ("$exists" in operators) {
          return (actual !== undefined) === operators.$exists;
        }
        if ("$lt" in operators) {
          return (
            actual instanceof Date &&
            actual.getTime() < (operators.$lt as Date).getTime()
          );
        }
      }
      return String(actual) === String(expected);
    });
  return matchesCondition;
});

/**
 * Mongoose のクエリを模したオブジェクトを返す。
 * そのまま await しても、select().lean() を連鎖させても、同じ値が得られる。
 */
const queryResolvingTo = vi.hoisted(() => (value: unknown) => {
  const query = {
    select: () => query,
    lean: () => query,
    // biome-ignore lint/suspicious/noThenProperty: Mongoose のクエリは thenable なので再現する
    then: (resolve: (value: unknown) => unknown) => resolve(value),
  };
  return query;
});

/** 条件に当てはまる論点をすべて更新する（SharpQuestion.updateMany の簡易版） */
const updateStoredQuestions = vi.hoisted(
  () =>
    async (
      condition: Record<string, unknown>,
      update: { $set: Partial<StoredQuestion> }
    ) => {
      const targets = store.questions.filter((q) => matches(q, condition));
      for (const question of targets) Object.assign(question, update.$set);
      return { matchedCount: targets.length, modifiedCount: targets.length };
    }
);

vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    find: vi.fn((condition: Record<string, unknown>) =>
      queryResolvingTo(
        store.questions.filter((question) => matches(question, condition))
      )
    ),
    findOne: vi.fn((condition: Record<string, unknown>) =>
      queryResolvingTo(
        store.questions.find((question) => matches(question, condition)) ?? null
      )
    ),
    findById: vi.fn((id: string) =>
      queryResolvingTo(
        store.questions.find((question) => question._id === id) ?? null
      )
    ),
    updateOne: vi.fn(
      async (
        condition: Record<string, unknown>,
        update: { $set: Partial<StoredQuestion> }
      ) => {
        const question = store.questions.find((q) => matches(q, condition));
        if (question) Object.assign(question, update.$set);
        return { matchedCount: question ? 1 : 0 };
      }
    ),
    updateMany: vi.fn(updateStoredQuestions),
    deleteOne: vi.fn(async (condition: Record<string, unknown>) => {
      const before = store.questions.length;
      store.questions = store.questions.filter((q) => !matches(q, condition));
      return { deletedCount: before - store.questions.length };
    }),
  },
}));

vi.mock("../models/Theme.js", () => ({
  default: {
    findById: vi.fn(() => queryResolvingTo(store.theme)),
    exists: vi.fn((condition: Record<string, unknown>) =>
      queryResolvingTo(
        store.theme && matches(store.theme, condition)
          ? { _id: store.theme._id }
          : null
      )
    ),
    updateOne: vi.fn(
      async (
        condition: Record<string, unknown>,
        update: { $set: Partial<StoredTheme> }
      ) => {
        const theme =
          store.theme && matches(store.theme, condition) ? store.theme : null;
        if (theme) Object.assign(theme, update.$set);
        return { matchedCount: theme ? 1 : 0 };
      }
    ),
  },
}));

/** deleteMany を持つモデルのモックを作る */
const deletableModelMock = vi.hoisted(() => () => ({
  deleteMany: vi.fn().mockResolvedValue({ deletedCount: 1 }),
}));
vi.mock("../models/QuestionLink.js", () => ({ default: deletableModelMock() }));
vi.mock("../models/ReportExample.js", () => ({
  default: deletableModelMock(),
}));
vi.mock("../models/DebateAnalysis.js", () => ({
  default: deletableModelMock(),
}));
vi.mock("../models/DigestDraft.js", () => ({ default: deletableModelMock() }));
vi.mock("../models/PolicyDraft.js", () => ({ default: deletableModelMock() }));
vi.mock("../models/QuestionVisualReport.js", () => ({
  default: deletableModelMock(),
}));
vi.mock("../models/Like.js", () => ({ default: deletableModelMock() }));
vi.mock("../models/ChatThread.js", () => ({ default: deletableModelMock() }));

// 論点の生成（LLM を使う）は、このテストでは呼ばない
vi.mock("../workers/questionGenerator.js", () => ({
  generateSharpQuestions: vi.fn(),
}));

// レポート類の生成を始めるコントローラーは、到達したことだけを返すモックにする
const respondAccepted = vi.hoisted(
  () => () =>
    vi.fn((_req, res) => {
      res.status(202).json({ message: "生成を開始しました" });
    })
);
vi.mock("../controllers/questionController.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../controllers/questionController.js")
  >()),
  triggerVisualReportGeneration: respondAccepted(),
  triggerReportGeneration: respondAccepted(),
  triggerDebateAnalysisGeneration: respondAccepted(),
}));

vi.mock("../services/auth/authService.js", () => ({
  default: {
    verifyToken: vi.fn((token: string) => {
      if (token === fixtures.adminToken) return { id: fixtures.adminUserId };
      throw new Error("トークンが無効です");
    }),
  },
}));
vi.mock("../models/AdminUser.js", () => ({
  default: {
    findById: vi.fn(async () => ({
      _id: fixtures.adminUserId,
      email: "admin@example.com",
      role: "admin",
    })),
  },
}));

import { triggerReportGeneration } from "../controllers/questionController.js";
import ChatThread from "../models/ChatThread.js";
import Like from "../models/Like.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import themeQuestionRoutes from "../routes/themeQuestionRoutes.js";

const app = express();
app.use("/api/themes/:themeId/questions", themeQuestionRoutes);

/** 論点の API のパスを返す */
const questionPath = (themeId: string, questionId: string, suffix = "") =>
  `/api/themes/${themeId}/questions/${questionId}${suffix}`;

/** 下書きのまとめての公開を、管理者として呼ぶ（省略時は、公開中の論点を取り下げて入れ替える） */
const publishDrafts = async (body: Record<string, unknown> = {}) =>
  request(await listenOnLoopback(app))
    .post(`/api/themes/${fixtures.themeId}/questions/drafts/publish`)
    .set("Authorization", `Bearer ${fixtures.adminToken}`)
    .send({ mode: "replace", ...body });

/** 論点1件の操作の種類と、対象の状態 */
type SingleOperation = "publish" | "discard" | "withdraw";

/** 論点1件の公開・破棄・取り下げを呼ぶ（token が null ならログインしていない利用者として呼ぶ） */
const operateQuestion = async (
  operation: SingleOperation,
  questionId: string,
  {
    body = {},
    themeId = fixtures.themeId,
    token = fixtures.adminToken as string | null,
  } = {}
) => {
  const agent = request(await listenOnLoopback(app));
  const call =
    operation === "discard"
      ? agent.delete(questionPath(themeId, questionId))
      : agent.post(questionPath(themeId, questionId, `/${operation}`));
  if (token !== null) call.set("Authorization", `Bearer ${token}`);
  return call.send(body);
};

/** 下書きのセットのまとめての破棄を、管理者として呼ぶ */
const discardDrafts = async () =>
  request(await listenOnLoopback(app))
    .delete(`/api/themes/${fixtures.themeId}/questions/drafts`)
    .set("Authorization", `Bearer ${fixtures.adminToken}`);

/** メモリ上の論点を ID で探す */
const storedQuestion = (questionId: string) =>
  store.questions.find((question) => question._id === questionId);

/** メモリ上の論点の、ID と状態の一覧（状態を持たない論点は undefined） */
const statusById = () =>
  Object.fromEntries(
    store.questions.map((question) => [question._id, question.status])
  );

const reason = "論点を作り直したため";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(SharpQuestion.updateMany).mockImplementation(
    updateStoredQuestions as never
  );
  // 前提: テーマには、作り直した下書きが2件と、前のセット（公開中1件・状態を持たない既存の論点1件）、
  //       以前に取り下げた論点が1件ある。別のテーマにも下書きと公開中の論点がある。操作は進行中ではない
  store.theme = {
    _id: fixtures.themeId,
    status: "active",
    questionSetLockedAt: null,
  };
  store.questions = [
    {
      _id: fixtures.draftQuestionId,
      themeId: fixtures.themeId,
      questionText: "在宅勤務と出社をどう両立させればよいだろうか？",
      status: "draft",
    },
    {
      _id: fixtures.secondDraftQuestionId,
      themeId: fixtures.themeId,
      questionText: "評価の基準を、働く場所によらず公平にするには？",
      status: "draft",
    },
    {
      _id: fixtures.publishedQuestionId,
      themeId: fixtures.themeId,
      questionText: "評価への納得感を高めるにはどうすればよいだろうか？",
      status: "published",
    },
    {
      _id: fixtures.legacyQuestionId,
      themeId: fixtures.themeId,
      questionText:
        "部署をまたいだ相談をしやすくするにはどうすればよいだろうか？",
    },
    {
      _id: fixtures.withdrawnQuestionId,
      themeId: fixtures.themeId,
      questionText: "評価面談を廃止するべきだろうか？",
      status: "withdrawn",
      withdrawal: {
        reason: "同じ内容の論点が別にあるため",
        withdrawnAt: new Date("2026-12-01T10:00:00+09:00"),
        withdrawnBy: fixtures.adminUserId,
      },
    },
    {
      _id: fixtures.otherThemeDraftId,
      themeId: fixtures.otherThemeId,
      questionText:
        "社員食堂をもっと使いやすくするにはどうすればよいだろうか？",
      status: "draft",
    },
    {
      _id: fixtures.otherThemePublishedId,
      themeId: fixtures.otherThemeId,
      questionText: "通勤の負担を減らすにはどうすればよいだろうか？",
      status: "published",
    },
  ];
});

describe("POST /api/themes/:themeId/questions/drafts/publish（issue #293）", () => {
  test("下書きのセットをすべて公開し、公開中のセット（状態を持たない既存の論点を含む）を同じ理由ですべて取り下げる", async () => {
    const response = await publishDrafts({ withdrawalReason: `  ${reason}  ` });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      publishedCount: 2,
      withdrawnCount: 2,
    });
    expect(statusById()).toEqual({
      [fixtures.draftQuestionId]: "published",
      [fixtures.secondDraftQuestionId]: "published",
      [fixtures.publishedQuestionId]: "withdrawn",
      [fixtures.legacyQuestionId]: "withdrawn",
      // 以前に取り下げた論点と、別のテーマの論点は変わらない
      [fixtures.withdrawnQuestionId]: "withdrawn",
      [fixtures.otherThemeDraftId]: "draft",
      [fixtures.otherThemePublishedId]: "published",
    });
    // 取り下げた2件には、前後の空白を除いた理由と、操作した管理者を記録する
    for (const questionId of [
      fixtures.publishedQuestionId,
      fixtures.legacyQuestionId,
    ]) {
      const withdrawal = storedQuestion(questionId)?.withdrawal;
      expect(withdrawal?.reason).toBe(reason);
      expect(String(withdrawal?.withdrawnBy)).toBe(fixtures.adminUserId);
      expect(withdrawal?.withdrawnAt).toBeInstanceOf(Date);
    }
    // 以前に取り下げた論点の記録は書き換えない
    expect(
      storedQuestion(fixtures.withdrawnQuestionId)?.withdrawal?.reason
    ).toBe("同じ内容の論点が別にあるため");
  });

  test("公開中の論点が無ければ（最初の公開）、理由なしで下書きのセットを公開する", async () => {
    store.questions = store.questions.filter(
      (question) =>
        question._id !== fixtures.publishedQuestionId &&
        question._id !== fixtures.legacyQuestionId
    );

    const response = await publishDrafts();

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      publishedCount: 2,
      withdrawnCount: 0,
    });
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("published");
  });

  test("公開中の論点があるのに理由が無ければ 400 を返し、何も変えない", async () => {
    const before = statusById();

    const response = await publishDrafts();

    expect(response.status).toBe(400);
    expect(statusById()).toEqual(before);
  });

  test.each([
    ["空白だけ", "   "],
    ["501文字", "あ".repeat(501)],
    ["文字列でない", 3],
  ])("理由が%sなら 400 を返し、何も変えない", async (_label, invalidReason) => {
    const before = statusById();

    const response = await publishDrafts({ withdrawalReason: invalidReason });

    expect(response.status).toBe(400);
    expect(statusById()).toEqual(before);
  });

  test("下書きが無ければ 409 を返し、公開中の論点を取り下げない", async () => {
    store.questions = store.questions.filter(
      (question) => question.status !== "draft"
    );

    const response = await publishDrafts({ withdrawalReason: reason });

    expect(response.status).toBe(409);
    expect(storedQuestion(fixtures.publishedQuestionId)?.status).toBe(
      "published"
    );
  });

  test("削除の途中の下書きは公開しない", async () => {
    // 前提: 以前の破棄が途中で止まり、削除の印が付いたままの下書きがある
    const draft = storedQuestion(fixtures.secondDraftQuestionId);
    if (draft) draft.deletionStartedAt = new Date("2026-12-10T10:00:00+09:00");

    const response = await publishDrafts({ withdrawalReason: reason });

    expect(response.status).toBe(200);
    expect(response.body.publishedCount).toBe(1);
    expect(storedQuestion(fixtures.secondDraftQuestionId)?.status).toBe(
      "draft"
    );
  });

  test("作り直しなどの操作が進行中なら 409 を返し、何も変えない", async () => {
    // 前提: 1分前に作り直しが始まっている
    if (store.theme) {
      store.theme.questionSetLockedAt = new Date(Date.now() - 60 * 1000);
    }
    const before = statusById();

    const response = await publishDrafts({ withdrawalReason: reason });

    expect(response.status).toBe(409);
    expect(statusById()).toEqual(before);
  });

  test("公開が終わったら、操作中の印を外す", async () => {
    await publishDrafts({ withdrawalReason: reason });

    expect(store.theme?.questionSetLockedAt).toBeNull();
  });

  test("取り下げた後の公開に失敗したら 500 を返し、もう一度実行すれば下書きのセットを公開できる", async () => {
    // 前提: 1回目は、下書きを公開する更新だけが DB の障害で失敗する
    vi.mocked(SharpQuestion.updateMany).mockImplementation(((
      condition: Record<string, unknown>,
      update: { $set: Partial<StoredQuestion> }
    ) =>
      update.$set.status === "published"
        ? Promise.reject(new Error("DB への接続が切れました"))
        : updateStoredQuestions(condition, update)) as never);

    const failed = await publishDrafts({ withdrawalReason: reason });

    // 検証: 古いセットは取り下げ済み、下書きは残る。操作中の印は外れる
    expect(failed.status).toBe(500);
    expect(storedQuestion(fixtures.publishedQuestionId)?.status).toBe(
      "withdrawn"
    );
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("draft");
    expect(store.theme?.questionSetLockedAt).toBeNull();

    // 2回目: 公開中の論点はもう無いため、理由なしでも公開できる
    vi.mocked(SharpQuestion.updateMany).mockImplementation(
      updateStoredQuestions as never
    );
    const retried = await publishDrafts();

    expect(retried.status).toBe(200);
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("published");
    expect(storedQuestion(fixtures.secondDraftQuestionId)?.status).toBe(
      "published"
    );
  });

  test("ログインしていない利用者には 401 を返し、何も変えない", async () => {
    const before = statusById();

    const response = await request(await listenOnLoopback(app))
      .post(`/api/themes/${fixtures.themeId}/questions/drafts/publish`)
      .send({ withdrawalReason: reason });

    expect(response.status).toBe(401);
    expect(statusById()).toEqual(before);
  });

  test("テーマ ID の形式が不正なら 400 を返す", async () => {
    const response = await request(await listenOnLoopback(app))
      .post("/api/themes/not-an-object-id/questions/drafts/publish")
      .set("Authorization", `Bearer ${fixtures.adminToken}`)
      .send({ withdrawalReason: reason });

    expect(response.status).toBe(400);
  });
});

describe("下書きをまとめて公開し、公開中の論点を残す（mode: add、Issue #593）", () => {
  test("下書きをすべて公開し、公開中の論点は取り下げない（理由も要らない）", async () => {
    const response = await publishDrafts({ mode: "add" });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      publishedCount: 2,
      withdrawnCount: 0,
    });
    expect(statusById()).toMatchObject({
      [fixtures.draftQuestionId]: "published",
      [fixtures.secondDraftQuestionId]: "published",
      [fixtures.publishedQuestionId]: "published",
      [fixtures.legacyQuestionId]: undefined,
    });
  });

  test.each([[undefined], ["append"]])(
    "mode が %s なら 400 を返し、何も変えない（元に戻せない取り下げを、指定なしで起こさないため）",
    async (mode) => {
      const before = statusById();

      const response = await publishDrafts({ mode, withdrawalReason: reason });

      expect(response.status).toBe(400);
      expect(statusById()).toEqual(before);
    }
  );
});

describe("論点を1件ずつ公開・破棄・取り下げる（Issue #593）", () => {
  test("下書きを1件だけ公開し、ほかの下書きと公開中の論点は変えない", async () => {
    const before = statusById();

    const response = await operateQuestion("publish", fixtures.draftQuestionId);

    expect(response.status).toBe(200);
    expect(statusById()).toEqual({
      ...before,
      [fixtures.draftQuestionId]: "published",
    });
    expect(store.theme?.questionSetLockedAt).toBeNull();
  });

  test("下書きを1件だけ、ひもづくデータとともに破棄する", async () => {
    const { [fixtures.draftQuestionId]: _discarded, ...rest } = statusById();

    const response = await operateQuestion("discard", fixtures.draftQuestionId);

    expect(response.status).toBe(200);
    expect(statusById()).toEqual(rest);
    expect(QuestionLink.deleteMany).toHaveBeenCalledWith({
      questionId: fixtures.draftQuestionId,
    });
    expect(ChatThread.deleteMany).not.toHaveBeenCalled();
  });

  test.each([
    ["公開中の論点", fixtures.publishedQuestionId],
    ["状態を持たない既存の論点", fixtures.legacyQuestionId],
  ])("%sを1件だけ、理由・管理者とともに取り下げる", async (_label, id) => {
    const before = statusById();

    const response = await operateQuestion("withdraw", id, {
      body: { withdrawalReason: "  ほかの論点と重なるため  " },
    });

    expect(response.status).toBe(200);
    expect(statusById()).toEqual({ ...before, [id]: "withdrawn" });
    const withdrawal = storedQuestion(id)?.withdrawal;
    expect(withdrawal?.reason).toBe("ほかの論点と重なるため");
    expect(String(withdrawal?.withdrawnBy)).toBe(fixtures.adminUserId);
  });

  test.each([[undefined], ["   "], ["あ".repeat(501)], [3]])(
    "取り下げの理由が無い・不正（%s）なら 400 を返し、取り下げない",
    async (withdrawalReason) => {
      const before = statusById();

      const response = await operateQuestion(
        "withdraw",
        fixtures.publishedQuestionId,
        { body: { withdrawalReason } }
      );

      expect(response.status).toBe(400);
      expect(statusById()).toEqual(before);
    }
  );

  test.each<[SingleOperation, string, string]>([
    ["publish", "取り下げた論点", fixtures.withdrawnQuestionId],
    ["publish", "公開中の論点", fixtures.publishedQuestionId],
    ["discard", "公開中の論点", fixtures.publishedQuestionId],
    ["discard", "状態を持たない既存の論点", fixtures.legacyQuestionId],
    ["discard", "取り下げた論点", fixtures.withdrawnQuestionId],
    ["withdraw", "下書き", fixtures.draftQuestionId],
    ["withdraw", "取り下げた論点", fixtures.withdrawnQuestionId],
  ])(
    "%s は、%sには 409 を返し、何も変えない",
    async (operation, _label, id) => {
      const before = structuredClone(store.questions);

      const response = await operateQuestion(operation, id, {
        body: { withdrawalReason: reason },
      });

      expect(response.status).toBe(409);
      expect(store.questions).toEqual(before);
    }
  );

  test("削除の途中で止まった下書きは公開しない", async () => {
    const draft = storedQuestion(fixtures.draftQuestionId);
    if (draft) draft.deletionStartedAt = new Date("2026-12-10T10:00:00+09:00");

    const response = await operateQuestion("publish", fixtures.draftQuestionId);

    expect(response.status).toBe(409);
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("draft");
  });

  describe.each<[SingleOperation, string, string]>([
    ["publish", fixtures.draftQuestionId, fixtures.otherThemeDraftId],
    ["discard", fixtures.draftQuestionId, fixtures.otherThemeDraftId],
    ["withdraw", fixtures.publishedQuestionId, fixtures.otherThemePublishedId],
  ])("%s", (operation, targetId, otherThemeQuestionId) => {
    const body = { withdrawalReason: reason };

    test("別のテーマの論点には 404 を返し、何も変えない", async () => {
      const before = statusById();

      const response = await operateQuestion(operation, otherThemeQuestionId, {
        body,
      });

      expect(response.status).toBe(404);
      expect(statusById()).toEqual(before);
    });

    test("ほかの操作が進行中なら 409 を返し、何も変えない", async () => {
      if (store.theme) {
        store.theme.questionSetLockedAt = new Date(Date.now() - 60 * 1000);
      }
      const before = statusById();

      const response = await operateQuestion(operation, targetId, { body });

      expect(response.status).toBe(409);
      expect(statusById()).toEqual(before);
    });

    test("ログインしていない利用者には 401 を返し、何も変えない", async () => {
      const before = statusById();

      const response = await operateQuestion(operation, targetId, {
        body,
        token: null,
      });

      expect(response.status).toBe(401);
      expect(statusById()).toEqual(before);
    });

    test("論点の ID の形式が不正なら 400 を返す", async () => {
      const response = await operateQuestion(operation, "not-an-id", { body });

      expect(response.status).toBe(400);
    });
  });
});

describe("DELETE /api/themes/:themeId/questions/drafts（issue #293）", () => {
  test("下書きのセットをすべて、ひもづくレポート類・「気になる」とともに破棄し、公開中・取り下げた論点と別のテーマの論点は残す", async () => {
    const response = await discardDrafts();

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ discardedCount: 2 });
    expect(Object.keys(statusById()).sort()).toEqual(
      [
        fixtures.publishedQuestionId,
        fixtures.legacyQuestionId,
        fixtures.withdrawnQuestionId,
        fixtures.otherThemeDraftId,
        fixtures.otherThemePublishedId,
      ].sort()
    );
    for (const questionId of [
      fixtures.draftQuestionId,
      fixtures.secondDraftQuestionId,
    ]) {
      expect(QuestionLink.deleteMany).toHaveBeenCalledWith({ questionId });
      expect(Like.deleteMany).toHaveBeenCalledWith({
        targetType: "question",
        targetId: questionId,
      });
    }
  });

  test("論点にひもづくチャットスレッド（参加者の会話）は削除しない", async () => {
    await discardDrafts();

    expect(ChatThread.deleteMany).not.toHaveBeenCalled();
  });

  test("関連データの削除に失敗したら 500 を返し、下書きは残す（もう一度実行すれば破棄しきれる）", async () => {
    vi.mocked(QuestionLink.deleteMany).mockRejectedValueOnce(
      new Error("DB への接続が切れました")
    );

    const failed = await discardDrafts();

    expect(failed.status).toBe(500);
    expect(storedQuestion(fixtures.draftQuestionId)).toBeDefined();
    expect(store.theme?.questionSetLockedAt).toBeNull();

    const retried = await discardDrafts();

    expect(retried.status).toBe(200);
    expect(storedQuestion(fixtures.draftQuestionId)).toBeUndefined();
    expect(storedQuestion(fixtures.secondDraftQuestionId)).toBeUndefined();
  });

  test("作り直しなどの操作が進行中なら 409 を返し、何も破棄しない", async () => {
    if (store.theme) {
      store.theme.questionSetLockedAt = new Date(Date.now() - 60 * 1000);
    }

    const response = await discardDrafts();

    expect(response.status).toBe(409);
    expect(storedQuestion(fixtures.draftQuestionId)).toBeDefined();
  });

  test("ログインしていない利用者には 401 を返し、何も破棄しない", async () => {
    const response = await request(await listenOnLoopback(app)).delete(
      `/api/themes/${fixtures.themeId}/questions/drafts`
    );

    expect(response.status).toBe(401);
    expect(storedQuestion(fixtures.draftQuestionId)).toBeDefined();
  });
});

describe("下書き・取り下げた論点でのレポート類の生成", () => {
  test.each([
    ["下書き", fixtures.draftQuestionId],
    ["取り下げた論点", fixtures.withdrawnQuestionId],
  ])("%sでは、レポート類の生成を 409 で断る", async (_label, questionId) => {
    for (const suffix of [
      "/generate-visual-report",
      "/generate-report",
      "/generate-debate-analysis",
    ]) {
      const response = await request(await listenOnLoopback(app))
        .post(questionPath(fixtures.themeId, questionId, suffix))
        .set("Authorization", `Bearer ${fixtures.adminToken}`);

      expect(response.status).toBe(409);
    }
  });

  test("公開中の論点では、これまでどおり生成を始める", async () => {
    // 生成を断る仕組みが、公開中の論点を通すことの確認（上のテストが生成の到達を検知できることを示す）
    const response = await request(await listenOnLoopback(app))
      .post(
        questionPath(
          fixtures.themeId,
          fixtures.publishedQuestionId,
          "/generate-report"
        )
      )
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(202);
    expect(triggerReportGeneration).toHaveBeenCalledTimes(1);
  });
});
