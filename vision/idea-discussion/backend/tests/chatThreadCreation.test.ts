/**
 * チャットスレッドの作成・取得 テスト
 *
 * 目的: issue #169 の次の振る舞いを検証する。
 *       - 取得 API（GET）はスレッドを作らず、無ければ threadId: null を返す
 *       - 送信 API（POST）が threadId なしで呼ばれたとき、論点チャットなら questionId 付きで作る
 *       - 同じユーザー・同じ論点（テーマ）のスレッドが既にあれば、新しく作らずそれに追記する
 *       - 二重送信などで一意インデックス違反（E11000）が起きても、既存スレッドに追記して成功させる
 *       - 取り下げた論点（issue #272）では、新しい会話を受け付けない（論点のページは読むだけ）
 * 前提: 実際の Express ルーターをマウントし、Mongoose モデルと LLM 呼び出しはモックする。
 */
import express from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";

// 非公開の意見（Issue #512）は無いものとする
vi.mock(
  "../services/opinionVisibilityService.js",
  () => import("./helpers/noHiddenOpinions.js")
);
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

const fixtures = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  otherThemeId: "650000000000000000000002",
  questionId: "650000000000000000000011",
  threadId: "650000000000000000000099",
  userId: "uuid-営業部の佐藤さんの端末",
}));

const chatThreadMock = vi.hoisted(() => {
  const constructed: Array<Record<string, unknown>> = [];
  const saveBehavior: { error: unknown } = { error: null };
  const ctor = vi.fn(function (this: Record<string, unknown>, data: object) {
    Object.assign(this, data);
    this._id = "650000000000000000000100";
    this.isNew = true;
    this.save = vi.fn(async () => {
      if (saveBehavior.error) throw saveBehavior.error;
    });
    constructed.push(this);
  }) as unknown as ReturnType<typeof vi.fn> & {
    findOne: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
  };
  ctor.findOne = vi.fn();
  ctor.findById = vi.fn();
  return { ctor, constructed, saveBehavior };
});

vi.mock("../models/ChatThread.js", () => ({ default: chatThreadMock.ctor }));
vi.mock("../models/Theme.js", () => ({
  default: {
    findById: vi.fn(() => ({
      select: () => ({
        lean: vi.fn().mockResolvedValue({ status: "active" }),
      }),
    })),
  },
}));
// 参考資料（issue #200）はこのファイルの検証対象ではないため、登録されていないテーマとして扱う
vi.mock("../models/ThemeDocument.js", () => ({
  default: {
    find: vi.fn(() => ({
      sort: () => ({ lean: vi.fn().mockResolvedValue([]) }),
    })),
  },
}));
vi.mock("../models/QuestionLink.js", () => ({
  default: { find: vi.fn(), aggregate: vi.fn().mockResolvedValue([]) },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    findById: vi.fn(),
    find: vi.fn(() => ({ lean: vi.fn().mockResolvedValue([]) })),
  },
}));
vi.mock("../services/llmService.js", () => ({ callLLM: vi.fn() }));
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn(),
}));
vi.mock("../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn().mockResolvedValue(undefined),
}));

import ChatThread from "../models/ChatThread.js";
import SharpQuestion from "../models/SharpQuestion.js";
import themeChatRoutes from "../routes/themeChatRoutes.js";
import { LlmCreditLimitExceededError } from "../services/llmErrors.js";
import { callLLM } from "../services/llmService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";

const createApp = () => {
  const app = express();
  app.use(express.json());
  app.use("/api/themes/:themeId/chat", themeChatRoutes);
  return app;
};

const basePath = `/api/themes/${fixtures.themeId}/chat`;

/** findById(...).lean() / await のどちらでも値が得られる論点クエリ */
const questionQuery = (
  themeId: string,
  status: "draft" | "published" | "withdrawn" = "published"
) => {
  const doc = {
    _id: fixtures.questionId,
    themeId,
    questionText: "評価面談をどう改善するか",
    status,
  };
  const query = {
    lean: () => Promise.resolve(doc),
    // biome-ignore lint/suspicious/noThenProperty: Mongoose のクエリは thenable なので再現する
    then: (resolve: (value: unknown) => unknown) => resolve(doc),
  };
  return query;
};

const createExistingThread = () => ({
  _id: fixtures.threadId,
  userId: fixtures.userId,
  themeId: fixtures.themeId,
  messages: [{ role: "user", content: "以前の相談です" }],
  extractedProblemIds: [],
  extractedSolutionIds: [],
  save: vi.fn().mockResolvedValue(undefined),
});

beforeEach(() => {
  vi.clearAllMocks();
  chatThreadMock.constructed.length = 0;
  chatThreadMock.saveBehavior.error = null;
  vi.mocked(resolveStageConfig).mockResolvedValue({
    model: "テスト用モデル",
    prompt: "あなたは研修のファシリテーターです",
  } as never);
  vi.mocked(callLLM).mockResolvedValue("もう少し教えてください。");
});

describe("取得 API はスレッドを作らない", () => {
  test("論点のスレッドが無いとき、スレッドを作らず threadId: null と themeId を返す", async () => {
    vi.mocked(SharpQuestion.findById).mockReturnValue(
      questionQuery(fixtures.themeId) as never
    );
    vi.mocked(ChatThread.findOne).mockResolvedValue(null as never);

    const res = await request(await listenOnLoopback(createApp()))
      .get(`${basePath}/thread-by-question`)
      .query({ userId: fixtures.userId, questionId: fixtures.questionId });

    expect(res.status).toBe(200);
    expect(res.body.threadId).toBeNull();
    expect(res.body.themeId).toBe(fixtures.themeId);
    expect(res.body.messages).toEqual([]);
    expect(chatThreadMock.constructed).toHaveLength(0);
  });

  test("テーマ全体のスレッドが無いとき、スレッドを作らず threadId: null と themeId を返す", async () => {
    vi.mocked(ChatThread.findOne).mockResolvedValue(null as never);

    const res = await request(await listenOnLoopback(createApp()))
      .get(`${basePath}/thread`)
      .query({ userId: fixtures.userId });

    expect(res.status).toBe(200);
    expect(res.body.threadId).toBeNull();
    expect(res.body.themeId).toBe(fixtures.themeId);
    expect(chatThreadMock.constructed).toHaveLength(0);
  });

  test("スレッドが既にあるときは、そのスレッドの ID とメッセージを返す", async () => {
    vi.mocked(ChatThread.findOne).mockResolvedValue(
      createExistingThread() as never
    );

    const res = await request(await listenOnLoopback(createApp()))
      .get(`${basePath}/thread`)
      .query({ userId: fixtures.userId });

    expect(res.status).toBe(200);
    expect(res.body.threadId).toBe(fixtures.threadId);
    expect(res.body.messages[0].content).toBe("以前の相談です");
  });
});

describe("送信 API が threadId なしで呼ばれたとき", () => {
  test("論点チャットなら、questionId 付きの新規スレッドを作る", async () => {
    vi.mocked(SharpQuestion.findById).mockReturnValue(
      questionQuery(fixtures.themeId) as never
    );
    vi.mocked(ChatThread.findOne).mockResolvedValue(null as never);

    const res = await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId: fixtures.userId,
        message: "面談の時間が短いです",
        context: "question",
        questionId: fixtures.questionId,
      });

    expect(res.status).toBe(200);
    expect(chatThreadMock.constructed).toHaveLength(1);
    expect(chatThreadMock.constructed[0].questionId).toBe(fixtures.questionId);
    expect(chatThreadMock.constructed[0].themeId).toBe(fixtures.themeId);
  });

  test("論点が別のテーマのものなら、questionId を入れずテーマ全体のスレッドとして作る", async () => {
    vi.mocked(SharpQuestion.findById).mockReturnValue(
      questionQuery(fixtures.otherThemeId) as never
    );
    vi.mocked(ChatThread.findOne).mockResolvedValue(null as never);

    const res = await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId: fixtures.userId,
        message: "面談の時間が短いです",
        context: "question",
        questionId: fixtures.questionId,
      });

    expect(res.status).toBe(200);
    expect(chatThreadMock.constructed[0].questionId).toBeUndefined();
  });

  test("テーマ全体のチャットなら、questionId なしで作る", async () => {
    vi.mocked(ChatThread.findOne).mockResolvedValue(null as never);

    await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId: fixtures.userId,
        message: "研修の進め方について",
      });

    expect(chatThreadMock.constructed).toHaveLength(1);
    expect(chatThreadMock.constructed[0].questionId).toBeUndefined();
  });

  test("同じユーザー・同じ論点のスレッドが既にあれば、新しく作らずそれに追記する", async () => {
    const existing = createExistingThread();
    vi.mocked(SharpQuestion.findById).mockReturnValue(
      questionQuery(fixtures.themeId) as never
    );
    vi.mocked(ChatThread.findOne).mockResolvedValue(existing as never);

    const res = await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId: fixtures.userId,
        message: "面談の時間が短いです",
        context: "question",
        questionId: fixtures.questionId,
      });

    expect(res.status).toBe(200);
    expect(res.body.threadId).toBe(fixtures.threadId);
    expect(chatThreadMock.constructed).toHaveLength(0);
    expect(existing.messages).toHaveLength(3);
    expect(existing.save).toHaveBeenCalled();
    expect(vi.mocked(ChatThread.findOne)).toHaveBeenCalledWith({
      userId: fixtures.userId,
      themeId: fixtures.themeId,
      questionId: fixtures.questionId,
    });
  });

  test("二重作成で E11000 が起きたら、既存スレッドを取り直してそこに追記する", async () => {
    const existing = createExistingThread();
    vi.mocked(ChatThread.findOne)
      .mockResolvedValueOnce(null as never)
      .mockResolvedValueOnce(existing as never);
    chatThreadMock.saveBehavior.error = Object.assign(new Error("dup"), {
      code: 11000,
    });

    const res = await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId: fixtures.userId,
        message: "研修の進め方について",
      });

    expect(res.status).toBe(200);
    expect(res.body.threadId).toBe(fixtures.threadId);
    // 以前の1件 + 今回のユーザー発言とAI応答
    expect(existing.messages).toHaveLength(3);
    expect(existing.save).toHaveBeenCalled();
  });

  test("E11000 以外の保存エラーは握りつぶさず 500 を返す", async () => {
    vi.mocked(ChatThread.findOne).mockResolvedValue(null as never);
    chatThreadMock.saveBehavior.error = new Error("接続エラー");

    const res = await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId: fixtures.userId,
        message: "研修の進め方について",
      });

    expect(res.status).toBe(500);
  });

  test("LLM の利用上限に達しているときは、503 と AI_CREDIT_LIMIT_EXCEEDED のエラーコードを返す", async () => {
    // 前提: OpenRouter の APIキーの月間上限に達しており、LLM 呼び出しが専用のエラーで失敗する
    vi.mocked(ChatThread.findOne).mockResolvedValue(null as never);
    vi.mocked(callLLM).mockRejectedValue(new LlmCreditLimitExceededError());

    const res = await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId: fixtures.userId,
        message: "研修の進め方について",
      });

    // 検証: 画面側が「管理者にお問い合わせください」と案内できるよう、識別できるコードを返す
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("AI_CREDIT_LIMIT_EXCEEDED");
  });

  test("userId が文字列でない（クエリ演算子を含むオブジェクト）場合は 400 を返し、DB を検索しない", async () => {
    const res = await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId: { $ne: null },
        message: "研修の進め方について",
      });

    expect(res.status).toBe(400);
    expect(vi.mocked(ChatThread.findOne)).not.toHaveBeenCalled();
  });
});

describe("下書きの重要論点（issue #272）", () => {
  test("下書きの論点のスレッドの取得は、存在しない論点と同じく 404 を返す", async () => {
    vi.mocked(SharpQuestion.findById).mockReturnValue(
      questionQuery(fixtures.themeId, "draft") as never
    );
    vi.mocked(ChatThread.findOne).mockResolvedValue(null as never);

    const res = await request(await listenOnLoopback(createApp()))
      .get(`${basePath}/thread-by-question`)
      .query({ userId: fixtures.userId, questionId: fixtures.questionId });

    expect(res.status).toBe(404);
  });

  test("下書きの論点を指定した送信では、questionId を入れずテーマ全体のスレッドとして作る", async () => {
    vi.mocked(SharpQuestion.findById).mockReturnValue(
      questionQuery(fixtures.themeId, "draft") as never
    );
    vi.mocked(ChatThread.findOne).mockResolvedValue(null as never);

    const res = await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId: fixtures.userId,
        message: "面談の時間が短いです",
        context: "question",
        questionId: fixtures.questionId,
      });

    expect(res.status).toBe(200);
    expect(chatThreadMock.constructed[0].questionId).toBeUndefined();
  });
});

describe("取り下げた重要論点（issue #272）", () => {
  // 送信のレート制限は参加者ごとに数えるため、ほかのテストと別の参加者にする
  const userId = "uuid-人事部の田中さんの端末";

  test("取り下げた論点を指定した送信は 409 で断り、スレッドを作らず AI も呼ばない", async () => {
    vi.mocked(SharpQuestion.findById).mockReturnValue(
      questionQuery(fixtures.themeId, "withdrawn") as never
    );
    vi.mocked(ChatThread.findOne).mockResolvedValue(null as never);

    const res = await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId,
        message: "面談の時間が短いです",
        context: "question",
        questionId: fixtures.questionId,
      });

    expect(res.status).toBe(409);
    expect(chatThreadMock.constructed).toHaveLength(0);
    expect(callLLM).not.toHaveBeenCalled();
  });

  test("取り下げた論点の既存のスレッドへの追記も 409 で断り、AI を呼ばない", async () => {
    // 前提: 田中さんは、論点を取り下げる前にその論点のスレッドで会話していた
    const thread = {
      ...createExistingThread(),
      userId,
      questionId: fixtures.questionId,
    };
    vi.mocked(ChatThread.findById).mockResolvedValue(thread as never);
    vi.mocked(SharpQuestion.findById).mockReturnValue(
      questionQuery(fixtures.themeId, "withdrawn") as never
    );

    const res = await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId,
        threadId: fixtures.threadId,
        message: "もう少し話したいです",
      });

    expect(res.status).toBe(409);
    expect(thread.save).not.toHaveBeenCalled();
    expect(callLLM).not.toHaveBeenCalled();
  });

  test("公開中の論点の既存のスレッドへの追記は、これまでどおり受け付ける", async () => {
    const thread = {
      ...createExistingThread(),
      userId,
      questionId: fixtures.questionId,
    };
    vi.mocked(ChatThread.findById).mockResolvedValue(thread as never);
    vi.mocked(SharpQuestion.findById).mockReturnValue(
      questionQuery(fixtures.themeId, "published") as never
    );

    const res = await request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({
        userId,
        threadId: fixtures.threadId,
        message: "もう少し話したいです",
      });

    expect(res.status).toBe(200);
    expect(callLLM).toHaveBeenCalled();
  });
});

describe("1 回の発言の長さ（issue #653）", () => {
  // 1 人 1 分あたりの回数制限に当たらないよう、送るたびに別の参加者にする
  let participantCount = 0;
  const send = async (message: unknown) => {
    participantCount += 1;
    return request(await listenOnLoopback(createApp()))
      .post(`${basePath}/messages`)
      .send({ userId: `長さのテストの参加者${participantCount}`, message });
  };

  beforeEach(() => {
    vi.mocked(ChatThread.findOne).mockResolvedValue(null as never);
  });

  test("2,000 字ちょうどの発言は受け付ける", async () => {
    const res = await send("あ".repeat(2000));

    expect(res.status).toBe(200);
    expect(callLLM).toHaveBeenCalled();
  });

  test("2,000 字を超える発言は 400 で断り、保存も LLM の呼び出しもしない", async () => {
    const res = await send("あ".repeat(2001));

    expect(res.status).toBe(400);
    expect(chatThreadMock.constructed).toHaveLength(0);
    expect(callLLM).not.toHaveBeenCalled();
  });

  test.each([[["あ".repeat(2001)]], [{ text: "相談です" }], [123]])(
    "文字列でない発言は 400 で断る（文字数の上限を逃れさせない）",
    async (message) => {
      const res = await send(message);

      expect(res.status).toBe(400);
      expect(callLLM).not.toHaveBeenCalled();
    }
  );
});
