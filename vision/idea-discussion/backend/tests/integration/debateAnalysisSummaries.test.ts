/**
 * 論点まとめの要約を返す API の結合テスト
 *
 * 目的: 会を開く人が、論点まとめが空になったことに管理画面で気づけることを、本物の Express（app.ts）と MongoDB で確かめる。
 * 内容:
 *   - 論点ごとに、最新の版が空か・材料にした意見の数・作った日時を返す。まだ作っていない論点は含まない
 *   - 別のテーマの論点は含まない
 *   - 管理者だけが取得できる
 */
import type { Express } from "express";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import DebateAnalysis from "../../models/DebateAnalysis.js";
import SharpQuestion from "../../models/SharpQuestion.js";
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

let auth: string;
let themeId: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);
});

const createQuestion = async (
  ofThemeId: string | mongoose.Types.ObjectId = themeId
) => {
  const question = await SharpQuestion.create({
    themeId: ofThemeId,
    questionText: `どうすればバスを使いやすくできるだろうか？${new mongoose.Types.ObjectId()}`,
    status: "published",
  });
  return String(question._id);
};

const createAnalysis = (
  questionId: string,
  version: number,
  content: Record<string, unknown> = {}
) =>
  DebateAnalysis.create({
    questionId,
    questionText: "どうすればバスを使いやすくできるだろうか？",
    axes: [],
    agreementPoints: [],
    disagreementPoints: [],
    sourceProblemIds: [
      new mongoose.Types.ObjectId(),
      new mongoose.Types.ObjectId(),
    ],
    sourceSolutionIds: [new mongoose.Types.ObjectId()],
    version,
    ...content,
  });

const path = () => `/api/themes/${themeId}/questions/debate-analysis-summaries`;

describe("GET /api/themes/:themeId/questions/debate-analysis-summaries", () => {
  it("最新の版が空なら、意見の数と作った日時を添えて、空と返す", async () => {
    const questionId = await createQuestion();
    await createAnalysis(questionId, 1, { agreementPoints: ["本数が少ない"] });
    const latest = await createAnalysis(questionId, 2);

    const response = await (await api(app))
      .get(path())
      .set("Authorization", auth);

    expect(response.status).toBe(200);
    expect(response.body.summaries).toEqual({
      [questionId]: {
        isEmpty: true,
        opinionCount: 3,
        createdAt: latest.createdAt.toISOString(),
      },
    });
  });

  it.each([
    ["対立軸", { axes: [{ title: "運賃", options: [] }] }],
    ["合意点", { agreementPoints: ["本数が少ない"] }],
    ["対立点", { disagreementPoints: ["運賃を上げるか"] }],
  ])("%s だけでもあれば、空ではないと返す", async (_name, content) => {
    const questionId = await createQuestion();
    await createAnalysis(questionId, 1);
    await createAnalysis(questionId, 2, content);

    const response = await (await api(app))
      .get(path())
      .set("Authorization", auth);

    expect(response.body.summaries[questionId].isEmpty).toBe(false);
  });

  it("まだ作っていない論点と、別のテーマの論点は含まない", async () => {
    await createQuestion();
    const otherQuestionId = await createQuestion(new mongoose.Types.ObjectId());
    await createAnalysis(otherQuestionId, 1);

    const response = await (await api(app))
      .get(path())
      .set("Authorization", auth);

    expect(response.body.summaries).toEqual({});
  });

  it("ログインしていなければ取得できない", async () => {
    expect((await (await api(app)).get(path())).status).toBe(401);
  });
});
