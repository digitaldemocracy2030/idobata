/**
 * 意見を非公開にする機能のプロパティベーステスト（Issue #512）
 *
 * 目的: 意見の追加・書き換え・非公開・元に戻す・まとめの生成・論点の追加と取り下げ・書き出しと取り込みを、
 *       ランダムな順に行っても（生成や結び付けの途中に割り込んでも）、次の性質が成り立つことを確かめる。
 *   1. 非公開の意見の文と ID は、ほかの参加者への応答・通知にも、AI への入力（抽出を除く）にも出ない
 *   2. 非公開にしてすぐ元に戻すと、参加者への応答は前と同じになる
 *   3. 元に戻す操作をしない限り、非公開の意見は公開に戻らない
 *   4. 非公開にすると、その意見への反応から抽出した公開中の意見を、過不足なく管理者に知らせる
 * 仕組み: 意見ごとに違う印（印001 など）を文に入れて探す。偽の AI は、渡された文をそのまままとめに書き写す
 *         （まとめに非公開の文が残っていれば、必ず見つかるようにするため）。
 * 対象の外: 重要論点の文と、AI がチャットですでに引用した文（docs/hosting-a-session.md の「隠せないもの」）。
 *           偽の AI は、この 2 つには意見を書き写さない。
 * 注意: 並びは seed で固定している（毎回変えると、無関係な PR が落ちうるため）。このあたりの処理を変えたら、
 *       PBT_RUNS（並びの数）を増やし、PBT_SEED を変えて、別の並びも手元で試す。
 *       落ちたときは、fast-check が縮めた操作の並びを出す。fc.assert は Promise を返すので必ず待つ。
 */
import type { Express } from "express";
import * as fc from "fast-check";
import type { Server } from "socket.io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/** 裏で始まった結び付け。終わるのを待てるように集める */
const { linkingTasks } = vi.hoisted(() => ({
  linkingTasks: [] as Promise<void>[],
}));

vi.mock("../../services/llmService.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/llmService.js")>()),
  callLLM: vi.fn(),
}));
vi.mock("../../workers/linkingWorker.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../workers/linkingWorker.js")>();
  return {
    ...original,
    linkItemToQuestions: (
      ...args: Parameters<typeof original.linkItemToQuestions>
    ) => {
      const task = original.linkItemToQuestions(...args);
      linkingTasks.push(task);
      return task;
    },
  };
});
// チャットの後の抽出は、操作として別に行う
vi.mock("../../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn(async () => undefined),
}));

import AdminUser from "../../models/AdminUser.js";
import ChatThread from "../../models/ChatThread.js";
import OtherOpinions from "../../models/OtherOpinions.js";
import Problem from "../../models/Problem.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Solution from "../../models/Solution.js";
import Theme from "../../models/Theme.js";
import User from "../../models/User.js";
import { callLLM } from "../../services/llmService.js";
import { initSocketService } from "../../services/socketService.js";
import { generateDebateAnalysisTask } from "../../workers/debateAnalysisGenerator.js";
import { linkQuestionToAllItems } from "../../workers/linkingWorker.js";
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
// 取り込みの前に、元のテーマを消すため
process.env.ALLOW_DELETE_THEME = "true";
const { default: app } = (await import("../../app.js")) as { default: Express };
const { processExtraction } = await vi.importActual<
  typeof import("../../workers/extractionWorker.js")
>("../../workers/extractionWorker.js");

type OpinionType = "problem" | "solution";
type Output = "debate" | "report" | "visual" | "other";

/** 生成や結び付けで AI の返事を待つ間に割り込む操作 */
type Interruption = {
  kind: "hide" | "restore";
  target: number;
  /** AI に渡している最中の意見の中から選ぶ */
  amongInput: boolean;
} | null;

/** ランダムに並べる操作。target・question は、いまある数で割った余りの番目を指す */
type Operation =
  | {
      kind: "add";
      type: OpinionType;
      author: number;
      interruption: Interruption;
    }
  | { kind: "edit"; target: number; interruption: Interruption }
  | { kind: "hide" | "restore" | "hideAndRestore"; target: number }
  | { kind: "react"; target: number; toOther: boolean }
  | {
      kind: "reactAndTalk";
      target: number;
      toOther: boolean;
      type: OpinionType;
    }
  | {
      kind: "generate";
      output: Output;
      question: number;
      interruption: Interruption;
    }
  | { kind: "addQuestion"; interruption: Interruption }
  | { kind: "withdrawQuestion"; question: number }
  | { kind: "chat" }
  | { kind: "exportAndImport" };

/** テストが覚えておく意見の状態。実装とは別に、行った操作だけから決める */
interface ModelOpinion {
  marker: string;
  type: OpinionType;
  id: string;
  hidden: boolean;
  /** 書き手の番号。取り込んだ意見は、書き手の会話が無いので null */
  author: number | null;
  revision: number;
  /**
   * ほかの意見への反応から抽出した意見なら、もとの意見の印。
   * 「その他の意見」の要約への反応なら、その版を作るときに AI に渡した意見の印のすべて（どの意見の内容が要約に入ったかは分からないため）
   */
  derivedFrom?: string[];
  /** 最後に非公開にしたときの revision */
  revisionAtHide?: number;
  /** 非公開の間に文が変わったまま、最後に元に戻した時点（clock の値） */
  staleAt?: number;
}

/** 反応してから話す人の番号。3 人目は、ほかの人の意見への反応から始める */
const RESPONDER = 2;
const AUTHORS = ["uuid-佐藤", "uuid-高橋", "uuid-田中"];
const READER = "uuid-読むだけの鈴木";

let auth: string;
let adminDocuments: { users: unknown[] };
let themeId: string;
let opinions: ModelOpinion[];
let questionIds: string[];
let questionCount: number;
let markerCount: number;
let violations: string[];
let interruption: Interruption;
/** 操作の前後を比べるための、テストの中の時計 */
let clock: number;
/** 最新の「その他の意見」を作り終えた時点（clock の値） */
let otherGeneratedAt: number;
let extractionResponse: unknown;
/** 前提が空のまま通っていないかを見るための回数 */
const seen = {
  hiddenChecks: 0,
  outputs: 0,
  withheld: 0,
  interrupted: 0,
  compared: 0,
  derived: 0,
  reactedToOther: 0,
};

const hiddenOpinions = () => opinions.filter(({ hidden }) => hidden);

/** 文章に、いま非公開の意見の印か ID が含まれていれば記録する */
const checkNoHidden = (where: string, text: string, includesId = true) => {
  for (const { marker, id } of hiddenOpinions()) {
    if (text.includes(marker) || (includesId && text.includes(id))) {
      violations.push(`${where} に ${marker} が出た`);
    }
  }
};

const operate = async (action: "hide" | "restore", opinion: ModelOpinion) => {
  const res = await (await api(app))
    .post(
      `/api/themes/${themeId}/opinions/${opinion.type}/${opinion.id}/${action}`
    )
    .set("Authorization", auth)
    .send(action === "hide" ? { reason: "personal_info" } : {});
  // すでにその状態なら 409 で断る
  const changes = opinion.hidden !== (action === "hide");
  expect(res.status).toBe(changes ? 200 : 409);
  opinion.hidden = action === "hide";
  if (changes && action === "hide") {
    opinion.revisionAtHide = opinion.revision;
  }
  // 非公開の間に文が変わっていたら、戻す前に作った生成物は、作り直すまで見せない
  if (changes && action === "restore") {
    if (opinion.revisionAtHide !== opinion.revision) {
      clock += 1;
      opinion.staleAt = clock;
    }
  }
  if (action === "hide" && changes) checkDerived(opinion, res.body);
};

/** 非公開にした応答に、その意見への反応から抽出した公開中の意見が、過不足なく載っているか */
const checkDerived = (
  { marker }: ModelOpinion,
  { derivedOpinions }: { derivedOpinions: { _id: string }[] }
) => {
  const expected = opinions
    .filter(
      ({ hidden, derivedFrom }) => !hidden && derivedFrom?.includes(marker)
    )
    .map(({ id }) => id);
  // 抽出の途中に割り込んだときは、まだ opinions に無い意見が載ることがある
  const known = derivedOpinions
    .map(({ _id }) => _id)
    .filter((id) => opinions.some((opinion) => opinion.id === id));
  expect(known.sort()).toEqual(expected.sort());
  if (expected.length > 0) seen.derived += 1;
};

/** 裏で始まった結び付けが終わるまで待つ */
const settle = async () => {
  do {
    await Promise.all(linkingTasks.splice(0));
    // 結び付けは setTimeout(…, 0) で始まる
    await new Promise((resolve) => setTimeout(resolve, 3));
  } while (linkingTasks.length > 0);
};

/** 渡された意見をそのまま書き写す偽の AI */
const answer = (purpose: string, content: string): unknown => {
  const copied = [...content.matchAll(/印\d{3}[^\n"]*/g)]
    .map(([text]) => text)
    .join(" / ");
  const sources = [...content.matchAll(/\[([PS]\d+)\]/g)].map(([, id]) => id);
  switch (purpose) {
    case "chat":
      return "AI の返事です。";
    case "linking": {
      const marker = content.match(/印\d{3}/)?.[0] ?? "";
      return {
        is_relevant: isLinked({ marker }),
        relevanceScore: 0.9,
        rationale: copied,
      };
    }
    case "debate_analysis":
      return {
        axes: [],
        agreementPoints: [{ text: copied, sources }],
        disagreementPoints: [],
      };
    case "report":
      return {
        introduction: copied,
        issues: [{ title: "題", description: copied, sources }],
      };
    case "visual_report":
      return `<p>${copied}</p>`;
    case "other_opinions": {
      const material = JSON.parse(
        content.slice(content.lastIndexOf('{"opinions"'))
      );
      return {
        groups: material.opinions.map(
          ({ id, text }: { id: string; text: string }) => ({
            summary: text,
            memberIds: [id],
          })
        ),
      };
    }
    case "question_generation":
      return {
        questions: [{ question: "下書きの論点は？", tagLine: "", tags: [] }],
      };
    case "extraction_chat":
      return extractionResponse;
    default:
      throw new Error(`想定していない用途です: ${purpose}`);
  }
};

const pick = <T>(items: T[], index: number): T => items[index % items.length];

/** 偽の AI が論点に結び付ける意見か。3 件に 1 件は結び付けず、「その他の意見」の材料に残す */
const isLinked = ({ marker }: Pick<ModelOpinion, "marker">) =>
  Number(marker.slice(1)) % 3 !== 0;

const statementOf = ({ marker, revision }: ModelOpinion) =>
  `${marker}の困りごと（${revision}版）。`;

const threadOf = async (author: number) =>
  (await ChatThread.findOne({ themeId, userId: AUTHORS[author] })) ??
  (await ChatThread.create({
    themeId,
    userId: AUTHORS[author],
    messages: [{ role: "user", content: "話を聞いてほしい" }],
  }));

const extract = async (author: number, response: unknown) => {
  extractionResponse = response;
  const thread = await threadOf(author);
  await processExtraction({
    data: { sourceType: "chat", sourceOriginId: String(thread._id) },
  });
  await settle();
};

const findOpinion = async (type: OpinionType, statement: string) =>
  type === "problem"
    ? await Problem.findOne({ themeId, statement }).orFail()
    : await Solution.findOne({ themeId, statement }).orFail();

/** 新しい意見を 1 件、会話から抽出する */
const add = async (
  type: OpinionType,
  author: number,
  derivedFrom?: string[]
) => {
  markerCount += 1;
  const opinion: ModelOpinion = {
    marker: `印${String(markerCount).padStart(3, "0")}`,
    type,
    id: "",
    hidden: false,
    author,
    revision: 1,
    derivedFrom,
  };
  const statement = statementOf(opinion);
  await extract(author, { additions: [{ type, statement }], updates: [] });
  opinion.id = String((await findOpinion(type, statement))._id);
  opinions.push(opinion);
};

/**
 * 意見か、それを材料にした「その他の意見」の要約に「私もそう思う」と反応する
 *
 * 仕様: 要約には、AI に渡した意見のどれかが非公開のとき、または、非公開の間に文が変わったまま元に戻してから
 *       作り直していないとき、反応できない（AI は渡された意見をすべて読んで要約を書くため）。
 * @returns 反応できたら、反応した先のもとになった意見の印。反応する先が無い・反応できないときは null
 */
const react = async (
  opinion: ModelOpinion,
  toOther: boolean,
  userId: string
): Promise<string[] | null> => {
  let origin = { type: opinion.type as string, id: opinion.id };
  let sources = [opinion];
  if (toOther) {
    const version = await OtherOpinions.findOne({ themeId })
      .sort({ version: -1 })
      .lean();
    const group = version?.groups.find(({ problemIds, solutionIds = [] }) =>
      [...problemIds, ...solutionIds].some((id) => String(id) === opinion.id)
    );
    if (!version || !group) return null;
    origin = { type: "otherOpinion", id: String(group._id) };
    const inputIds = [
      ...(version.sourceProblemIds ?? []),
      ...(version.sourceSolutionIds ?? []),
    ].map(String);
    sources = opinions.filter(({ id }) => inputIds.includes(id));
  }
  const blocked = sources.some(
    ({ hidden, staleAt = 0 }) =>
      hidden || (toOther && staleAt > otherGeneratedAt)
  );
  const status = await send({
    userId,
    origin: { ...origin, reaction: "agree" },
  });
  expect(status).toBe(blocked ? 404 : 200);
  if (blocked) return null;
  if (toOther) seen.reactedToOther += 1;
  return sources.map(({ marker }) => marker);
};

const run = async (operation: Operation): Promise<void> => {
  interruption = "interruption" in operation ? operation.interruption : null;
  switch (operation.kind) {
    case "add":
      await add(operation.type, operation.author);
      return;
    case "edit": {
      const opinion = pick(opinions, operation.target);
      if (opinion.author === null) return;
      opinion.revision += 1;
      const statement = statementOf(opinion);
      await extract(opinion.author, {
        additions: [],
        updates: [{ id: opinion.id, type: opinion.type, statement }],
      });
      // 前提: 非公開でも、書き手の会話からの書き換えは反映される
      await findOpinion(opinion.type, statement);
      return;
    }
    case "hide":
    case "restore":
      await operate(operation.kind, pick(opinions, operation.target));
      return;
    case "hideAndRestore": {
      const opinion = pick(opinions, operation.target);
      if (opinion.hidden) return;
      const before = await readAll();
      await operate("hide", opinion);
      await operate("restore", opinion);
      await settle();
      expect(await readAll()).toEqual(before);
      seen.compared += 1;
      return;
    }
    case "react":
      await react(pick(opinions, operation.target), operation.toOther, READER);
      return;
    case "reactAndTalk": {
      const opinion = pick(opinions, operation.target);
      const { toOther, type } = operation;
      const derivedFrom = await react(opinion, toOther, AUTHORS[RESPONDER]);
      if (derivedFrom) await add(type, RESPONDER, derivedFrom);
      return;
    }
    case "generate": {
      if (operation.output === "other") {
        await generateOtherOpinions(themeId);
        clock += 1;
        otherGeneratedAt = clock;
        return;
      }
      const questionId = pick(questionIds, operation.question);
      const generate = {
        debate: generateDebateAnalysisTask,
        report: generateReportExample,
        visual: generateVisualReport,
      }[operation.output];
      await generate(questionId);
      return;
    }
    case "addQuestion":
      await addQuestion();
      return;
    case "withdrawQuestion": {
      if (questionIds.length < 2) return;
      const questionId = pick(questionIds, operation.question);
      const res = await (await api(app))
        .post(`/api/themes/${themeId}/questions/${questionId}/withdraw`)
        .set("Authorization", auth)
        .send({ withdrawalReason: "まとめ直すため" });
      expect(res.status).toBe(200);
      questionIds = questionIds.filter((id) => id !== questionId);
      return;
    }
    case "chat":
      expect(await send({ message: "話したい" })).toBe(200);
      expect(
        await send({
          message: "話したい",
          context: "question",
          questionId: questionIds[0],
        })
      ).toBe(200);
      return;
    case "exportAndImport":
      await exportAndImport();
      return;
  }
};

const send = async (body: object) =>
  (
    await (
      await api(app)
    )
      .post(`/api/themes/${themeId}/chat/messages`)
      .send({ userId: READER, ...body })
  ).status;

const addQuestion = async () => {
  questionCount += 1;
  const question = await SharpQuestion.create({
    themeId,
    questionText: `論点${questionCount}をどうするか？`,
    status: "published",
  });
  questionIds.push(String(question._id));
  await linkQuestionToAllItems(String(question._id));
};

/** 書き出して取り込み、以後は取り込んだ先を対象にする */
const exportAndImport = async () => {
  const file = (
    await (
      await api(app)
    )
      .get(`/api/themes/${themeId}/export`)
      .set("Authorization", auth)
      .expect(200)
  ).body;
  const texts = await SharpQuestion.find({ _id: { $in: questionIds } }).lean();
  await (await api(app))
    .delete(`/api/themes/${themeId}`)
    .set("Authorization", auth)
    .expect(200);
  await (await api(app))
    .post("/api/themes/import")
    .set("Authorization", auth)
    .send(file)
    .expect(201);
  const theme = await Theme.findOne().orFail();
  await Theme.updateOne({ _id: theme._id }, { status: "active" });
  themeId = String(theme._id);
  for (const opinion of opinions) {
    opinion.id = String(
      (await findOpinion(opinion.type, statementOf(opinion)))._id
    );
    opinion.author = null;
  }
  const imported = await SharpQuestion.find({ themeId }).lean();
  questionIds = texts.map(({ questionText }) =>
    String(
      imported.find((question) => question.questionText === questionText)?._id
    )
  );
};

/**
 * 操作の並びの最後に必ず行うこと
 *
 * 目的: どんな並びの後でも、AI への入力と参加者の操作をひととおり確かめる（並びが短いと、漏れる場面まで届かないため）。
 */
const runFinale = async () => {
  const shown = opinions.findIndex(({ hidden }) => !hidden);
  if (shown >= 0) await run({ kind: "hideAndRestore", target: shown });
  // 反応して始めた会話の続きでも、非公開にした起点の文を AI に渡さない
  for (const toOther of [false, true]) {
    const target = opinions.findIndex(
      (opinion) => !opinion.hidden && (!toOther || !isLinked(opinion))
    );
    if (target < 0) continue;
    // 要約は、材料に非公開の意見があると反応できないので、作り直してから反応する
    if (toOther) {
      await run({
        kind: "generate",
        output: "other",
        question: 0,
        interruption: null,
      });
    }
    await run({ kind: "reactAndTalk", target, toOther, type: "solution" });
    await run({ kind: "react", target, toOther });
    await run({ kind: "hide", target });
    await run({ kind: "chat" });
  }
  await run({ kind: "chat" });
  // 見せる課題が 1 件も無ければ、論点は作れない
  if (opinions.some(({ type, hidden }) => type === "problem" && !hidden)) {
    await generateSharpQuestions(themeId);
  }
  for (const output of ["debate", "report", "visual", "other"] as const) {
    for (const question of questionIds.keys()) {
      await run({ kind: "generate", output, question, interruption: null });
    }
  }
  for (const { type, id, hidden } of opinions) {
    const path = `/api/likes/${type}/${id}`;
    const liked = await (await api(app)).post(path).send({ userId: READER });
    const status = await (await api(app)).get(path).query({ userId: READER });
    expect([liked.status, status.status]).toEqual(
      hidden ? [404, 404] : [201, 200]
    );
  }
};

/** 反応から抽出した意見があるテーマを書き出して取り込んでも、もとの意見との対応が残ることを確かめる */
const runImportFinale = async () => {
  const target = opinions.findIndex(({ hidden }) => !hidden);
  if (target < 0) return;
  for (const type of ["problem", "solution"] as const) {
    await run({ kind: "reactAndTalk", target, toOther: false, type });
  }
  await run({ kind: "exportAndImport" });
  await run({ kind: "hide", target });
};

/** 意見に関わる、参加者向けの読み取りの API をすべて読む */
const readAll = async (): Promise<Record<string, unknown>> => {
  const theme = `/api/themes/${themeId}`;
  const threads = await ChatThread.find({ themeId, userId: READER }).lean();
  const allQuestions = await SharpQuestion.find({ themeId })
    .select("_id")
    .lean();
  const paths = [
    "/api/themes",
    "/api/top-page-data",
    theme,
    `${theme}/detail`,
    `${theme}/transparency`,
    `${theme}/questions`,
    `${theme}/problems`,
    `${theme}/solutions`,
    `${theme}/chat/thread`,
    ...allQuestions.flatMap(({ _id }) => [
      `${theme}/questions/${_id}/details`,
      `${theme}/questions/${_id}/visual-report`,
      `${theme}/chat/thread-by-question?questionId=${_id}`,
    ]),
    ...threads.flatMap(({ _id }) => [
      `${theme}/chat/threads/${_id}/messages`,
      `${theme}/chat/threads/${_id}/extractions`,
    ]),
  ];
  const responses = await Promise.all(
    paths.map(async (path) => {
      const res = await (await api(app)).get(path).query({ userId: READER });
      return [path, { status: res.status, body: res.body }] as const;
    })
  );
  return Object.fromEntries(responses);
};

/** どの操作の後でも成り立つこと */
const checkInvariants = async () => {
  await settle();
  const all = await readAll();
  for (const [path, response] of Object.entries(all)) {
    // 自分が反応した意見の ID は、自分の会話の記録に残る。文は出ない
    checkNoHidden(path, JSON.stringify(response), !path.includes("/chat/"));
  }
  expect(violations).toEqual([]);

  // 見せるべき意見は見せている（何も返さないだけで通っていないことの確認も兼ねる）
  const listed = JSON.stringify([
    all[`/api/themes/${themeId}/problems`],
    all[`/api/themes/${themeId}/solutions`],
  ]);
  for (const opinion of opinions) {
    expect(listed.includes(statementOf(opinion))).toBe(!opinion.hidden);
  }
  expect(all[`/api/themes/${themeId}/detail`]).toMatchObject({
    status: 200,
    body: { hiddenOpinions: { total: hiddenOpinions().length } },
  });

  // 論点ごとの件数は、結び付いた意見のうち見せているものと合う
  const { keyQuestions } = (
    all[`/api/themes/${themeId}/detail`] as {
      body: {
        keyQuestions: {
          _id: string;
          issueCount: number;
          solutionCount: number;
        }[];
      };
    }
  ).body;
  const linkedCount = opinions.filter((o) => !o.hidden && isLinked(o)).length;
  expect(
    keyQuestions.map((q) => [q._id, q.issueCount + q.solutionCount]).sort()
  ).toEqual(questionIds.map((id) => [id, linkedCount]).sort());

  // DB の状態は、行った操作だけで決まる
  const stored = [
    ...(await Problem.find({ themeId }).lean()),
    ...(await Solution.find({ themeId }).lean()),
  ];
  expect(
    stored
      .filter(({ visibility }) => visibility === "hidden")
      .map(({ _id }) => String(_id))
      .sort()
  ).toEqual(
    hiddenOpinions()
      .map(({ id }) => id)
      .sort()
  );

  if (hiddenOpinions().length > 0) seen.hiddenChecks += 1;
  for (const id of questionIds) {
    const { body } = all[`/api/themes/${themeId}/questions/${id}/details`] as {
      body: { debateData: unknown; withheldOutputs: Record<string, boolean> };
    };
    if (body.debateData) seen.outputs += 1;
    if (Object.values(body.withheldOutputs).some(Boolean)) seen.withheld += 1;
  }
};

const index = fc.nat({ max: 7 });
const interruptionArb: fc.Arbitrary<Interruption> = fc.option(
  fc.record({
    kind: fc.constantFrom("hide", "restore"),
    target: index,
    amongInput: fc.boolean(),
  }),
  { nil: null }
);
const operationArb: fc.Arbitrary<Operation> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("add"),
      type: fc.constantFrom("problem", "solution"),
      author: fc.nat({ max: 1 }),
      interruption: interruptionArb,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("edit"),
      target: index,
      interruption: interruptionArb,
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constantFrom("hide", "hide", "restore", "hideAndRestore"),
      target: index,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("react"),
      target: index,
      toOther: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("reactAndTalk"),
      target: index,
      toOther: fc.boolean(),
      type: fc.constantFrom("problem", "solution"),
    }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      kind: fc.constant("generate"),
      output: fc.constantFrom("debate", "report", "visual", "other"),
      question: index,
      interruption: interruptionArb,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("addQuestion"),
      interruption: interruptionArb,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("withdrawQuestion"),
      question: index,
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("chat") }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("exportAndImport") }) }
) as fc.Arbitrary<Operation>;

beforeAll(async () => {
  await connectTestDb();
  for (const method of ["log", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation(() => undefined);
  }
  auth = await loginAsFirstAdmin(app);
  adminDocuments = { users: await AdminUser.find().lean() };
  initSocketService({
    to: (room: string) => {
      const target = {
        except: () => target,
        emit: (event: string, data: unknown) => {
          // 書き手本人だけが読むルームは対象の外
          if (room.startsWith("theme:")) {
            checkNoHidden(`通知 ${event}`, JSON.stringify(data));
          }
        },
      };
      return target;
    },
  } as unknown as Server);
  vi.mocked(callLLM).mockImplementation(
    async (messages, _json, _model, options) => {
      const purpose = options?.purpose ?? "";
      const content = messages.map((message) => message.content).join("\n");
      // 抽出だけは、同じ文をもう一度抽出しないように、非公開の意見も渡す
      if (purpose !== "extraction_chat")
        checkNoHidden(`AI への入力 ${purpose}`, content);
      if (
        interruption &&
        purpose !== "extraction_chat" &&
        opinions.length > 0
      ) {
        const { kind, target, amongInput } = interruption;
        interruption = null;
        const inInput = opinions.filter(({ marker }) =>
          content.includes(marker)
        );
        const candidates =
          amongInput && inInput.length > 0 ? inInput : opinions;
        await operate(kind, pick(candidates, target));
        seen.interrupted += 1;
      }
      return answer(purpose, content) as never;
    }
  );
}, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);

const reset = async () => {
  await settle();
  await clearDb();
  await AdminUser.collection.insertMany(adminDocuments.users as never);
  // 表示名は、無ければ読むときにランダムに決まるため、先に決めておく
  await User.create(
    [...AUTHORS, READER].map((userId, i) => ({
      userId,
      displayName: `参加者${i}`,
    }))
  );
  themeId = await createTheme(app, auth);
  opinions = [];
  questionIds = [];
  questionCount = 0;
  markerCount = 0;
  violations = [];
  interruption = null;
  clock = 0;
  otherGeneratedAt = 0;
  await addQuestion();
  for (const type of [
    "problem",
    "solution",
    "problem",
    "problem",
    "solution",
  ] as const) {
    await run({ kind: "add", type, author: 0, interruption: null });
  }
  for (const output of ["debate", "report", "visual", "other"] as const) {
    await run({ kind: "generate", output, question: 0, interruption: null });
  }
};

describe("意見の非公開の性質", () => {
  it("どの順に操作しても、非公開の意見は参加者にも AI にも出ず、勝手に公開に戻らない", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(operationArb, { minLength: 1, maxLength: 12, size: "max" }),
        async (operations) => {
          await reset();
          for (const operation of operations) {
            await run(operation);
            await checkInvariants();
          }
          await runFinale();
          await checkInvariants();
          await runImportFinale();
          await checkInvariants();
        }
      ),
      {
        numRuns: Number(process.env.PBT_RUNS ?? 10),
        seed: Number(process.env.PBT_SEED ?? 512),
      }
    );
    if (process.env.PBT_STATS)
      process.stderr.write(`${JSON.stringify(seen)}\n`);
    // 前提: 性質が意味を持つ状態を、実際に通っている
    for (const [name, count] of Object.entries(seen)) {
      expect(count, name).toBeGreaterThan(0);
    }
  }, 600_000);
});
