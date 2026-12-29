/**
 * 意見（課題・解決策）を非公開にする操作の結合テスト（Issue #512）
 *
 * 目的: 非公開にした意見の文と ID、その意見から作ったものが、参加者に届く応答・通知と AI への入力の
 *       どこにも含まれないことを、本物の Express（app.ts）と MongoDB で確かめる。
 * 内容:
 *   - 参加者向けの API の応答の全体に、文も ID も含まれない。件数と理由の区分だけを返す
 *   - 非公開の意見から作ったものを、作り直すまで返さない。元に戻すと、非公開にする前と同じ応答になる
 *   - チャット・重要論点・レポート類・結び付け・埋め込みの AI への入力に含まれない
 *   - 管理者の確認を待つ意見（pending）も、参加者への応答・AI への入力に含まれない
 *   - 抽出では「抽出済みの意見」に残り、更新されても非公開のままで、参加者に通知しない
 *   - 操作できるのは管理者だけ。書き出して取り込んだ先でも非公開のままにする
 * 前提: LLM・python-service の呼び出しと、チャットの後の抽出だけを差し替える。Socket.IO は、送った内容を記録する偽物にする。
 */
import type { Express } from "express";
import mongoose from "mongoose";
import type { Server } from "socket.io";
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
  callLLM: vi.fn(),
}));
vi.mock("../../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn(async () => undefined),
}));
vi.mock(
  "../../services/embedding/embeddingService.js",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../services/embedding/embeddingService.js")
    >()),
    clusterProblems: vi.fn(),
    clusterVectors: vi.fn(),
    generateEmbeddings: vi.fn(),
    generateTransientEmbedding: vi.fn(async () => [0]),
    searchVectors: vi.fn(),
  })
);

import type { OpinionHidingReason } from "../../constants/opinionVisibility.js";
import ChatThread from "../../models/ChatThread.js";
import DebateAnalysis from "../../models/DebateAnalysis.js";
import Like from "../../models/Like.js";
import OtherOpinions from "../../models/OtherOpinions.js";
import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import QuestionVisualReport from "../../models/QuestionVisualReport.js";
import ReportExample from "../../models/ReportExample.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Solution from "../../models/Solution.js";
import Theme from "../../models/Theme.js";
import User from "../../models/User.js";
import {
  clusterProblems,
  clusterVectors,
  generateEmbeddings,
  searchVectors,
} from "../../services/embedding/embeddingService.js";
import { callLLM } from "../../services/llmService.js";
import { initSocketService } from "../../services/socketService.js";
import { generateDebateAnalysisTask } from "../../workers/debateAnalysisGenerator.js";
import {
  linkItemToQuestions,
  linkQuestionToAllItems,
} from "../../workers/linkingWorker.js";
import { generateOtherOpinions } from "../../workers/otherOpinionsGenerator.js";
import { generateSharpQuestions } from "../../workers/questionGenerator.js";
import { generateReportExample } from "../../workers/reportGenerator.js";
import { generateVisualReport } from "../../workers/visualReportGenerator.js";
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
const { processExtraction } = await vi.importActual<
  typeof import("../../workers/extractionWorker.js")
>("../../workers/extractionWorker.js");

type OpinionType = "problem" | "solution";

const AUTHOR = "uuid-意見を書いた佐藤さんの端末";
const READER = "uuid-読むだけの鈴木さんの端末";
/** 非公開にする内容。意見と、意見から作ったもののすべてに入れておき、応答に含まれないことを確かめる */
const SECRET = "山田太郎さんの病歴";
const OPEN_PROBLEM = "日陰が少ないと感じる。";
const OPEN_SOLUTION = "広場に木を植える。";

let auth: string;
let themeId: string;
let questionId: string;
let threadId: string;
/** ほかの参加者のスレッド。非公開にしない意見は、既定ではここから抽出したものとする */
let otherThreadId: mongoose.Types.ObjectId;
/** 非公開にする課題・解決策（論点に紐付いている）と、「その他の意見」の材料の課題 */
let secretIds: Record<OpinionType, string>;
let uncoveredProblemId: string;

/** Socket.IO で送った内容の記録 */
const emitted: { room: string; event: string; data: unknown }[] = [];
const createFakeIo = () => ({
  to: (room: string) => {
    const target = {
      except: () => target,
      emit: (event: string, data: unknown) => {
        // 本物の Socket.IO と同じく、送る時点で JSON にする
        emitted.push({ room, event, data: JSON.parse(JSON.stringify(data)) });
      },
    };
    return target;
  },
});

/** LLM の用途ごとの応答 */
let llmResponses: Record<string, (content: string) => unknown>;
const createLlmResponses = (): typeof llmResponses => ({
  chat: () => "AI の返事です。",
  linking: () => ({ is_relevant: false }),
  question_generation: () => ({
    questions: [{ question: "新しい論点は？", tagLine: "見出し", tags: [] }],
  }),
  cluster_stance: (content) => ({
    proposal: "",
    labels: [...content.matchAll(/^(\d+)\. （(?:課題|解決策)）/gm)].map(
      (match) => ({
        index: Number(match[1]),
        stance: "neutral",
      })
    ),
  }),
  question_generation_cluster: () => ({
    questions: [
      { clusterId: 0, question: "まとまりの論点は？", tagLine: "", tags: [] },
    ],
  }),
  debate_analysis: () => ({
    axes: [],
    agreementPoints: [],
    disagreementPoints: [{ text: "作り直した対立点", sources: ["P1", "S1"] }],
  }),
  report: () => ({
    introduction: "作り直したレポート",
    issues: [{ title: "題", description: "説明", sources: ["P1"] }],
  }),
  visual_report: () => "<p>作り直した図</p>",
  other_opinions: () => ({ groups: [] }),
});

/** LLM に渡した内容の全文。purpose を渡すと、その用途だけにする */
const llmInput = (purpose?: string): string =>
  JSON.stringify(
    vi
      .mocked(callLLM)
      .mock.calls.filter(
        ([, , , options]) => !purpose || options?.purpose === purpose
      )
      .map(([messages]) => messages)
  );

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  vi.clearAllMocks();
  emitted.length = 0;
  initSocketService(createFakeIo() as unknown as Server);
  llmResponses = createLlmResponses();
  vi.mocked(callLLM).mockImplementation(
    async (messages, _json, _model, options) => {
      const respond = llmResponses[options?.purpose ?? ""];
      if (!respond) {
        throw new Error(`想定していない用途です: ${options?.purpose}`);
      }
      return respond(
        messages.map(({ content }) => content).join("\n")
      ) as never;
    }
  );
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);
  await createOpinionsAndOutputs();
});

/** 意見を1件作る。createdMinutesAgo が大きいほど古い */
const createOpinion = async (
  type: OpinionType,
  statement: string,
  {
    relevanceScore,
    createdMinutesAgo = 0,
    sourceOriginId = otherThreadId,
  }: {
    relevanceScore?: number;
    createdMinutesAgo?: number;
    sourceOriginId?: mongoose.Types.ObjectId;
  } = {}
): Promise<string> => {
  const data = {
    statement,
    themeId,
    sourceOriginId,
    sourceType: "chat",
    createdAt: new Date(Date.now() - createdMinutesAgo * 60_000),
  };
  const opinion =
    type === "problem"
      ? await Problem.create(data)
      : await Solution.create(data);
  if (relevanceScore !== undefined) {
    await QuestionLink.create({
      questionId,
      linkedItemId: opinion._id,
      linkedItemType: type,
      linkedItemTypeModel: type === "problem" ? "Problem" : "Solution",
      linkType: type === "problem" ? "prompts_question" : "answers_question",
      relevanceScore,
    });
  }
  return String(opinion._id);
};

/** 公開中の論点に、非公開にする意見・ほかの意見・意見から作ったものを付ける */
const createOpinionsAndOutputs = async () => {
  const ownThreadId = new mongoose.Types.ObjectId();
  // 表示名は、無ければトップページを読むときにランダムに決まるため、先に決めておく
  const otherAuthor = "uuid-ほかの参加者の端末";
  await User.create([
    { userId: AUTHOR, displayName: "佐藤" },
    { userId: otherAuthor, displayName: "高橋" },
  ]);
  const otherThread = await ChatThread.create({
    userId: otherAuthor,
    themeId,
    messages: [{ role: "user", content: "広場が暑い" }],
  });
  otherThreadId = otherThread._id;
  const question = await SharpQuestion.create({
    themeId,
    questionText: "広場をどう使うか？",
    status: "published",
  });
  questionId = String(question._id);
  threadId = String(ownThreadId);
  secretIds = {
    problem: await createOpinion("problem", `${SECRET}（課題）が心配。`, {
      relevanceScore: 0.95,
      sourceOriginId: ownThreadId,
    }),
    solution: await createOpinion("solution", `${SECRET}（解決策）を配る。`, {
      relevanceScore: 0.95,
      sourceOriginId: ownThreadId,
    }),
  };
  await createOpinion("problem", OPEN_PROBLEM, { relevanceScore: 0.9 });
  await createOpinion("solution", OPEN_SOLUTION, { relevanceScore: 0.9 });
  uncoveredProblemId = await createOpinion(
    "problem",
    `${SECRET}（拾われなかった課題）も心配。`
  );
  await SharpQuestion.updateOne(
    { _id: questionId },
    {
      sourceProblemIds: [secretIds.problem],
      clusteringResults: { kmeans: [{ id: secretIds.problem, cluster: 0 }] },
    }
  );
  await Theme.updateOne(
    { _id: themeId },
    { clusteringResults: { kmeans: [{ id: secretIds.problem, cluster: 0 }] } }
  );

  const sources = {
    sourceProblemIds: [secretIds.problem],
    sourceSolutionIds: [secretIds.solution],
  };
  await DebateAnalysis.create({
    questionId,
    questionText: question.questionText,
    axes: [],
    agreementPoints: ["前の版の合意点"],
    disagreementPoints: [],
    version: 1,
  });
  await DebateAnalysis.create({
    questionId,
    questionText: question.questionText,
    axes: [],
    agreementPoints: [`${SECRET}（合意点）`],
    disagreementPoints: [],
    ...sources,
    version: 2,
  });
  await QuestionVisualReport.create({
    questionId,
    questionText: question.questionText,
    overallAnalysis: `<p>${SECRET}（イラストまとめ）</p>`,
    ...sources,
    version: 1,
  });
  // 材料の記録を加える前に作ったレポート（論点に紐付いた意見を材料とみなす）
  await ReportExample.collection.insertOne({
    questionId: question._id,
    introduction: `${SECRET}（市民意見レポート）`,
    issues: [],
    version: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await OtherOpinions.create({
    themeId,
    groups: [
      {
        summary: `${SECRET}（その他の意見）`,
        problemIds: [uncoveredProblemId],
      },
      { summary: "ベンチへの要望", problemIds: [] },
    ],
    recordsAllSources: true,
    version: 1,
  });
  await ChatThread.create({
    _id: ownThreadId,
    userId: AUTHOR,
    themeId,
    messages: [{ role: "user", content: `${SECRET}が心配です` }],
    extractedProblemIds: [secretIds.problem],
    extractedSolutionIds: [secretIds.solution],
  });
};

/** 管理者として、意見を1件だけ操作する */
const operate = async (
  action: "hide" | "restore",
  type: string,
  opinionId: string,
  body: object = {}
) =>
  (await api(app))
    .post(`/api/themes/${themeId}/opinions/${type}/${opinionId}/${action}`)
    .set("Authorization", auth)
    .send(body);

const hide = async (
  type: OpinionType,
  opinionId: string,
  reason: OpinionHidingReason = "personal_info"
) => {
  const res = await operate("hide", type, opinionId, { reason });
  expect(res.status).toBe(200);
  return res;
};
const restore = async (type: OpinionType, opinionId: string) =>
  expect((await operate("restore", type, opinionId)).status).toBe(200);

/** SECRET を含む意見をすべて非公開にする */
const hideAll = async () => {
  await hide("problem", secretIds.problem, "personal_info");
  await hide("solution", secretIds.solution, "defamation");
  await hide("problem", uncoveredProblemId, "personal_info");
};

/** 意見に関わる、参加者向けの読み取りの API */
const participantPaths = () => ({
  themeList: "/api/themes",
  theme: `/api/themes/${themeId}`,
  themeDetail: `/api/themes/${themeId}/detail`,
  themeTransparency: `/api/themes/${themeId}/transparency`,
  questionList: `/api/themes/${themeId}/questions`,
  questionDetails: `/api/themes/${themeId}/questions/${questionId}/details`,
  visualReport: `/api/themes/${themeId}/questions/${questionId}/visual-report`,
  problems: `/api/themes/${themeId}/problems`,
  solutions: `/api/themes/${themeId}/solutions`,
  topPage: "/api/top-page-data",
  threadByTheme: `/api/themes/${themeId}/chat/thread`,
  threadByQuestion: `/api/themes/${themeId}/chat/thread-by-question`,
});

/** 参加者向けの API を、ログインせずに読む */
const read = async (path: string, userId = READER) =>
  (await api(app)).get(path).query({ userId, questionId });

/** 応答に、SECRET か、SECRET を含む意見の ID を含む API の名前 */
const leakingApis = async (): Promise<string[]> => {
  const markers = [SECRET, uncoveredProblemId, ...Object.values(secretIds)];
  const leaking = [];
  for (const [name, path] of Object.entries(participantPaths())) {
    const res = await read(path);
    if (markers.some((marker) => res.text.includes(marker))) {
      leaking.push(name);
    }
  }
  return leaking;
};

/** 非公開にする前に、SECRET が届く API。ここから届かなくなることを確かめる */
const APIS_SHOWING_OPINIONS = [
  "themeDetail",
  "questionDetails",
  "visualReport",
  "problems",
  "solutions",
  "topPage",
];

const readThemeDetail = async () =>
  (await read(participantPaths().themeDetail)).body;
const readQuestionDetails = async () =>
  (await read(participantPaths().questionDetails)).body;

const send = async (body: object, userId = READER) =>
  (await api(app))
    .post(`/api/themes/${themeId}/chat/messages`)
    .send({ userId, message: "話したい", ...body });

describe("非公開の意見が参加者に届かないこと", () => {
  it("非公開にすると、どの API の応答にも、文と ID が含まれない", async () => {
    expect(await leakingApis()).toEqual(APIS_SHOWING_OPINIONS);

    await hideAll();

    expect(await leakingApis()).toEqual([]);
  });

  it("管理者としてログインして参加者の画面を開いても、テーマの設定以外に非公開の意見は出ない", async () => {
    await hideAll();
    const paths = participantPaths();

    for (const path of [paths.themeDetail, paths.questionDetails]) {
      const res = await (await api(app)).get(path).set("Authorization", auth);
      expect(res.status).toBe(200);
      expect(res.text).not.toContain(SECRET);
    }
  });

  it("テーマのページは、件数と理由の区分だけを返し、論点ごとの件数にも数えない", async () => {
    const before = await readThemeDetail();
    expect(before.hiddenOpinions).toEqual({
      total: 0,
      byReason: {
        personal_info: 0,
        defamation: 0,
        author_request: 0,
        other: 0,
      },
    });
    expect(before.keyQuestions[0]).toMatchObject({
      issueCount: 2,
      solutionCount: 2,
    });

    await hideAll();

    const detail = await readThemeDetail();
    expect(detail.hiddenOpinions).toEqual({
      total: 3,
      byReason: {
        personal_info: 2,
        defamation: 1,
        author_request: 0,
        other: 0,
      },
    });
    expect(
      detail.issues.map((p: { statement: string }) => p.statement)
    ).toEqual([OPEN_PROBLEM]);
    expect(detail.keyQuestions[0]).toMatchObject({
      issueCount: 1,
      solutionCount: 1,
    });
    expect(
      detail.otherOpinions.groups.map((g: { summary: string }) => g.summary)
    ).toEqual(["ベンチへの要望"]);
    const topPage = (await read(participantPaths().topPage)).body;
    expect(topPage.latestQuestions[0]).toMatchObject({
      issueCount: 1,
      solutionCount: 1,
    });
  });

  it("重要論点は、非公開の意見を除いた件数の多い順に並べる", async () => {
    const other = await SharpQuestion.create({
      themeId,
      questionText: "通路をどう使うか？",
      status: "published",
    });
    const firstQuestionId = questionId;
    questionId = String(other._id);
    for (const statement of ["通路が狭い。", "通路が暗い。", "看板が多い。"]) {
      await createOpinion("problem", statement, { relevanceScore: 0.9 });
    }
    const order = async () =>
      (await readThemeDetail()).keyQuestions.map((q: { _id: string }) => q._id);
    expect(await order()).toEqual([firstQuestionId, String(other._id)]);

    await hideAll();

    expect(await order()).toEqual([String(other._id), firstQuestionId]);
  });

  it("論点のページは、対話の人数と件数にも数えず、作ったものを返さないことを伝える", async () => {
    expect(await readQuestionDetails()).toMatchObject({
      participantCount: 2,
      dialogueCount: 4,
      visualReportCreatedAt: expect.any(String),
      withheldOutputs: { debate: false, report: false, visual: false },
    });

    await hideAll();

    const page = await readQuestionDetails();
    expect(page).toMatchObject({
      participantCount: 1,
      dialogueCount: 2,
      // 前の版に戻さない
      debateData: null,
      reportExample: null,
      visualReport: null,
      visualReportCreatedAt: null,
      withheldOutputs: { debate: true, report: true, visual: true },
    });
    expect((await read(participantPaths().visualReport)).status).toBe(404);
  });

  it.each(["problem", "solution"] as const)(
    "%s だけを非公開にして元に戻すと、参加者への応答は非公開にする前と同じになる",
    async (type) => {
      const readAll = async () => {
        const bodies = [];
        for (const path of Object.values(participantPaths())) {
          bodies.push((await read(path)).body);
        }
        return bodies;
      };
      const before = await readAll();
      await hide(type, secretIds[type]);
      expect((await readQuestionDetails()).withheldOutputs).toEqual({
        debate: true,
        report: true,
        visual: true,
      });

      await restore(type, secretIds[type]);

      expect(await readAll()).toEqual(before);
    }
  );

  it("トップページは、非公開の意見を除いてから、新しい 15 件を選ぶ", async () => {
    const hiddenIds = [];
    for (let i = 0; i < 15; i++) {
      hiddenIds.push(await createOpinion("problem", `${SECRET}${i}`));
    }
    await createOpinion("problem", "古い意見", { createdMinutesAgo: 60 });
    const texts = async () =>
      (await read(participantPaths().topPage)).body.latestOpinions.map(
        (opinion: { text: string }) => opinion.text
      );
    expect(await texts()).not.toContain("古い意見");

    for (const id of hiddenIds) await hide("problem", id);
    await hideAll();

    expect(await texts()).toEqual(
      expect.arrayContaining(["古い意見", OPEN_PROBLEM, OPEN_SOLUTION])
    );
  });

  it.each(["problem", "solution"] as const)(
    "非公開の %s への「気になる」は、取得も切り替えも 404 にする",
    async (type) => {
      const path = `/api/likes/${type}/${secretIds[type]}`;
      const toggle = async () =>
        (await api(app)).post(path).send({ userId: READER });
      expect((await toggle()).status).toBe(201);
      await hide(type, secretIds[type]);

      expect((await toggle()).status).toBe(404);
      expect((await read(path)).status).toBe(404);
      expect(await Like.countDocuments()).toBe(1);

      await restore(type, secretIds[type]);
      expect((await read(path)).body).toEqual({ liked: true, count: 1 });
    }
  );

  it("書き手本人は、自分の会話と抽出した意見を読める。非公開にした記録は返さない", async () => {
    await hideAll();
    const base = `/api/themes/${themeId}/chat/threads/${threadId}`;

    expect((await read(`${base}/messages`, AUTHOR)).text).toContain(SECRET);
    const extractions = await read(`${base}/extractions`, AUTHOR);
    expect(extractions.body.problems[0].statement).toContain(SECRET);
    for (const field of ["hiding", "visibility", "hiddenAt", "personal_info"]) {
      expect(extractions.text).not.toContain(field);
    }
    expect((await read(`${base}/extractions`)).status).toBe(404);
  });

  it("非公開の意見に反応して抽出された公開の意見から、非公開の意見の ID は分からない", async () => {
    await Problem.updateOne(
      { statement: OPEN_PROBLEM },
      { originOpinion: { type: "problem", id: secretIds.problem } }
    );

    await hideAll();

    expect(await leakingApis()).toEqual([]);
  });

  it("非公開にしたこと・元に戻したことを、文も ID も入れずにテーマのルームへ知らせる", async () => {
    await hide("problem", secretIds.problem);
    await restore("problem", secretIds.problem);

    const notified = emitted.filter(
      ({ event }) => event === "opinions-changed"
    );
    expect(notified).toEqual([
      {
        room: `theme:${themeId}`,
        event: "opinions-changed",
        data: { themeId },
      },
      {
        room: `theme:${themeId}`,
        event: "opinions-changed",
        data: { themeId },
      },
    ]);
  });

  it("テーマの ID を大文字で指定しても、テーマのルームへ知らせる", async () => {
    const res = await (await api(app))
      .post(
        `/api/themes/${themeId.toUpperCase()}/opinions/problem/${secretIds.problem}/hide`
      )
      .set("Authorization", auth)
      .send({ reason: "other" });

    expect(res.status).toBe(200);
    expect(emitted.map(({ room }) => room)).toEqual([`theme:${themeId}`]);
  });

  it("通知に失敗しても、非公開にする操作は成功する", async () => {
    initSocketService(null as unknown as Server);

    await hide("problem", secretIds.problem);

    expect((await readThemeDetail()).hiddenOpinions.total).toBe(1);
  });
});

describe("AI への入力に含まれないこと", () => {
  it.each([
    ["論点のチャット", () => ({ context: "question", questionId })],
    ["テーマ全体のチャット", () => ({})],
  ])("%s の参考意見に含めない", async (_name, body) => {
    expect((await send(body())).status).toBe(200);
    expect(llmInput("chat")).toContain(`${SECRET}（課題）`);
    expect(llmInput("chat")).toContain(`${SECRET}（解決策）`);
    vi.mocked(callLLM).mockClear();
    await hideAll();

    expect((await send(body())).status).toBe(200);

    expect(llmInput("chat")).not.toContain(SECRET);
    expect(llmInput("chat")).toContain(OPEN_PROBLEM);
    expect(llmInput("chat")).toContain(OPEN_SOLUTION);
  });

  it.each([
    ["論点のチャット（15件まで）", () => ({ context: "question", questionId })],
    ["テーマ全体のチャット（10件まで）", () => ({})],
  ])("%s で、非公開の意見が件数の枠を使わない", async (_name, body) => {
    const hiddenIds = [];
    for (let i = 0; i < 20; i++) {
      hiddenIds.push(
        await createOpinion("problem", `${SECRET}${i}`, { relevanceScore: 1 })
      );
    }
    await Problem.updateMany(
      { _id: { $in: hiddenIds } },
      {
        visibility: "hidden",
        hiding: { reason: "other", hiddenAt: new Date() },
      }
    );
    await hideAll();

    expect((await send(body())).status).toBe(200);

    expect(llmInput("chat")).toContain(OPEN_PROBLEM);
    expect(llmInput("chat")).not.toContain(SECRET);
  });

  it("非公開の意見と、それを含む「その他の意見」を起点に、会話を始められない", async () => {
    await hideAll();
    const version = await OtherOpinions.findOne().orFail();
    const origins = [
      { type: "problem", id: secretIds.problem },
      { type: "solution", id: secretIds.solution },
      { type: "otherOpinion", id: String(version.groups[0]._id) },
    ];

    for (const origin of origins) {
      const res = await send({
        message: undefined,
        origin: { ...origin, reaction: "agree" },
      });
      expect(res.status).toBe(404);
    }
    const own = await send(
      {
        message: undefined,
        origin: { type: "problem", id: secretIds.problem, reaction: "amend" },
      },
      AUTHOR
    );
    expect(own.status).toBe(404);
    expect(callLLM).not.toHaveBeenCalled();
  });

  it("先に始めていた会話の続きでも、起点の文を AI に渡さない", async () => {
    const version = await OtherOpinions.findOne().orFail();
    const origins = [
      { type: "problem", id: secretIds.problem },
      { type: "otherOpinion", id: String(version.groups[0]._id) },
    ];
    for (const [i, origin] of origins.entries()) {
      const started = await send(
        { message: undefined, origin: { ...origin, reaction: "agree" } },
        `${READER}${i}`
      );
      expect(started.status).toBe(200);
      expect(llmInput("chat")).toContain("起点の意見");
      expect(llmInput("chat")).toContain(SECRET);
    }
    await hideAll();
    vi.mocked(callLLM).mockClear();

    for (const i of origins.keys()) {
      expect((await send({}, `${READER}${i}`)).status).toBe(200);
    }

    expect(callLLM).toHaveBeenCalledTimes(2);
    expect(llmInput("chat")).not.toContain(SECRET);
  });

  it("重要論点を、課題の全件から作るときに使わない", async () => {
    await hideAll();

    await generateSharpQuestions(themeId);

    expect(llmInput("question_generation")).toContain(OPEN_PROBLEM);
    expect(llmInput()).not.toContain(SECRET);
  });

  it("重要論点を、クラスタに分けて作るときに、分け方・立場の判定・代表の意見に使わない", async () => {
    await Theme.updateOne(
      { _id: themeId },
      { questionGenerationMethod: "clustering" }
    );
    for (const statement of ["ベンチが足りない。", "夜は暗い。"]) {
      await createOpinion("problem", statement);
    }
    vi.mocked(clusterProblems).mockImplementation(
      async (items, _model, _seed, assigned) => ({
        nClusters: 1,
        seed: 0,
        clusters: [
          {
            label: 0,
            memberIds: items.map(({ id }) => id),
            assignedIds: (assigned ?? []).map(({ id }) => id),
          },
        ],
        coordinates: items.map(({ id }) => ({ id, x: 0, y: 0 })),
      })
    );
    await hideAll();

    await generateSharpQuestions(themeId);

    expect(JSON.stringify(vi.mocked(clusterProblems).mock.calls)).not.toContain(
      SECRET
    );
    expect(llmInput("cluster_stance")).toContain(OPEN_SOLUTION);
    expect(llmInput("question_generation_cluster")).toContain(OPEN_PROBLEM);
    expect(llmInput()).not.toContain(SECRET);

    // 散布図を作った後に非公開にした課題は、管理者に、状態を添えて返す
    const hiddenLater = await Problem.findOne({ statement: "夜は暗い。" });
    await hide("problem", String(hiddenLater?._id));
    const map = await (await api(app))
      .get(`/api/themes/${themeId}/questions/cluster-map`)
      .set("Authorization", auth);
    const visibilityByText = Object.fromEntries(
      map.body.clusterMap.points.map(
        (point: { text: string; visibility: string }) => [
          point.text,
          point.visibility,
        ]
      )
    );
    expect(visibilityByText).toMatchObject({
      "夜は暗い。": "hidden",
      "ベンチが足りない。": "public",
    });
  });

  it("論点まとめ・市民意見レポート・イラストまとめに使わず、作り直すとまた参加者に見える", async () => {
    await hideAll();

    await generateDebateAnalysisTask(questionId);
    await generateReportExample(questionId);
    await generateVisualReport(questionId);

    for (const purpose of ["debate_analysis", "report", "visual_report"]) {
      expect(llmInput(purpose)).toContain(OPEN_PROBLEM);
      expect(llmInput(purpose)).toContain(OPEN_SOLUTION);
      expect(llmInput(purpose)).not.toContain(SECRET);
    }
    const page = await readQuestionDetails();
    expect(page).toMatchObject({
      debateData: { disagreementPoints: ["作り直した対立点"] },
      reportExample: { introduction: "作り直したレポート" },
      visualReport: "<p>作り直した図</p>",
      withheldOutputs: { debate: false, report: false, visual: false },
    });
    expect(await leakingApis()).toEqual([]);
  });

  it.each(["problem", "solution"] as const)(
    "作った後に %s だけを非公開にしても、それを材料にしたまとめをどれも見せない",
    async (type) => {
      await generateDebateAnalysisTask(questionId);
      await generateReportExample(questionId);
      await generateVisualReport(questionId);
      expect((await readQuestionDetails()).withheldOutputs).toEqual({
        debate: false,
        report: false,
        visual: false,
      });

      await hide(type, secretIds[type]);

      expect((await readQuestionDetails()).withheldOutputs).toEqual({
        debate: true,
        report: true,
        visual: true,
      });
    }
  );

  it("「その他の意見」に使わない", async () => {
    await hideAll();
    await createOpinion("problem", "ベンチが足りない。");

    await generateOtherOpinions(themeId);

    expect(llmInput("other_opinions")).toContain("ベンチが足りない。");
    expect(llmInput()).not.toContain(SECRET);
  });

  it("AI が1件の意見を「その他の意見」の2つのグループに入れても、非公開にするとどちらの要約も見せない", async () => {
    const benchId = await createOpinion("problem", "ベンチが足りない。");
    llmResponses.other_opinions = () => ({
      groups: [
        { summary: `${SECRET}の要約`, memberIds: [uncoveredProblemId] },
        {
          summary: `ベンチと${SECRET}の要約`,
          memberIds: [benchId, uncoveredProblemId],
        },
      ],
    });
    await generateOtherOpinions(themeId);
    expect((await readThemeDetail()).otherOpinions.groups).toHaveLength(2);

    await hide("problem", uncoveredProblemId);

    expect((await readThemeDetail()).otherOpinions.groups).toEqual([]);
  });

  it("生成している間に非公開になったら、できあがったものを参加者に見せない", async () => {
    const hideWhileGenerating = (response: unknown) => async () => {
      await Problem.updateOne(
        { _id: secretIds.problem },
        {
          visibility: "hidden",
          hiding: { reason: "other", hiddenAt: new Date() },
        }
      );
      return response;
    };
    const responses = createLlmResponses();
    for (const purpose of ["debate_analysis", "report", "visual_report"]) {
      llmResponses[purpose] = hideWhileGenerating(responses[purpose](""));
      await Problem.updateOne(
        { _id: secretIds.problem },
        { $unset: { visibility: 1, hiding: 1 } }
      );
      if (purpose === "debate_analysis") {
        await generateDebateAnalysisTask(questionId);
      } else if (purpose === "report") {
        await generateReportExample(questionId);
      } else {
        await generateVisualReport(questionId);
      }
    }

    // 前提: 新しい版は保存されている
    expect(await ReportExample.countDocuments()).toBe(2);
    expect(await DebateAnalysis.countDocuments()).toBe(3);
    expect(await QuestionVisualReport.countDocuments()).toBe(2);
    expect(await readQuestionDetails()).toMatchObject({
      debateData: null,
      reportExample: null,
      visualReport: null,
      withheldOutputs: { debate: true, report: true, visual: true },
    });
  });

  it("埋め込みを作るときに送らず、管理者の検索とクラスタリングには状態を添える", async () => {
    vi.mocked(generateEmbeddings).mockResolvedValue({
      status: "success",
      generatedCount: 1,
      collectionCount: 1,
      errors: [],
    });
    await hideAll();
    const post = async (path: string, body: object = {}) =>
      (await api(app)).post(path).set("Authorization", auth).send(body);

    for (const base of [
      `/api/themes/${themeId}`,
      `/api/questions/${questionId}`,
    ]) {
      expect((await post(`${base}/embeddings/generate`)).status).toBe(200);
    }

    const embedded = JSON.stringify(vi.mocked(generateEmbeddings).mock.calls);
    expect(embedded).toContain(OPEN_PROBLEM);
    expect(embedded).not.toContain(SECRET);

    // 非公開にする前に埋め込みを作っていた意見が、検索に当たる
    vi.mocked(searchVectors).mockResolvedValue({
      results: [{ id: secretIds.problem, similarity: 0.9 }],
    } as never);
    for (const base of [
      `/api/themes/${themeId}`,
      `/api/questions/${questionId}`,
    ]) {
      const found = await (await api(app))
        .get(`${base}/search`)
        .query({ queryText: "病歴", itemType: "problem" })
        .set("Authorization", auth);
      expect(found.body[0]).toMatchObject({
        id: secretIds.problem,
        visibility: "hidden",
      });
    }
    vi.mocked(clusterVectors).mockResolvedValue({
      clusters: [{ id: secretIds.problem, cluster: 0 }],
    });
    const clustered = await post(`/api/themes/${themeId}/cluster`, {
      itemType: "problem",
    });
    expect(clustered.body.clusters[0]).toMatchObject({ visibility: "hidden" });
  });
});

describe("確認待ちの意見が、参加者にも AI にも届かないこと", () => {
  /** SECRET を含む意見をすべて、管理者の確認待ちにする */
  const holdAll = async () => {
    const ids = [...Object.values(secretIds), uncoveredProblemId];
    await Problem.updateMany({ _id: { $in: ids } }, { visibility: "pending" });
    await Solution.updateMany({ _id: { $in: ids } }, { visibility: "pending" });
  };

  it("参加者向けのどの API の応答にも、文と ID が含まれず、非公開の件数にも、論点ごとの件数・人数にも数えない", async () => {
    await holdAll();

    expect(await leakingApis()).toEqual([]);
    const detail = await readThemeDetail();
    expect(detail.hiddenOpinions.total).toBe(0);
    expect(detail.keyQuestions[0]).toMatchObject({
      issueCount: 1,
      solutionCount: 1,
    });
    const topPage = (await read(participantPaths().topPage)).body;
    expect(topPage.latestQuestions[0]).toMatchObject({
      issueCount: 1,
      solutionCount: 1,
    });
    expect(await readQuestionDetails()).toMatchObject({
      participantCount: 1,
      dialogueCount: 2,
      withheldOutputs: { debate: true, report: true, visual: true },
    });
  });

  it("「気になる」を付けることも、起点に会話を始めることもできない", async () => {
    await holdAll();

    for (const type of ["problem", "solution"] as const) {
      const like = await (await api(app))
        .post(`/api/likes/${type}/${secretIds[type]}`)
        .send({ userId: READER });
      expect(like.status).toBe(404);
      const chat = await send({
        message: undefined,
        origin: { type, id: secretIds[type], reaction: "agree" },
      });
      expect(chat.status).toBe(404);
    }
    expect(callLLM).not.toHaveBeenCalled();
  });

  it("チャット・重要論点・まとめ・その他の意見・結び付け・埋め込みの、どの AI への入力にも含まれず、結び付けの通知も出さない", async () => {
    vi.mocked(generateEmbeddings).mockResolvedValue({
      status: "success",
      generatedCount: 1,
      collectionCount: 1,
      errors: [],
    });
    await createOpinion("problem", "ベンチが足りない。");
    await holdAll();
    emitted.length = 0;

    await linkItemToQuestions(secretIds.problem, "problem");
    await linkItemToQuestions(secretIds.solution, "solution");
    expect(callLLM).not.toHaveBeenCalled();
    expect(emitted).toEqual([]);

    await linkQuestionToAllItems(questionId);
    expect((await send({})).status).toBe(200);
    expect((await send({ context: "question", questionId })).status).toBe(200);
    await generateSharpQuestions(themeId);
    await generateDebateAnalysisTask(questionId);
    await generateReportExample(questionId);
    await generateVisualReport(questionId);
    await generateOtherOpinions(themeId);
    for (const base of [
      `/api/themes/${themeId}`,
      `/api/questions/${questionId}`,
    ]) {
      await (await api(app))
        .post(`${base}/embeddings/generate`)
        .set("Authorization", auth)
        .send({})
        .expect(200);
    }

    // 前提: どの用途でも、公開の意見は AI に渡っている
    for (const purpose of [
      "linking",
      "chat",
      "question_generation",
      "debate_analysis",
      "report",
      "visual_report",
    ]) {
      expect(llmInput(purpose)).toContain(OPEN_PROBLEM);
    }
    expect(llmInput("other_opinions")).toContain("ベンチが足りない。");
    const embedded = JSON.stringify(vi.mocked(generateEmbeddings).mock.calls);
    expect(embedded).toContain(OPEN_PROBLEM);

    expect(llmInput()).not.toContain(SECRET);
    expect(embedded).not.toContain(SECRET);
    expect(JSON.stringify(emitted)).not.toContain(SECRET);
    expect(await leakingApis()).toEqual([]);
  });

  it.each(["llm", "clustering"])(
    "公開中の課題が無いとき（%s）、確認待ちがあることを伝えて、重要論点の生成を断る",
    async (method) => {
      await Theme.updateOne(
        { _id: themeId },
        { questionGenerationMethod: method }
      );
      await Problem.updateMany({}, { visibility: "pending" });

      await expect(generateSharpQuestions(themeId)).rejects.toThrow(
        "確認待ちの課題が 3 件あります"
      );
      expect(callLLM).not.toHaveBeenCalled();
      expect(clusterProblems).not.toHaveBeenCalled();
    }
  );
});

describe("重要論点への結び付け", () => {
  it("非公開の意見は AI に渡さず、参加者にも通知しない", async () => {
    await hideAll();
    emitted.length = 0;

    await linkItemToQuestions(secretIds.problem, "problem");
    await linkItemToQuestions(secretIds.solution, "solution");
    expect(callLLM).not.toHaveBeenCalled();
    expect(emitted).toEqual([]);

    await linkQuestionToAllItems(questionId);
    expect(llmInput("linking")).toContain(OPEN_PROBLEM);
    expect(llmInput("linking")).toContain(OPEN_SOLUTION);
    expect(llmInput()).not.toContain(SECRET);
  });

  it("結び付けの途中で非公開になった意見の文を、通知しない", async () => {
    llmResponses.linking = async () => {
      await Problem.updateOne(
        { _id: secretIds.problem },
        {
          visibility: "hidden",
          hiding: { reason: "other", hiddenAt: new Date() },
        }
      );
      return { is_relevant: false };
    };

    await linkItemToQuestions(secretIds.problem, "problem");

    expect(callLLM).toHaveBeenCalledTimes(1);
    expect(emitted).toEqual([]);
  });

  it("結び付けの順番を待つ間に非公開になった意見を、AI に渡さない", async () => {
    // 前提: 同時に結び付ける件数の上限より多い意見の後ろに、非公開にする意見が並ぶ
    for (let i = 0; i < 30; i++) {
      await createOpinion("problem", `公開の課題${i}。`);
    }
    const waitingId = await createOpinion("problem", `${SECRET}（順番待ち）。`);
    llmResponses.linking = async () => {
      await Problem.updateOne({ _id: waitingId }, { visibility: "hidden" });
      return { is_relevant: false };
    };

    await linkQuestionToAllItems(questionId);

    expect(llmInput("linking")).toContain("公開の課題29。");
    expect(llmInput("linking")).not.toContain("順番待ち");
  });

  it("論点を1つずつ調べる間に非公開になった意見を、残りの論点では AI に渡さない", async () => {
    await SharpQuestion.create({
      themeId,
      questionText: "2つ目の論点は？",
      status: "published",
    });
    llmResponses.linking = async () => {
      await Problem.updateOne(
        { _id: secretIds.problem },
        { visibility: "hidden" }
      );
      return { is_relevant: false };
    };

    await linkItemToQuestions(secretIds.problem, "problem");

    expect(callLLM).toHaveBeenCalledTimes(1);
  });

  it("元に戻すと、非公開の間に作った論点にも結び付ける", async () => {
    await hide("problem", secretIds.problem);
    const added = await SharpQuestion.create({
      themeId,
      questionText: "非公開の間に作った論点は？",
      status: "published",
    });
    llmResponses.linking = () => ({
      is_relevant: true,
      relevanceScore: 0.9,
      rationale: "関連がある",
    });

    await restore("problem", secretIds.problem);

    await vi.waitFor(async () =>
      expect(
        await QuestionLink.exists({
          questionId: added._id,
          linkedItemId: secretIds.problem,
        })
      ).not.toBeNull()
    );
  });
});

describe("意見の抽出", () => {
  const extract = () =>
    processExtraction({
      data: { sourceType: "chat", sourceOriginId: threadId },
    });

  it("非公開の意見を「抽出済み」として見せ続け、更新されても非公開のままで、参加者に通知しない", async () => {
    await hideAll();
    emitted.length = 0;
    llmResponses.extraction_chat = () => ({
      additions: [],
      updates: [
        {
          id: secretIds.problem,
          type: "problem",
          statement: `${SECRET}（書き換えた課題）が心配。`,
        },
      ],
    });

    await extract();

    const input = llmInput("extraction_chat");
    expect(input).toContain(`ID: ${secretIds.problem}, Statement: ${SECRET}`);
    expect(input).toContain(`ID: ${secretIds.solution}, Statement: ${SECRET}`);
    const updated = await Problem.findById(secretIds.problem).orFail();
    expect(updated.statement).toContain("書き換えた課題");
    expect(updated.visibility).toBe("hidden");
    expect(updated.hiding?.reason).toBe("personal_info");
    // 更新の後に起動する結び付けが終わるまで待つ
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(llmInput("linking")).toBe("[]");
    expect(emitted).toEqual([]);
    expect(await leakingApis()).toEqual([]);
  });

  it("自分の意見を直す会話の続きでも、起点の非公開の意見を「抽出済み」として見せる", async () => {
    const thread = await ChatThread.create({
      userId: AUTHOR,
      themeId,
      questionId,
      messages: [
        {
          role: "user",
          content: "この意見を直す・足す",
          origin: {
            type: "problem",
            id: secretIds.problem,
            reaction: "amend",
          },
        },
      ],
    });
    await hideAll();
    llmResponses.extraction_chat = () => ({ additions: [], updates: [] });

    await processExtraction({
      data: { sourceType: "chat", sourceOriginId: String(thread._id) },
    });

    expect(llmInput("extraction_chat")).toContain(
      `ID: ${secretIds.problem}, Statement: ${SECRET}`
    );
  });

  it("自分の意見を直した後に別の意見へ反応しても、直した非公開の意見を「抽出済み」として見せる", async () => {
    const reactedId = await createOpinion("problem", "ベンチが足りない。");
    const thread = await ChatThread.create({
      userId: AUTHOR,
      themeId,
      questionId,
      messages: [
        {
          role: "user",
          content: "この意見を直す・足す",
          origin: {
            type: "solution",
            id: secretIds.solution,
            reaction: "amend",
          },
        },
        {
          role: "user",
          content: "私もそう思う",
          origin: { type: "problem", id: reactedId, reaction: "agree" },
        },
      ],
    });
    await hideAll();
    llmResponses.extraction_chat = () => ({ additions: [], updates: [] });

    await processExtraction({
      data: { sourceType: "chat", sourceOriginId: String(thread._id) },
    });

    expect(llmInput("extraction_chat")).toContain(
      `ID: ${secretIds.solution}, Statement: ${SECRET}`
    );
  });
});

describe("管理者の操作", () => {
  const listOpinions = async () =>
    (await api(app))
      .get(`/api/themes/${themeId}/opinions`)
      .set("Authorization", auth);

  it("すべての意見を、状態とともに新しい順に返す", async () => {
    const oldest = await createOpinion("solution", "いちばん古い意見", {
      createdMinutesAgo: 60,
    });
    await hide("problem", secretIds.problem, "author_request");

    const { opinions } = (await listOpinions()).body;

    expect(opinions).toHaveLength(6);
    expect(opinions.at(-1)).toEqual({
      _id: oldest,
      type: "solution",
      statement: "いちばん古い意見",
      createdAt: expect.any(String),
      version: 1,
      visibility: "public",
    });
    const times = opinions.map((o: { createdAt: string }) =>
      Date.parse(o.createdAt)
    );
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(
      opinions.find((o: { _id: string }) => o._id === secretIds.problem)
    ).toEqual({
      _id: secretIds.problem,
      type: "problem",
      statement: `${SECRET}（課題）が心配。`,
      createdAt: expect.any(String),
      version: 1,
      visibility: "hidden",
      hiding: { reason: "author_request", hiddenAt: expect.any(String) },
    });
  });

  it("一覧には、ほかのテーマの意見を含めない。テーマの ID が不正なら 400、無ければ 404 を返す", async () => {
    const otherThemeId = await createTheme(app, auth);
    for (const Model of [Problem, Solution] as mongoose.Model<unknown>[]) {
      await Model.create({
        statement: "ほかのテーマの意見",
        themeId: otherThemeId,
        sourceOriginId: otherThreadId,
        sourceType: "chat",
      });
    }

    expect((await listOpinions()).body.opinions).toHaveLength(5);
    const statusOf = async (id: string) =>
      (
        await (
          await api(app)
        )
          .get(`/api/themes/${id}/opinions`)
          .set("Authorization", auth)
      ).status;
    expect(await statusOf("不正")).toBe(400);
    expect(await statusOf(String(new mongoose.Types.ObjectId()))).toBe(404);
  });

  it("課題・解決策の一覧の API は、管理者には非公開のものも状態とともに返す", async () => {
    await hideAll();
    const paths = participantPaths();

    for (const [path, id, reason] of [
      [paths.problems, secretIds.problem, "personal_info"],
      [paths.solutions, secretIds.solution, "defamation"],
    ]) {
      const res = await (await api(app)).get(path).set("Authorization", auth);
      const found = res.body.find((o: { _id: string }) => o._id === id);
      expect(found).toMatchObject({
        visibility: "hidden",
        hiding: { reason, hiddenAt: expect.any(String) },
      });
      expect(found.hiding).not.toHaveProperty("hiddenBy");
    }
  });

  it("非公開にすると、更新後の意見と、作り直しが要るものを返す", async () => {
    // 前提: 非公開にする意見を材料にしていない論点は、一覧に出ない
    await SharpQuestion.create({
      themeId,
      questionText: "ほかの論点は？",
      status: "published",
    });

    const linked = await hide("problem", secretIds.problem);

    expect(linked.body).toEqual({
      _id: secretIds.problem,
      type: "problem",
      statement: `${SECRET}（課題）が心配。`,
      createdAt: expect.any(String),
      version: 1,
      visibility: "hidden",
      hiding: { reason: "personal_info", hiddenAt: expect.any(String) },
      staleOutputs: [
        {
          questionId,
          questionText: "広場をどう使うか？",
          debate: true,
          report: true,
          visual: true,
        },
      ],
      otherOpinionsStale: false,
      derivedOpinions: [],
    });
    expect((await hide("problem", uncoveredProblemId)).body).toMatchObject({
      staleOutputs: [],
      otherOpinionsStale: true,
    });
  });

  it("作り直しが要るものを調べられなければ、非公開にせずに失敗を返し、やり直せる", async () => {
    vi.spyOn(OtherOpinions, "findOne").mockImplementationOnce(() => {
      throw new Error("DB に接続できない");
    });

    const failed = await operate("hide", "problem", secretIds.problem, {
      reason: "personal_info",
    });

    expect(failed.status).toBe(500);
    expect((await readThemeDetail()).hiddenOpinions.total).toBe(0);
    expect((await hide("problem", secretIds.problem)).status).toBe(200);
  });

  it("元に戻しても、非公開にした記録と戻した記録を残し、もう一度非公開にできる", async () => {
    await hide("problem", secretIds.problem, "defamation");

    const restored = await operate("restore", "problem", secretIds.problem);

    expect(restored.body).toEqual({
      _id: secretIds.problem,
      type: "problem",
      statement: `${SECRET}（課題）が心配。`,
      createdAt: expect.any(String),
      version: 1,
      visibility: "public",
      // 非公開の間に文が変わっていないので、作り直しが要るものは無い
      staleOutputs: [],
      otherOpinionsStale: false,
    });
    const admin = await mongoose.connection.collection("adminusers").findOne();
    const stored = await Problem.findById(secretIds.problem).lean();
    expect(stored?.hiding).toEqual({
      reason: "defamation",
      hiddenAt: expect.any(Date),
      hiddenBy: admin?._id,
      hiddenVersion: 1,
      restoredAt: expect.any(Date),
      restoredBy: admin?._id,
    });
    expect(stored?.outputsStaleBefore).toBeUndefined();

    await hide("problem", secretIds.problem, "other");
    const again = await Problem.findById(secretIds.problem).lean();
    expect(again?.hiding?.reason).toBe("other");
    expect(again?.hiding?.restoredAt).toBeUndefined();
  });

  it.each(["problem", "solution"] as const)(
    "すでに非公開の %s を非公開にすることも、公開のものを戻すこともできない（409）",
    async (type) => {
      const id = secretIds[type];
      const read = async () =>
        type === "problem"
          ? await Problem.findById(id).lean()
          : await Solution.findById(id).lean();
      expect((await operate("restore", type, id)).status).toBe(409);
      expect((await read())?.hiding).toBeUndefined();
      await hide(type, id, "defamation");

      const again = await operate("hide", type, id, { reason: "other" });

      expect(again.status).toBe(409);
      expect((await read())?.hiding?.reason).toBe("defamation");
    }
  );

  it.each([undefined, "", "個人情報", ["other"], { $ne: null }])(
    "理由が %j なら 400 を返し、非公開にしない",
    async (reason) => {
      const res = await operate("hide", "problem", secretIds.problem, {
        reason,
      });

      expect(res.status).toBe(400);
      expect((await readThemeDetail()).hiddenOpinions.total).toBe(0);
    }
  );

  it("ID・種類が不正なら 400、別のテーマ・別の種類・無い意見なら 404 を返す", async () => {
    const body = { reason: "other" };
    for (const action of ["hide", "restore"] as const) {
      const statusOf = async (type: string, id: string) =>
        (await operate(action, type, id, body)).status;
      expect(await statusOf("problem", "不正なID")).toBe(400);
      expect(await statusOf("question", secretIds.problem)).toBe(400);
      expect(await statusOf("solution", secretIds.problem)).toBe(404);
      expect(
        await statusOf("problem", String(new mongoose.Types.ObjectId()))
      ).toBe(404);
      const ownThemeId = themeId;
      themeId = await createTheme(app, auth);
      expect(await statusOf("problem", secretIds.problem)).toBe(404);
      themeId = "不正なID";
      expect(await statusOf("problem", secretIds.problem)).toBe(400);
      themeId = ownThemeId;
    }
    expect((await readThemeDetail()).hiddenOpinions.total).toBe(0);
  });

  it("ログインしていない人は、一覧も操作もできない", async () => {
    const base = `/api/themes/${themeId}/opinions`;
    const path = `${base}/problem/${secretIds.problem}`;

    expect((await read(base)).status).toBe(401);
    expect(
      (await (await api(app)).post(`${path}/hide`).send({ reason: "other" }))
        .status
    ).toBe(401);
    await hide("problem", secretIds.problem);
    expect((await (await api(app)).post(`${path}/restore`)).status).toBe(401);
    expect((await readThemeDetail()).hiddenOpinions.total).toBe(1);
  });
});

describe("書き出しと取り込み", () => {
  const exportTheme = async () =>
    (
      await (
        await api(app)
      )
        .get(`/api/themes/${themeId}/export`)
        .set("Authorization", auth)
        .expect(200)
    ).body;

  const importTheme = async (file: { theme: object }) =>
    (await api(app))
      .post("/api/themes/import")
      .set("Authorization", auth)
      .send({ ...file, theme: { ...file.theme, title: "取り込んだテーマ" } });

  /** 取り込んだテーマを、参加者に見える状態にして、以後の読み取りの対象にする */
  const switchToImported = async () => {
    const theme = await Theme.findOne({ title: /^取り込んだテーマ/ }).orFail();
    await Theme.updateOne({ _id: theme._id }, { status: "active" });
    themeId = String(theme._id);
    const problem = await Problem.findOne({
      themeId,
      statement: `${SECRET}（課題）が心配。`,
    }).orFail();
    secretIds.problem = String(problem._id);
    questionId = String(
      (await SharpQuestion.findOne({ themeId }).orFail())._id
    );
  };

  it("非公開の意見は、取り込んだ先でも非公開のままで、作ったものも見せず、元に戻せる", async () => {
    await hideAll();
    await generateReportExample(questionId);
    const file = await exportTheme();
    expect(JSON.stringify(file.problems)).toContain(SECRET);
    expect((await importTheme(file)).status).toBe(201);

    await switchToImported();

    expect(await leakingApis()).toEqual([]);
    expect((await readThemeDetail()).hiddenOpinions).toMatchObject({
      total: 3,
      byReason: { personal_info: 2, defamation: 1 },
    });
    // 作り直したレポートは、材料の記録も引き継いで見せる
    expect((await readQuestionDetails()).withheldOutputs).toEqual({
      debate: true,
      report: false,
      visual: true,
    });
    await restore("problem", secretIds.problem);
    expect(await leakingApis()).toContain("problems");
  });

  it("元に戻した意見があるテーマも、非公開にした記録と戻した日時を残して取り込める", async () => {
    await hide("problem", secretIds.problem);
    await restore("problem", secretIds.problem);
    const before = await Problem.findById(secretIds.problem).lean().orFail();

    expect((await importTheme(await exportTheme())).status).toBe(201);

    await switchToImported();
    const imported = await Problem.findById(secretIds.problem).lean().orFail();
    expect(imported.visibility).toBe("public");
    expect(imported.hiding).toMatchObject({
      reason: "personal_info",
      hiddenAt: before.hiding?.hiddenAt,
      restoredAt: before.hiding?.restoredAt,
    });
  });

  it("公開の状態が無い以前のファイルは、公開の意見として取り込む", async () => {
    const file = await exportTheme();
    for (const opinion of [...file.problems, ...file.solutions]) {
      // biome-ignore lint/performance/noDelete: 以前のファイルには項目自体が無い
      delete opinion.visibility;
    }
    for (const report of file.reportExamples) {
      // biome-ignore lint/performance/noDelete: 以前のファイルには項目自体が無い
      delete report.sourceProblemIds;
      // biome-ignore lint/performance/noDelete: 以前のファイルには項目自体が無い
      delete report.sourceSolutionIds;
    }

    expect((await importTheme(file)).status).toBe(201);

    await switchToImported();
    expect((await readThemeDetail()).hiddenOpinions.total).toBe(0);
    expect(await leakingApis()).toEqual(APIS_SHOWING_OPINIONS);
  });

  it.each([
    ["状態が未知の値", { visibility: "pending" }],
    ["非公開なのに記録が無い", { hiding: undefined }],
    ["記録があるのに状態が無い", { visibility: undefined }],
    [
      "記録の理由が未知の値",
      { hiding: { reason: "x", hiddenAt: "2026-12-28" } },
    ],
    ["記録の日時が不正", { hiding: { reason: "other", hiddenAt: "いつか" } }],
    [
      "非公開にしたときの文の版が数値でない",
      {
        hiding: { reason: "other", hiddenAt: "2026-12-28", hiddenVersion: "1" },
      },
    ],
    ["生成物を止める印の日時が不正", { outputsStaleBefore: "いつか" }],
    [
      "非公開なのに戻した日時がある",
      {
        hiding: {
          reason: "other",
          hiddenAt: "2026-12-28",
          restoredAt: "2026-12-28",
        },
      },
    ],
  ])("%s ファイルは取り込まない", async (_name, broken) => {
    await hide("problem", secretIds.problem);
    const file = await exportTheme();
    const target = file.problems.find(
      (p: { visibility: string }) => p.visibility === "hidden"
    );
    Object.assign(target, broken);

    expect((await importTheme(file)).status).toBe(400);
    expect(await Theme.countDocuments()).toBe(1);
  });
});
