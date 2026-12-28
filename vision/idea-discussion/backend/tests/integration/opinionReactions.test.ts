/**
 * 意見に付いた反応の集計（GET /api/themes/:themeId/opinion-reactions）の結合テスト（Issue #275）
 *
 * 目的: 「私もそう思う」「自分の場合は少し違う」の件数を、本物の MongoDB の集計で正しく数え、
 *       管理者だけに返すことを確かめる。
 * 内容:
 *   - 課題・解決策・「その他の意見」ごとに数え、同じ参加者は 1 と数える。amend は数えない
 *   - 別のテーマの反応・意見は混ざらない
 *   - 参加者とスレッドの ID を返さない
 *   - トークンが無い・管理者でないなら拒否する
 *   - 意見が増えても、DB への問い合わせの回数は増えない
 */
import type { Express } from "express";
import mongoose from "mongoose";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import AdminUser from "../../models/AdminUser.js";
import ChatThread from "../../models/ChatThread.js";
import OtherOpinions from "../../models/OtherOpinions.js";
import Problem from "../../models/Problem.js";
import Solution from "../../models/Solution.js";
import type { OpinionOriginType, OpinionReaction } from "../../types/index.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  api,
  clearDb,
  createTheme,
  login,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);

const SATO = "uuid-佐藤さんの端末";
const SUZUKI = "uuid-鈴木さんの端末";
const TANAKA = "uuid-田中さんの端末";

let auth: string;
let themeId: string;

beforeEach(async () => {
  await clearDb();
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);
});
afterEach(() => {
  mongoose.set("debug", false);
});

/** 課題・解決策を保存し、その ID を返す */
const saveOpinion = async (
  Model: typeof Problem | typeof Solution,
  statement: string,
  inThemeId = themeId
): Promise<string> => {
  const opinion = await new Model({
    statement,
    themeId: inThemeId,
    sourceType: "chat",
    sourceOriginId: new mongoose.Types.ObjectId(),
  }).save();
  return String(opinion._id);
};

/** 発言の起点（意見の種類、意見の ID、反応、発言した時刻の分） */
type Reaction = [OpinionOriginType, string, OpinionReaction, number?];

/** 参加者が意見に反応したスレッドを保存する（questionId を渡すと、論点ごとのスレッドになる） */
const saveThread = async (
  userId: string,
  reactions: Reaction[],
  { inThemeId = themeId, questionId }: Record<string, string | undefined> = {}
) =>
  new ChatThread({
    userId,
    themeId: inThemeId,
    questionId,
    messages: reactions.flatMap(([type, id, reaction, minute = 0]) => [
      {
        role: "user",
        content: "反応の発言",
        timestamp: new Date(Date.UTC(2026, 11, 1, 9, minute)),
        origin: { type, id, reaction },
      },
      { role: "assistant", content: "どんな場面で感じましたか？" },
    ]),
  }).save();

/** 管理者として集計を取得する */
const fetchOpinions = async (
  inThemeId = themeId
): Promise<Record<string, unknown>[]> => {
  const res = await (await api(app))
    .get(`/api/themes/${inThemeId}/opinion-reactions`)
    .set("Authorization", auth)
    .expect(200);
  return res.body.opinions;
};

/** 意見の文 → [「私もそう思う」、「自分の場合は少し違う」] の件数 */
const countsByStatement = async (inThemeId = themeId) =>
  Object.fromEntries(
    (await fetchOpinions(inThemeId)).map((opinion) => [
      opinion.statement,
      [opinion.agreeCount, opinion.differCount],
    ])
  );

describe("意見に付いた反応の集計", () => {
  it("課題と解決策ごとに、反応の種類を分けて数える。反応の無い意見は返さない", async () => {
    const problemId = await saveOpinion(Problem, "夜は駅前が暗い");
    const solutionId = await saveOpinion(Solution, "街灯を増やす");
    await saveOpinion(Problem, "ベンチが足りない");
    await saveThread(SATO, [
      ["problem", problemId, "agree"],
      ["solution", solutionId, "differ"],
    ]);
    await saveThread(SUZUKI, [["problem", problemId, "agree"]]);
    await saveThread(TANAKA, [["problem", problemId, "differ"]]);

    expect(await countsByStatement()).toEqual({
      夜は駅前が暗い: [2, 1],
      街灯を増やす: [0, 1],
    });
  });

  it("同じ参加者が別のスレッドも含めて何度反応しても、最後の反応の 1 件だけを数える", async () => {
    const problemId = await saveOpinion(Problem, "夜は駅前が暗い");
    const solutionId = await saveOpinion(Solution, "街灯を増やす");
    // 前提: 論点のスレッドの反応（30分）が、テーマ全体のスレッドの反応（10分・20分）より後
    await saveThread(
      SATO,
      [
        ["problem", problemId, "differ", 30],
        ["solution", solutionId, "agree", 5],
      ],
      { questionId: String(new mongoose.Types.ObjectId()) }
    );
    await saveThread(SATO, [
      ["problem", problemId, "agree", 10],
      ["problem", problemId, "agree", 20],
      ["solution", solutionId, "agree", 40],
    ]);

    expect(await countsByStatement()).toEqual({
      夜は駅前が暗い: [0, 1],
      街灯を増やす: [1, 0],
    });
  });

  it("「この意見を直す・足す」と、重要論点への反応は数えない", async () => {
    const amendedId = await saveOpinion(Problem, "本人が直した意見");
    const agreedId = await saveOpinion(Problem, "夜は駅前が暗い");
    await saveThread(SATO, [
      ["problem", amendedId, "amend"],
      ["question", String(new mongoose.Types.ObjectId()), "agree"],
      ["problem", agreedId, "agree", 1],
      ["problem", agreedId, "amend", 2],
    ]);

    expect(await countsByStatement()).toEqual({ 夜は駅前が暗い: [1, 0] });
  });

  it("「その他の意見」は、作り直す前の版のグループへの反応も返す", async () => {
    const saveVersion = (version: number, summary: string) =>
      new OtherOpinions({
        themeId,
        version,
        groups: [
          { summary, problemIds: [] },
          { summary: `反応の無い要約 ${version}`, problemIds: [] },
        ],
      }).save();
    const oldVersion = await saveVersion(1, "駐輪場への要望");
    const newVersion = await saveVersion(2, "駐輪場と案内板への要望");
    await saveThread(SATO, [
      ["otherOpinion", String(oldVersion.groups[0]._id), "agree"],
      ["otherOpinion", String(newVersion.groups[0]._id), "differ"],
    ]);

    expect(await countsByStatement()).toEqual({
      駐輪場への要望: [1, 0],
      駐輪場と案内板への要望: [0, 1],
    });
  });

  it("別のテーマの反応や意見は混ざらない", async () => {
    const otherThemeId = await createTheme(app, auth);
    const problemId = await saveOpinion(Problem, "夜は駅前が暗い");
    const otherProblemId = await saveOpinion(
      Problem,
      "図書館の席が足りない",
      otherThemeId
    );
    await saveThread(SATO, [
      ["problem", problemId, "agree"],
      // 起点の意見が別のテーマのもの（API では作れない）でも、文を返さない
      ["problem", otherProblemId, "agree"],
    ]);
    await saveThread(SUZUKI, [["problem", otherProblemId, "agree"]], {
      inThemeId: otherThemeId,
    });

    expect(await countsByStatement()).toEqual({ 夜は駅前が暗い: [1, 0] });
    expect(await countsByStatement(otherThemeId)).toEqual({
      図書館の席が足りない: [1, 0],
    });
  });

  it("件数と意見だけを返し、参加者とスレッドの ID を返さない", async () => {
    const problemId = await saveOpinion(Problem, "夜は駅前が暗い");
    const thread = await saveThread(SATO, [["problem", problemId, "agree"]]);
    const problem = await Problem.findById(problemId).orFail();

    const opinions = await fetchOpinions();

    expect(opinions).toEqual([
      {
        type: "problem",
        id: problemId,
        statement: "夜は駅前が暗い",
        createdAt: expect.any(String),
        agreeCount: 1,
        differCount: 0,
        visibility: "public",
      },
    ]);
    const body = JSON.stringify(opinions);
    for (const secret of [SATO, thread._id, problem.sourceOriginId]) {
      expect(body).not.toContain(String(secret));
    }
  });

  it("意見が増えても、DB への問い合わせの回数は変わらない", async () => {
    /** 集計を 1 回取得する間の、DB への問い合わせの回数 */
    const countQueries = async (): Promise<number> => {
      let queries = 0;
      mongoose.set("debug", () => {
        queries += 1;
      });
      await fetchOpinions();
      mongoose.set("debug", false);
      return queries;
    };
    const firstId = await saveOpinion(Problem, "意見 0");
    await saveThread(SATO, [["problem", firstId, "agree"]]);
    const queriesForOne = await countQueries();

    const ids = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        saveOpinion(Problem, `意見 ${i + 1}`)
      )
    );
    await saveThread(
      SUZUKI,
      ids.map((id) => ["problem", id, "agree"])
    );

    expect(queriesForOne).toBeGreaterThan(0);
    expect(await countQueries()).toBe(queriesForOne);
    expect(await fetchOpinions()).toHaveLength(21);
  });
});

describe("意見に付いた反応は管理者だけが取得できる", () => {
  const getWith = async (path: string, authorization?: string) => {
    const req = (await api(app)).get(`/api/themes/${path}/opinion-reactions`);
    return authorization ? req.set("Authorization", authorization) : req;
  };

  it("トークンが無い・不正なら 401 を返す", async () => {
    expect((await getWith(themeId)).status).toBe(401);
    expect((await getWith(themeId, "Bearer invalid")).status).toBe(401);
  });

  it.each(["editor", "viewer"])("役割が %s なら 403 を返す", async (role) => {
    const user = {
      name: "閲覧だけの職員",
      email: "staff@example.com",
      password: "a long enough passphrase",
    };
    await new AdminUser({ ...user, role }).save();
    const token = await login(app, user.email, user.password);

    const res = await getWith(themeId, token);
    expect(res.status).toBe(403);
    expect(res.body.opinions).toBeUndefined();
  });

  it("テーマが無ければ 404、ID の形が不正なら 400 を返す", async () => {
    const missingId = String(new mongoose.Types.ObjectId());
    expect((await getWith(missingId, auth)).status).toBe(404);
    expect((await getWith("not-an-id", auth)).status).toBe(400);
  });
});
