/**
 * 取り下げた論点の文を伏せる操作の結合テスト（Issue #596）
 *
 * 目的: 伏せた文と、論点から作ったものが、参加者に届く応答と AI への入力のどこにも含まれないことを、
 *       本物の Express（app.ts）と MongoDB で確かめる。
 * 内容:
 *   - 参加者向けの API の応答の全体に、伏せた文・見出し・タグ・レポート・AI の発言が含まれない
 *   - 取り下げたこと・日付・理由・伏せた理由と、関連する意見は、伏せても返す
 *   - 元に戻すと、伏せる前と同じ内容を返す。伏せた記録は残す
 *   - 伏せる・戻すのは管理者だけができ、公開中・下書きの論点は伏せられない
 *   - 書き出して取り込んだ先でも、伏せたままにする
 * 前提: LLM の呼び出しと、チャットの後の抽出だけを差し替える。
 */
import type { Express } from "express";
import mongoose from "mongoose";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/llmService.js")>()),
  callLLM: vi.fn(async () => "AI の返事です。"),
}));
vi.mock("../../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn(async () => undefined),
}));

import ChatThread from "../../models/ChatThread.js";
import DebateAnalysis from "../../models/DebateAnalysis.js";
import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import QuestionVisualReport from "../../models/QuestionVisualReport.js";
import ReportExample from "../../models/ReportExample.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import { callLLM } from "../../services/llmService.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  api,
  clearDb,
  createTheme,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

const USER_ID = "uuid-営業部の佐藤さんの端末";
/** 伏せたい内容。論点と、論点から作ったもののすべての項目に入れておき、応答に含まれないことを確かめる */
const SECRET = "山田太郎さんの病歴";
const OPINION = "日陰が少ないと感じる";
const WITHDRAWAL_REASON = "内容を見直すため";
/** 3種類のレポートを作った日時。ほかの日時と重ならない値にして、応答に含まれるかを調べる */
const REPORT_CREATED_AT = "2026-12-25T05:30:00.000Z";
const REDACTION_REASON = "個人を特定できる内容が含まれていたため";

let auth: string;
let themeId: string;
let questionId: string;
let threadId: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  vi.clearAllMocks();
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);
  ({ questionId, threadId } = await createQuestionWithOutputs());
});

/** 公開中の論点を、関連する意見・3種類のレポート・参加者の会話とともに作る */
const createQuestionWithOutputs = async () => {
  const question = await SharpQuestion.create({
    themeId,
    questionText: `${SECRET}（論点の文）をどう考えるか？`,
    tagLine: `${SECRET}（見出し）`,
    tags: [`${SECRET}（タグ）`],
    clusteringResults: { problem: { label: `${SECRET}（クラスタ）` } },
    status: "published",
  });
  const ownThreadId = new mongoose.Types.ObjectId();
  const problem = await Problem.create({
    statement: OPINION,
    themeId,
    sourceOriginId: ownThreadId,
    sourceType: "chat",
  });
  await QuestionLink.create({
    questionId: question._id,
    linkedItemId: problem._id,
    linkedItemType: "problem",
    linkedItemTypeModel: "Problem",
    linkType: "prompts_question",
    relevanceScore: 0.95,
    rationale: `${SECRET}（紐付けの理由）`,
  });
  await DebateAnalysis.create({
    questionId: question._id,
    questionText: question.questionText,
    axes: [{ title: `${SECRET}（対立軸）`, options: [] }],
    agreementPoints: [`${SECRET}（合意点）`],
    disagreementPoints: [],
    version: 1,
    createdAt: REPORT_CREATED_AT,
  });
  await QuestionVisualReport.create({
    questionId: question._id,
    questionText: question.questionText,
    overallAnalysis: `<p>${SECRET}（イラストまとめ）</p>`,
    version: 1,
    createdAt: REPORT_CREATED_AT,
  });
  await ReportExample.create({
    questionId: question._id,
    introduction: `${SECRET}（市民意見レポート）`,
    issues: [],
    version: 1,
    createdAt: REPORT_CREATED_AT,
  });
  await ChatThread.create({
    _id: ownThreadId,
    userId: USER_ID,
    themeId,
    questionId: question._id,
    messages: [
      { role: "user", content: "どう思いますか" },
      { role: "assistant", content: `「${SECRET}」についての論点です。` },
    ],
    extractedProblemIds: [problem._id],
  });
  return { questionId: String(question._id), threadId: String(ownThreadId) };
};

/** 管理者として、論点を1件だけ操作する */
const operate = async (
  action: "withdraw" | "redact" | "restore",
  body: object = {},
  target = questionId
) =>
  (await api(app))
    .post(`/api/themes/${themeId}/questions/${target}/${action}`)
    .set("Authorization", auth)
    .send(body);

const withdraw = async () =>
  expect(
    (await operate("withdraw", { withdrawalReason: WITHDRAWAL_REASON })).status
  ).toBe(200);
const redact = async () =>
  expect(
    (await operate("redact", { redactionReason: ` ${REDACTION_REASON} ` }))
      .status
  ).toBe(200);

/** 論点に関わる、参加者向けの読み取りの API */
const participantPaths = (theme = themeId, question = questionId) => ({
  themeList: "/api/themes",
  theme: `/api/themes/${theme}`,
  themeDetail: `/api/themes/${theme}/detail`,
  themeTransparency: `/api/themes/${theme}/transparency`,
  questionList: `/api/themes/${theme}/questions`,
  questionDetails: `/api/themes/${theme}/questions/${question}/details`,
  visualReport: `/api/themes/${theme}/questions/${question}/visual-report`,
  problems: `/api/themes/${theme}/problems`,
  solutions: `/api/themes/${theme}/solutions`,
  topPage: "/api/top-page-data",
  likeStatus: `/api/likes/question/${question}`,
  threadMessages: `/api/themes/${theme}/chat/threads/${threadId}/messages`,
  threadExtractions: `/api/themes/${theme}/chat/threads/${threadId}/extractions`,
  threadByTheme: `/api/themes/${theme}/chat/thread`,
  threadByQuestion: `/api/themes/${theme}/chat/thread-by-question`,
});

/** 参加者向けの API を、ログインせずにすべて読み、応答を返す */
const readAsParticipant = async (paths = participantPaths()) => {
  const entries = [];
  for (const [name, path] of Object.entries(paths)) {
    const res = await (await api(app))
      .get(path)
      .query({ userId: USER_ID, questionId });
    entries.push([name, res] as const);
  }
  return entries;
};

/** 応答に SECRET を含む API の名前 */
const leakingApis = async (paths = participantPaths()): Promise<string[]> =>
  (await readAsParticipant(paths))
    .filter(([, res]) => res.text.includes(SECRET))
    .map(([name]) => name);

/** 取り下げただけの論点の文が届く API。伏せたときに、ここから届かなくなることを確かめる */
const APIS_SHOWING_WITHDRAWN_QUESTION = [
  "themeDetail",
  "questionDetails",
  "visualReport",
  "threadMessages",
];

describe("伏せた文が参加者に届かないこと", () => {
  it("取り下げただけでは文が見え、伏せると、どの API の応答にも含まれない", async () => {
    await withdraw();
    expect(await leakingApis()).toEqual(APIS_SHOWING_WITHDRAWN_QUESTION);

    await redact();

    expect(await leakingApis()).toEqual([]);
  });

  it("管理者としてログインして参加者の画面を開いても、伏せた文は届かない", async () => {
    await withdraw();
    await redact();
    const paths = participantPaths();

    for (const path of [paths.themeDetail, paths.questionDetails]) {
      const res = await (await api(app)).get(path).set("Authorization", auth);
      expect(res.status).toBe(200);
      expect(res.text).not.toContain(SECRET);
    }
  });

  it("取り下げの理由と日付・伏せた理由と日付・関連する意見は、伏せても返す。管理者の ID は返さない", async () => {
    await withdraw();
    await redact();
    const paths = participantPaths();
    const withdrawal = {
      reason: WITHDRAWAL_REASON,
      withdrawnAt: expect.any(String),
    };
    const redaction = {
      reason: REDACTION_REASON,
      redactedAt: expect.any(String),
    };

    const detail = (await (await api(app)).get(paths.themeDetail)).body;
    expect(detail.withdrawnQuestions).toEqual([
      { _id: questionId, withdrawal, redaction },
    ]);

    const page = (await (await api(app)).get(paths.questionDetails)).body;
    expect(page.question).toEqual({
      _id: questionId,
      themeId,
      status: "withdrawn",
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      withdrawal,
      redaction,
      voteCount: 0,
    });
    expect(page.relatedProblems).toHaveLength(1);
    expect(page.relatedProblems[0].statement).toBe(OPINION);
    expect(page).toMatchObject({
      debateData: null,
      reportExample: null,
      visualReport: null,
      visualReportCreatedAt: null,
    });
  });

  it("レポートを作った日時は、取り下げただけなら3種類とも返し、伏せると、どの API の応答にも含まれない（issue #215）", async () => {
    await withdraw();
    const path = participantPaths().questionDetails;
    const page = (await (await api(app)).get(path)).body;
    expect(page.debateData.createdAt).toBe(REPORT_CREATED_AT);
    expect(page.reportExample.createdAt).toBe(REPORT_CREATED_AT);
    expect(page.visualReport).toContain("（イラストまとめ）");
    expect(page.visualReportCreatedAt).toBe(REPORT_CREATED_AT);

    await redact();

    const leaking = (await readAsParticipant())
      .filter(([, res]) => res.text.includes(REPORT_CREATED_AT))
      .map(([name]) => name);
    expect(leaking).toEqual([]);
  });

  it("イラスト要約が無ければ、作った日時は null を返す（issue #215）", async () => {
    await QuestionVisualReport.deleteMany({});

    const page = (
      await (await api(app)).get(participantPaths().questionDetails)
    ).body;

    expect(page).toMatchObject({
      visualReport: null,
      visualReportCreatedAt: null,
    });
  });

  it("伏せる前に始めた会話の続きも、新しい会話も断り、テーマ全体の会話の AI にも伏せた文を渡さない", async () => {
    await withdraw();
    await redact();
    const send = async (body: object) =>
      (await api(app))
        .post(`/api/themes/${themeId}/chat/messages`)
        .send({ userId: USER_ID, message: "続きを話したい", ...body });

    const refused = [
      await send({ threadId }),
      await send({ context: "question", questionId }),
      await send({
        message: undefined,
        context: "question",
        questionId,
        origin: { type: "question", id: questionId, reaction: "agree" },
      }),
    ];
    for (const res of refused) {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.text).not.toContain(SECRET);
    }
    expect(callLLM).not.toHaveBeenCalled();

    expect((await send({})).status).toBe(200);
    expect(callLLM).toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(callLLM).mock.calls)).not.toContain(SECRET);
  });
});

describe("伏せる・元に戻す操作", () => {
  it("元に戻すと伏せる前と同じ内容を返し、伏せた記録と戻した記録を残す", async () => {
    await withdraw();
    const path = participantPaths().questionDetails;
    const before = (await (await api(app)).get(path)).body;
    await redact();

    expect((await operate("restore")).status).toBe(200);

    expect(await leakingApis()).toEqual(APIS_SHOWING_WITHDRAWN_QUESTION);
    const after = (await (await api(app)).get(path)).body;
    // 戻した後は、伏せていたことを含めて、伏せた記録を参加者に返さない
    expect({ ...after.question, updatedAt: null }).toEqual({
      ...before.question,
      updatedAt: null,
    });
    const admin = await mongoose.connection.collection("adminusers").findOne();
    const stored = await SharpQuestion.findById(questionId).lean();
    expect(stored?.status).toBe("withdrawn");
    expect(stored?.redaction).toEqual({
      reason: REDACTION_REASON,
      redactedAt: expect.any(Date),
      redactedBy: admin?._id,
      restoredAt: expect.any(Date),
      restoredBy: admin?._id,
    });

    // もう一度伏せられる
    await redact();
    expect(await leakingApis()).toEqual([]);
  });

  it("管理者は、伏せた後も論点の一覧で文と記録を見られる", async () => {
    await withdraw();
    await redact();

    const res = await (await api(app))
      .get(participantPaths().questionList)
      .set("Authorization", auth);

    expect(res.body[0].questionText).toContain(SECRET);
    expect(res.body[0].redaction.reason).toBe(REDACTION_REASON);
  });

  it.each(["draft", "published"] as const)(
    "%s の論点は伏せられない",
    async (status) => {
      await SharpQuestion.updateOne({ _id: questionId }, { status });

      const res = await operate("redact", { redactionReason: "理由" });

      expect(res.status).toBe(409);
      const stored = await SharpQuestion.findById(questionId).lean();
      expect(stored?.redaction).toBeUndefined();
    }
  );

  it("伏せている論点をもう一度伏せることも、伏せていない論点を戻すこともできない", async () => {
    await withdraw();
    expect((await operate("restore")).status).toBe(409);
    await redact();

    const again = await operate("redact", { redactionReason: "別の理由" });

    expect(again.status).toBe(409);
    const stored = await SharpQuestion.findById(questionId).lean();
    expect(stored?.redaction?.reason).toBe(REDACTION_REASON);
    await operate("restore");
    expect((await operate("restore")).status).toBe(409);
  });

  it.each([undefined, "   ", "あ".repeat(501), { $ne: null }])(
    "理由が %j なら 400 を返し、伏せない",
    async (redactionReason) => {
      await withdraw();

      expect((await operate("redact", { redactionReason })).status).toBe(400);

      expect(await leakingApis()).toEqual(APIS_SHOWING_WITHDRAWN_QUESTION);
    }
  );

  it("ログインしていない人は、伏せることも戻すこともできない", async () => {
    await withdraw();
    const post = async (action: string) =>
      (await api(app))
        .post(`/api/themes/${themeId}/questions/${questionId}/${action}`)
        .send({ redactionReason: "理由" });

    expect((await post("redact")).status).toBe(401);
    expect(await leakingApis()).toEqual(APIS_SHOWING_WITHDRAWN_QUESTION);
    await redact();
    expect((await post("restore")).status).toBe(401);
    expect(await leakingApis()).toEqual([]);
  });

  it("URL のテーマに属さない論点は、伏せることも戻すこともできない", async () => {
    await withdraw();
    const ownThemeId = themeId;
    const otherThemeId = await createTheme(app, auth);

    themeId = otherThemeId;
    expect((await operate("redact", { redactionReason: "理由" })).status).toBe(
      404
    );
    themeId = ownThemeId;
    await redact();
    themeId = otherThemeId;
    expect((await operate("restore")).status).toBe(404);
  });
});

describe("書き出しと取り込み", () => {
  /** テーマを書き出し、題名を変えて取り込み、取り込んだ先の論点を返す */
  const exportAndImport = async () => {
    const file = await (await api(app))
      .get(`/api/themes/${themeId}/export`)
      .set("Authorization", auth)
      .expect(200);
    await (await api(app))
      .post("/api/themes/import")
      .set("Authorization", auth)
      .send({
        ...file.body,
        theme: {
          ...file.body.theme,
          title: "取り込んだテーマ",
          status: "active",
        },
      })
      .expect(201);
    const imported = await SharpQuestion.findOne({
      themeId: { $ne: themeId },
    }).lean();
    if (!imported) throw new Error("論点が取り込まれていません");
    // インポートしたテーマは非公開で始まることがあるため、参加者に見える状態にする
    await mongoose.connection
      .collection("themes")
      .updateOne({ _id: imported.themeId }, { $set: { status: "active" } });
    return imported;
  };

  it("伏せた論点は、取り込んだ先でも伏せたままで、元に戻せる", async () => {
    await withdraw();
    await redact();

    const imported = await exportAndImport();

    themeId = String(imported.themeId);
    questionId = String(imported._id);
    const details = await (await api(app)).get(
      participantPaths().questionDetails
    );
    expect(details.status).toBe(200);
    expect(details.body.question.redaction.reason).toBe(REDACTION_REASON);
    expect(await leakingApis()).toEqual([]);
    expect((await operate("restore")).status).toBe(200);
    expect(await leakingApis()).toContain("questionDetails");
  });

  it("元に戻した論点は、取り込んだ先でも文が見える", async () => {
    await withdraw();
    await redact();
    await operate("restore");

    const imported = await exportAndImport();

    themeId = String(imported.themeId);
    questionId = String(imported._id);
    expect(imported.redaction?.restoredAt).toBeInstanceOf(Date);
    expect(await leakingApis()).toContain("questionDetails");
  });
});
