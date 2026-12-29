/**
 * 非公開の間に文が変わった意見を元に戻したときの、生成物の扱い（Issue #512）
 *
 * 目的: 個人情報の入った意見から作った論点まとめ・市民意見レポート・イラストまとめ・「その他の意見」の要約が、
 *       意見を元に戻したときに、直す前の文の内容のまま参加者に見えないことを確かめる。
 * 背景: 非公開の間も、書いた本人の発言の続きで、抽出が意見の文を直すことがある。管理者の一覧には直った文だけが
 *       出るので、管理者は元に戻す。生成物は直す前の文から作られているので、作り直すまで見せてはいけない。
 * 仕様: 非公開にしたときの文の版を記録し、元に戻すときに版が進んでいたら、戻す前に作った生成物を、作り直すまで見せない。
 *       文が変わっていなければ、元に戻すとすぐ見える。作り直した後は、また見える。
 * 仕組み: 本物の Express と MongoDB を通し、LLM だけを偽物にする。偽の LLM は、材料の文にある目印（SECRET）を、
 *         そのまま生成物に書く（本物の LLM が材料を言い換えて書くのと同じ）。
 */
import type { Express } from "express";
import mongoose from "mongoose";
import type { Server } from "socket.io";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/llmService.js")>()),
  callLLM: vi.fn(),
}));

import ChatThread from "../../models/ChatThread.js";
import DebateAnalysis from "../../models/DebateAnalysis.js";
import OtherOpinions from "../../models/OtherOpinions.js";
import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Solution from "../../models/Solution.js";
import Theme from "../../models/Theme.js";
import { callLLM } from "../../services/llmService.js";
import { initSocketService } from "../../services/socketService.js";
import { generateDebateAnalysisTask } from "../../workers/debateAnalysisGenerator.js";
import { processExtraction } from "../../workers/extractionWorker.js";
import { generateOtherOpinions } from "../../workers/otherOpinionsGenerator.js";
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

const AUTHOR = "uuid-意見を書いた佐藤さんの端末";
const READER = "uuid-読むだけの鈴木さんの端末";
/** 非公開にする理由になった内容。直す前の文にだけ入っている */
const SECRET = "山田太郎さんの病歴";
const FIXED_LINKED = "持病のある人への配慮が足りない。";
/** どの論点にも結び付かない課題の話題。直す前の文にも、直した文にも入っている */
const UNCOVERED_TOPIC = "窓口";
const FIXED_UNCOVERED = `相談の${UNCOVERED_TOPIC}が分かりにくい。`;
const FIXED_SOLUTION = "産業医との面談を増やす。";
const QUESTION_TEXT = "職場の健康をどう守るか？";
const TEST_TIMEOUT_MS = 60_000;

type OpinionType = "problem" | "solution";

let auth: string;
let themeId: string;
let questionId: string;
let threadId: string;
/** 論点に結び付いた課題・解決策と、どの論点にも結び付いていない課題（どれも、直す前の文に SECRET が入っている） */
let linkedId: string;
let solutionId: string;
let uncoveredId: string;
/** 抽出の偽の LLM が返す、文の更新 */
let extractionUpdates: { id: string; type: OpinionType; statement: string }[];

const fakeIo = () => ({
  to: () => {
    const target = { except: () => target, emit: () => undefined };
    return target;
  },
});

/** 材料に SECRET があれば、生成物にも書く */
const echo = (content: string, label: string) =>
  content.includes(SECRET) ? `${SECRET}（${label}）` : `無難な${label}`;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  vi.clearAllMocks();
  initSocketService(fakeIo() as unknown as Server);
  vi.mocked(callLLM).mockImplementation(
    async (messages, _json, _model, options) => {
      const content = messages.map((message) => message.content).join("\n");
      switch (options?.purpose) {
        case "debate_analysis":
          return {
            axes: [],
            agreementPoints: [],
            disagreementPoints: [
              { text: echo(content, "対立点"), sources: ["P1", "S1"] },
            ],
          } as never;
        case "report":
          return {
            introduction: echo(content, "レポート"),
            issues: [{ title: "題", description: "説明", sources: ["P1"] }],
          } as never;
        case "visual_report":
          return `<p>${echo(content, "図")}</p>` as never;
        case "other_opinions": {
          const { opinions } = JSON.parse(
            messages.find(({ role }) => role === "user")?.content ?? ""
          ) as { opinions: { id: string }[] };
          return {
            groups: [
              {
                summary: echo(content, "要約"),
                memberIds: opinions.map(({ id }) => id),
              },
            ],
          } as never;
        }
        case "extraction_chat":
          return { additions: [], updates: extractionUpdates } as never;
        case "linking": {
          // 元に戻した後の結び付けのやり直しでも、結び付きを変えない（窓口の課題は、直す前も後も、論点に結び付けない）
          const isRelevant = !content.includes(UNCOVERED_TOPIC);
          return {
            is_relevant: isRelevant,
            link_type: null,
            rationale: "",
            relevanceScore: isRelevant ? 0.95 : 0,
          } as never;
        }
        default:
          throw new Error(`想定していない用途です: ${options?.purpose}`);
      }
    }
  );
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);

  const question = await SharpQuestion.create({
    themeId,
    questionText: QUESTION_TEXT,
    status: "published",
  });
  questionId = String(question._id);
  const ownThreadId = new mongoose.Types.ObjectId();
  threadId = String(ownThreadId);
  const link = async (opinionId: mongoose.Types.ObjectId, type: OpinionType) =>
    QuestionLink.create({
      questionId,
      linkedItemId: opinionId,
      linkedItemType: type,
      linkedItemTypeModel: type === "problem" ? "Problem" : "Solution",
      linkType: type === "problem" ? "prompts_question" : "answers_question",
      relevanceScore: 0.95,
    });
  const base = { themeId, sourceType: "chat", sourceOriginId: ownThreadId };
  const linked = await Problem.create({
    ...base,
    statement: `${SECRET}が職場に知られていて心配。`,
  });
  const uncovered = await Problem.create({
    ...base,
    statement: `${SECRET}を相談できる${UNCOVERED_TOPIC}が無い。`,
  });
  const solution = await Solution.create({
    ...base,
    statement: `${SECRET}を知る人を減らす。`,
  });
  linkedId = String(linked._id);
  uncoveredId = String(uncovered._id);
  solutionId = String(solution._id);
  await link(linked._id, "problem");
  await link(solution._id, "solution");
  await ChatThread.create({
    _id: ownThreadId,
    userId: AUTHOR,
    themeId,
    messages: [{ role: "user", content: `${SECRET}のことが心配です` }],
    extractedProblemIds: [linked._id, uncovered._id],
    extractedSolutionIds: [solution._id],
  });
  // 本人が言い直したときの抽出は、3 件の文を、個人情報の無い文に直す
  extractionUpdates = [
    { id: linkedId, type: "problem", statement: FIXED_LINKED },
    { id: uncoveredId, type: "problem", statement: FIXED_UNCOVERED },
    { id: solutionId, type: "solution", statement: FIXED_SOLUTION },
  ];
});

const OPINIONS = (): [OpinionType, string][] => [
  ["problem", linkedId],
  ["problem", uncoveredId],
  ["solution", solutionId],
];

const operate = async (
  action: "hide" | "restore",
  type: OpinionType,
  opinionId: string
) => {
  const res = await (await api(app))
    .post(`/api/themes/${themeId}/opinions/${type}/${opinionId}/${action}`)
    .set("Authorization", auth)
    .send(action === "hide" ? { reason: "personal_info" } : {});
  expect(res.status).toBe(200);
  return res.body;
};

/** 3 件とも同じ操作をし、応答を順に返す。元に戻したときは、始まった結び付けのやり直しが終わるまで待つ */
const operateAll = async (action: "hide" | "restore") => {
  const linkingCalls = () =>
    vi
      .mocked(callLLM)
      .mock.calls.filter(([, , , options]) => options?.purpose === "linking")
      .length;
  const before = linkingCalls();
  const results = [];
  for (const [type, id] of OPINIONS()) {
    results.push(await operate(action, type, id));
  }
  if (action === "restore") {
    await vi.waitFor(() =>
      expect(linkingCalls()).toBe(before + OPINIONS().length)
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return results;
};

const generateAll = async () => {
  await generateDebateAnalysisTask(questionId);
  await generateReportExample(questionId);
  await generateVisualReport(questionId);
  await generateOtherOpinions(themeId);
};

/** 非公開の間に、本人の発言からの抽出が、意見の文を直す */
const editWhileHidden = () =>
  processExtraction({ data: { sourceType: "chat", sourceOriginId: threadId } });

const read = async (path: string) =>
  (await api(app)).get(path).query({ userId: READER });
const readQuestion = () =>
  read(`/api/themes/${themeId}/questions/${questionId}/details`);
const readTheme = () => read(`/api/themes/${themeId}/detail`);

const ALL_WITHHELD = { debate: true, report: true, visual: true };
const NONE_WITHHELD = { debate: false, report: false, visual: false };
/** 元に戻した応答の、作り直しが要るものの案内（すべて） */
const ALL_STALE = {
  staleOutputs: [
    {
      questionId: expect.any(String),
      questionText: QUESTION_TEXT,
      ...ALL_WITHHELD,
    },
  ],
  otherOpinionsStale: false,
};

/** 参加者に、直す前の文から作ったものが何も見えないこと */
const expectOutputsWithheld = async () => {
  const question = await readQuestion();
  expect(question.text).not.toContain(SECRET);
  expect(question.body.withheldOutputs).toEqual(ALL_WITHHELD);
  const theme = await readTheme();
  expect(theme.text).not.toContain(SECRET);
  expect(theme.body.otherOpinions.groups).toEqual([]);
};

it(
  "非公開の間に文が直った意見を元に戻しても、直す前の文から作ったものは、作り直すまで参加者に見えず、作り直すと見える",
  async () => {
    // 1. 直す前の文（SECRET 入り）を材料に生成し、管理者が非公開にする
    await generateAll();
    expect((await readQuestion()).text).toContain(SECRET);
    expect((await readTheme()).text).toContain(SECRET);
    await operateAll("hide");
    await expectOutputsWithheld();

    // 2. 非公開の間に文が直る。管理者の一覧には、直った文だけが出る
    await editWhileHidden();
    const adminList = await (await api(app))
      .get(`/api/themes/${themeId}/opinions`)
      .set("Authorization", auth);
    expect(adminList.text).toContain(FIXED_LINKED);
    expect(adminList.text).not.toContain(SECRET);

    // 3. 管理者が、直った文を見て元に戻す。応答が、作り直しが要るものを知らせる
    const [linked, uncovered, solution] = await operateAll("restore");
    expect(linked).toMatchObject({ visibility: "public", ...ALL_STALE });
    expect(solution).toMatchObject(ALL_STALE);
    expect(uncovered).toMatchObject({
      staleOutputs: [],
      otherOpinionsStale: true,
    });

    // 4. 参加者には、意見は直った文で見えるが、直す前の文から作ったものは見えない
    const problems = await read(`/api/themes/${themeId}/problems`);
    expect(problems.text).toContain(FIXED_LINKED);
    expect(problems.text).not.toContain(SECRET);
    await expectOutputsWithheld();

    // 5. 作り直すと、同じ意見を材料にしたものが、また見える
    await generateAll();
    const question = await readQuestion();
    expect(question.body.withheldOutputs).toEqual(NONE_WITHHELD);
    expect(question.text).not.toContain(SECRET);
    expect(JSON.stringify(question.body.debateData)).toContain("無難な対立点");
    expect(JSON.stringify(question.body.reportExample)).toContain(
      "無難なレポート"
    );
    expect(JSON.stringify(question.body.visualReport)).toContain("無難な図");
    const theme = await readTheme();
    expect(theme.body.otherOpinions.groups).toEqual([
      { _id: expect.any(String), summary: "無難な要約" },
    ]);
    const debate = await DebateAnalysis.findOne({ questionId })
      .sort({ version: -1 })
      .orFail();
    expect(debate.sourceProblemIds.map(String)).toContain(linkedId);
    expect(debate.sourceSolutionIds.map(String)).toContain(solutionId);
  },
  TEST_TIMEOUT_MS
);

it.each([
  ["課題", "problem", () => linkedId],
  ["解決策", "solution", () => solutionId],
] as const)(
  "非公開の間に文が直った%sを1件だけ元に戻しても、論点の生成物は見えないままになること",
  async (_name, type, getId) => {
    await generateAll();
    await operate("hide", type, getId());
    extractionUpdates = extractionUpdates.filter(({ id }) => id === getId());
    await editWhileHidden();

    const restored = await operate("restore", type, getId());

    expect(restored).toMatchObject(ALL_STALE);
    expect((await readQuestion()).body.withheldOutputs).toEqual(ALL_WITHHELD);
  },
  TEST_TIMEOUT_MS
);

it(
  "文が変わっていなければ、元に戻すとすぐ見え、作り直しは案内されないこと",
  async () => {
    await generateAll();
    await operateAll("hide");
    await expectOutputsWithheld();

    const results = await operateAll("restore");

    for (const result of results) {
      expect(result).toMatchObject({
        staleOutputs: [],
        otherOpinionsStale: false,
      });
    }
    const question = await readQuestion();
    expect(question.body.withheldOutputs).toEqual(NONE_WITHHELD);
    expect(question.text).toContain(SECRET);
    expect((await readTheme()).body.otherOpinions.groups).toHaveLength(1);
    for (const Model of [Problem, Solution]) {
      expect(
        await Model.countDocuments({ outputsStaleBefore: { $exists: true } })
      ).toBe(0);
    }
  },
  TEST_TIMEOUT_MS
);

it(
  "文が変わったまま元に戻した後、もう一度非公開にして戻しても、作り直していないものは見えないままになること",
  async () => {
    await generateAll();
    await operateAll("hide");
    await editWhileHidden();
    await operateAll("restore");

    // 2 回目は、非公開の間に文が変わっていない
    await operateAll("hide");
    const results = await operateAll("restore");

    expect(results[0]).toMatchObject(ALL_STALE);
    expect(results[1]).toMatchObject({ otherOpinionsStale: true });
    await expectOutputsWithheld();
  },
  TEST_TIMEOUT_MS
);

it(
  "非公開の間に作り直したものは、文が変わった意見を元に戻しても、見えたままになること",
  async () => {
    await generateAll();
    await operateAll("hide");
    // 公開中の意見が無いと作り直せないので、論点に結び付いたものと、結び付いていないものを足す
    const base = {
      themeId,
      sourceType: "chat",
      sourceOriginId: new mongoose.Types.ObjectId(),
    };
    const open = await Problem.create({ ...base, statement: "休憩室が狭い。" });
    await Problem.create({ ...base, statement: "駐輪場が遠い。" });
    await QuestionLink.create({
      questionId,
      linkedItemId: open._id,
      linkedItemType: "problem",
      linkedItemTypeModel: "Problem",
      linkType: "prompts_question",
      relevanceScore: 0.95,
    });
    await generateAll();
    await editWhileHidden();

    const results = await operateAll("restore");

    // 作り直したものは、非公開だった意見を材料にしていない
    for (const result of results) {
      expect(result).toMatchObject({
        staleOutputs: [],
        otherOpinionsStale: false,
      });
    }
    expect((await readQuestion()).body.withheldOutputs).toEqual(NONE_WITHHELD);
    expect((await readTheme()).body.otherOpinions.groups).toHaveLength(1);
  },
  TEST_TIMEOUT_MS
);

it(
  "版を記録する前に非公開にした意見は、文が変わったかが分からないので、元に戻しても、作り直すまで見えないこと",
  async () => {
    await generateAll();
    const hiding = { reason: "personal_info", hiddenAt: new Date() };
    await Problem.updateMany({ themeId }, { visibility: "hidden", hiding });
    await Solution.updateMany({ themeId }, { visibility: "hidden", hiding });

    const [linked] = await operateAll("restore");

    expect(linked).toMatchObject(ALL_STALE);
    expect((await readQuestion()).body).toMatchObject({
      debateData: null,
      reportExample: null,
      visualReport: null,
      withheldOutputs: ALL_WITHHELD,
    });
    expect((await readTheme()).body.otherOpinions.groups).toEqual([]);
  },
  TEST_TIMEOUT_MS
);

it(
  "要約を起点にした対話は、材料の意見を文が変わったまま元に戻しても、作り直すまで始められないこと",
  async () => {
    await generateAll();
    const [group] = (await OtherOpinions.findOne({ themeId }).orFail()).groups;
    await operateAll("hide");
    await editWhileHidden();
    await operateAll("restore");
    const chatCalls = vi.mocked(callLLM).mock.calls.length;

    const res = await (await api(app))
      .post(`/api/themes/${themeId}/chat/messages`)
      .send({
        userId: READER,
        origin: {
          type: "otherOpinion",
          id: String(group._id),
          reaction: "agree",
        },
      });

    expect(res.status).toBe(404);
    expect(vi.mocked(callLLM).mock.calls).toHaveLength(chatCalls);
  },
  TEST_TIMEOUT_MS
);

it(
  "書き出して取り込んだ先でも、作り直すまで見えないままになること",
  async () => {
    await generateAll();
    await operateAll("hide");
    await editWhileHidden();
    await operateAll("restore");
    const exported = await (await api(app))
      .get(`/api/themes/${themeId}/export`)
      .set("Authorization", auth);
    expect(exported.status).toBe(200);
    // 生成物を止める印を知らない版が取り込まないよう、非公開の意見があるときと同じ版で書き出す
    expect(exported.body.version).toBe("1.1.0");

    const imported = await (await api(app))
      .post("/api/themes/import")
      .set("Authorization", auth)
      .send({
        ...exported.body,
        theme: { ...exported.body.theme, title: "取り込んだテーマ" },
      });
    expect(imported.status).toBe(201);

    const theme = await Theme.findOne({ title: /^取り込んだテーマ/ }).orFail();
    await Theme.updateOne({ _id: theme._id }, { status: "active" });
    themeId = String(theme._id);
    questionId = String(
      (await SharpQuestion.findOne({ themeId }).orFail())._id
    );
    await expectOutputsWithheld();
    // 取り込んだ先で、もう一度非公開にして戻しても、変わったかどうかを取り違えない
    const problem = await Problem.findOne({
      themeId,
      statement: FIXED_LINKED,
    }).orFail();
    expect(problem.hiding?.hiddenVersion).toBe(1);
    expect(problem.version).toBe(2);
  },
  TEST_TIMEOUT_MS
);

it(
  "管理者が確かめてから公開するテーマで、確認待ちの意見を非公開にし、その間に文が変わったら、元に戻しても、前の文から作ったものは見えないこと",
  async () => {
    await generateAll();
    await Theme.updateOne(
      { _id: themeId },
      { opinionPublicationMode: "after_review" }
    );
    // 公開中の意見の文が変わり、確認待ちに戻る
    await editWhileHidden();
    expect((await Problem.findById(linkedId).orFail()).visibility).toBe(
      "pending"
    );
    await expectOutputsWithheld();

    await operateAll("hide");
    extractionUpdates = extractionUpdates.map((update) => ({
      ...update,
      statement: `${update.statement}急いでほしい。`,
    }));
    await editWhileHidden();
    expect((await Problem.findById(linkedId).orFail()).visibility).toBe(
      "hidden"
    );
    const [linked] = await operateAll("restore");

    expect(linked).toMatchObject({ visibility: "public", ...ALL_STALE });
    await expectOutputsWithheld();
  },
  TEST_TIMEOUT_MS
);
