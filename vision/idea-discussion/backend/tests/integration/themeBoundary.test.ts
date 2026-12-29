/**
 * テーマの境界の結合テスト
 *
 * 目的: あるテーマのデータが、別のテーマの API や AI への入力に混ざらないことを、
 *       本物の Express（app.ts）と MongoDB で確かめる。
 * 内容:
 *   - チャットの AI に渡す「他の参加者の意見」は、同じテーマの、関連度の高いものだけにする
 *   - スレッドの抽出結果・発言は、スレッドが属するテーマの URL で、持ち主だけが読める
 *   - 下書き・取り下げた論点では、レポート類を生成させない。下書きの生成物は返さない
 *   - 論点・「その他の意見」の生成は、URL のテーマを対象にする
 * 前提: LLM の呼び出しと、時間のかかる生成の処理だけを差し替える。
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
vi.mock("../../services/questionSetService.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../services/questionSetService.js")
  >()),
  regenerateQuestions: vi.fn(async () => ({
    kind: "done",
    savedCount: 3,
    replacedDraftCount: 0,
  })),
}));
vi.mock("../../workers/otherOpinionsGenerator.js", () => ({
  generateOtherOpinions: vi.fn(async () => undefined),
}));

import type { QuestionStatus } from "../../constants/questionStatuses.js";
import ChatThread from "../../models/ChatThread.js";
import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Solution from "../../models/Solution.js";
import { callLLM } from "../../services/llmService.js";
import { regenerateQuestions } from "../../services/questionSetService.js";
import { generateOtherOpinions } from "../../workers/otherOpinionsGenerator.js";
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

let auth: string;
let themeId: string;
let otherThemeId: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  vi.clearAllMocks();
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);
  otherThemeId = await createTheme(app, auth);
});

/** 課題か解決策を作り、論点に結び付ける */
const linkOpinion = async (
  questionId: mongoose.Types.ObjectId,
  type: "problem" | "solution",
  statement: string,
  relevanceScore: number,
  ownerThemeId = themeId
) => {
  const fields = {
    statement,
    themeId: ownerThemeId,
    sourceOriginId: new mongoose.Types.ObjectId(),
    sourceType: "chat",
  };
  const item =
    type === "problem"
      ? await Problem.create(fields)
      : await Solution.create(fields);
  await QuestionLink.create({
    questionId,
    linkedItemId: item._id,
    linkedItemType: type,
    linkedItemTypeModel: type === "problem" ? "Problem" : "Solution",
    linkType: type === "problem" ? "prompts_question" : "answers_question",
    relevanceScore,
  });
};

/** 発言を送り、AI に渡ったシステムの指示を 1 つの文字列で返す */
const sendAndReadPrompt = async (body: object): Promise<string> => {
  await (await api(app))
    .post(`/api/themes/${themeId}/chat/messages`)
    .send({ userId: USER_ID, message: "日陰が少ないと感じます", ...body })
    .expect(200);
  const messages = vi.mocked(callLLM).mock.calls[0][0];
  return messages.map((message) => message.content).join("\n");
};

describe("チャットの AI に渡す、他の参加者の意見", () => {
  it.each(["question", "theme"])(
    "%s の対話では、同じテーマの関連度の高い意見だけを渡す",
    async (context) => {
      const question = await SharpQuestion.create({
        themeId,
        questionText: "広場に日陰をどう増やすか？",
      });
      const otherQuestion = await SharpQuestion.create({
        themeId: otherThemeId,
        questionText: "別のテーマの論点",
      });
      for (const type of ["problem", "solution"] as const) {
        await linkOpinion(question._id, type, `${type}-関連度0.85`, 0.85);
        await linkOpinion(question._id, type, `${type}-関連度0.95`, 0.95);
        await linkOpinion(question._id, type, `${type}-関連が弱い`, 0.5);
        // 論点への結び付けが誤っていても、別のテーマの意見は渡さない
        await linkOpinion(
          question._id,
          type,
          `${type}-別のテーマ`,
          0.99,
          otherThemeId
        );
        await linkOpinion(
          otherQuestion._id,
          type,
          `${type}-別のテーマの論点への意見`,
          0.99,
          otherThemeId
        );
      }

      const prompt = await sendAndReadPrompt(
        context === "question"
          ? { context, questionId: String(question._id) }
          : {}
      );

      expect(prompt).toContain("広場に日陰をどう増やすか？");
      expect(prompt).not.toContain("別のテーマ");
      expect(prompt).not.toContain("関連が弱い");
      for (const type of ["problem", "solution"]) {
        const high = prompt.indexOf(`${type}-関連度0.95`);
        const low = prompt.indexOf(`${type}-関連度0.85`);
        expect(high).toBeGreaterThan(-1);
        expect(low).toBeGreaterThan(-1);
        // 論点の対話では、関連度の高い順に渡す（テーマ全体の対話では、無作為に選ぶ）
        if (context === "question") expect(low).toBeGreaterThan(high);
      }
    }
  );

  it("別のテーマの論点を指定しても、その論点と意見を AI に渡さない", async () => {
    const otherQuestion = await SharpQuestion.create({
      themeId: otherThemeId,
      questionText: "別のテーマの論点",
    });
    await linkOpinion(
      otherQuestion._id,
      "problem",
      "別のテーマの課題",
      0.99,
      otherThemeId
    );

    await (await api(app)).post(`/api/themes/${themeId}/chat/messages`).send({
      userId: USER_ID,
      message: "日陰が少ないと感じます",
      context: "question",
      questionId: String(otherQuestion._id),
    });

    const sent = JSON.stringify(vi.mocked(callLLM).mock.calls);
    expect(sent).not.toContain("別のテーマ");
  });
});

describe("スレッドの抽出結果と発言", () => {
  it.each(["extractions", "messages"])(
    "%s は、持ち主が、スレッドの属するテーマの URL で読むときだけ返す",
    async (resource) => {
      const problem = await Problem.create({
        statement: "日陰が少ない",
        themeId,
        sourceOriginId: new mongoose.Types.ObjectId(),
        sourceType: "chat",
      });
      const thread = await ChatThread.create({
        userId: USER_ID,
        themeId,
        messages: [{ role: "user", content: "日陰が少ない" }],
        extractedProblemIds: [problem._id],
      });
      const read = async (theme: string, userId?: string) =>
        (await api(app))
          .get(`/api/themes/${theme}/chat/threads/${thread._id}/${resource}`)
          .query(userId === undefined ? {} : { userId });

      const own = await read(themeId, USER_ID);
      expect(own.status).toBe(200);
      expect(own.text).toContain("日陰が少ない");
      for (const [theme, userId, status] of [
        // ほかのテーマの URL・他人の userId は、無いスレッドと同じ 404
        [otherThemeId, USER_ID, 404],
        [themeId, "uuid-鈴木さんの端末", 404],
        [themeId, undefined, 400],
      ] as const) {
        const refused = await read(theme, userId);
        expect(refused.status).toBe(status);
        expect(refused.text).not.toContain("日陰が少ない");
      }
    }
  );
});

describe("公開中でない論点のレポート類", () => {
  it.each<[QuestionStatus, string]>([
    ["draft", "下書きの重要論点では"],
    ["withdrawn", "取り下げた重要論点では"],
  ])(
    "%s の論点では、どのレポートも生成せず 409 を返す",
    async (status, message) => {
      const question = await SharpQuestion.create({
        themeId,
        questionText: "広場に日陰をどう増やすか？",
        status,
      });

      for (const kind of ["visual-report", "report", "debate-analysis"]) {
        const res = await (await api(app))
          .post(
            `/api/themes/${themeId}/questions/${question._id}/generate-${kind}`
          )
          .set("Authorization", auth)
          .send({});
        expect(res.status).toBe(409);
        expect(res.body.message).toContain(message);
      }
      expect(callLLM).not.toHaveBeenCalled();
    }
  );

  it("下書きの論点のイラストまとめは、作られていても返さない", async () => {
    const read = async (status: QuestionStatus) => {
      const question = await SharpQuestion.create({
        themeId,
        questionText: `${status} の論点`,
        status,
      });
      await mongoose.connection.collection("questionvisualreports").insertOne({
        questionId: question._id,
        questionText: question.questionText,
        overallAnalysis: "<p>まとめの本文</p>",
        version: 1,
      });
      return (await api(app)).get(
        `/api/themes/${themeId}/questions/${question._id}/visual-report`
      );
    };

    expect((await read("published")).text).toContain("まとめの本文");
    expect((await read("withdrawn")).text).toContain("まとめの本文");
    const draft = await read("draft");
    expect(draft.status).toBe(404);
    expect(draft.text).not.toContain("まとめの本文");
  });
});

describe("生成の対象のテーマ", () => {
  it("重要論点の生成は、URL のテーマを対象にする", async () => {
    await (await api(app))
      .post(`/api/themes/${themeId}/generate-questions`)
      .set("Authorization", auth)
      .send({})
      .expect(200);

    expect(regenerateQuestions).toHaveBeenCalledWith(themeId);
  });

  it("「その他の意見」の生成は、URL のテーマを対象にする", async () => {
    await (await api(app))
      .post(`/api/themes/${themeId}/generate-other-opinions`)
      .set("Authorization", auth)
      .send({})
      .expect(202);

    await vi.waitFor(() =>
      expect(generateOtherOpinions).toHaveBeenCalledWith(themeId)
    );
  });
});
