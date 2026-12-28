/**
 * 参加者に見せない値が、どの読み出し API の応答にも出ないことの網羅テスト
 *
 * 目的: 見せない値すべてに目印の文字列を入れ、app.ts に mount したすべての GET を実際に呼び、
 *       管理者でない人への応答に目印が含まれないことを確かめる。
 * 注意: ルートはルーターから列挙する。mount の位置は app.ts と同じに書き写している。
 */
import type { Express, Router } from "express";
import mongoose from "mongoose";
import type { Server } from "socket.io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/llmService.js")>()),
  callLLM: vi.fn(async () => ({
    additions: [{ type: "problem", statement: "取り込みから抽出した課題" }],
  })),
}));
vi.mock("../../workers/linkingWorker.js", () => ({
  linkItemToQuestions: vi.fn(async () => undefined),
  linkQuestionToAllItems: vi.fn(async () => undefined),
}));

import AdminUser from "../../models/AdminUser.js";
import ChatThread from "../../models/ChatThread.js";
import DebateAnalysis from "../../models/DebateAnalysis.js";
import ImportedItem from "../../models/ImportedItem.js";
import Like from "../../models/Like.js";
import PipelineConfigChangeLog from "../../models/PipelineConfigChangeLog.js";
import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import QuestionVisualReport from "../../models/QuestionVisualReport.js";
import ReportExample from "../../models/ReportExample.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Solution from "../../models/Solution.js";
import Theme from "../../models/Theme.js";
import ThemeDocument from "../../models/ThemeDocument.js";
import ThemeDocumentChangeLog from "../../models/ThemeDocumentChangeLog.js";
import User from "../../models/User.js";
import { initSocketService } from "../../services/socketService.js";
import { connectTestDb, disconnectTestDb } from "../db/realMongo.js";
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

const MOUNTS: [string, string][] = [
  ["/api/themes", "themeRoutes"],
  ["/api/themes", "themeDraftRoutes"],
  ["/api/auth", "authRoutes"],
  ["/api/themes/:themeId/questions", "themeQuestionRoutes"],
  ["/api/themes/:themeId/problems", "themeProblemRoutes"],
  ["/api/themes/:themeId/solutions", "themeSolutionRoutes"],
  ["/api/themes/:themeId/opinions", "themeOpinionRoutes"],
  ["/api/themes/:themeId/generate-questions", "themeGenerateQuestionsRoutes"],
  ["/api/themes/:themeId/generate-other-opinions", "themeOtherOpinionsRoutes"],
  ["/api/themes/:themeId/import", "themeImportRoutes"],
  ["/api/themes/:themeId/chat", "themeChatRoutes"],
  ["/api/themes/:themeId/documents", "themeDocumentRoutes"],
  ["/api/themes/:themeId/reference-documents", "themeReferenceDocumentRoutes"],
  ["/api/themes/:themeId", "themeEmbeddingRoutes"],
  ["/api/questions/:questionId", "questionEmbeddingRoutes"],
  ["/api/transparency", "transparencyRoutes"],
  ["/api/site-config", "siteConfigRoutes"],
  ["/api/system-config", "systemConfigRoutes"],
  ["/api/top-page-data", "topPageRoutes"],
  ["/api/users", "userRoutes"],
  ["/api/likes", "likeRoutes"],
];

const listGetRoutes = async (): Promise<string[]> => {
  const paths = ["/api/themes/:themeId/transparency", "/api/health"];
  for (const [mount, file] of MOUNTS) {
    const router = (await import(`../../routes/${file}.ts`)).default as Router;
    const stack = router.stack as unknown as {
      route?: { path: string; methods: Record<string, boolean> };
    }[];
    for (const { route } of stack) {
      if (route?.methods.get) paths.push(mount + route.path.replace(/\/$/, ""));
    }
  }
  return paths;
};

const OWNER = "CANARY-userId-owner";
const OTHER = "uuid-other-participant";
const emitted: string[] = [];
let auth: string;
let ids: Record<string, string[]>;
/** 目印 → 何か */
const canaries = new Map<string, string>([[OWNER, "他の参加者の userId"]]);
const mark = (label: string): string => {
  const value = `CANARY-${canaries.size}-${label}`;
  canaries.set(value, label);
  return value;
};
const oid = () => new mongoose.Types.ObjectId();

/** テーマ 1 つに、論点・意見・対話・資料・生成物を入れる */
const fillTheme = async (themeId: string, hidden: boolean) => {
  const m = (label: string, open: string) =>
    hidden ? mark(`非公開テーマの${label}`) : open;
  const thread = await ChatThread.create({
    userId: OWNER,
    themeId,
    messages: [{ role: "user", content: mark("他の参加者の発言") }],
  });
  canaries.set(String(thread._id), "他の参加者のスレッド ID");
  const base = { themeId, sourceOriginId: thread._id, sourceType: "chat" };
  const problem = await Problem.create({
    ...base,
    statement: m("課題", "公開の課題"),
    originalSnippets: [mark("発言の断片 originalSnippets")],
    sourceMetadata: { author: mark("取り込み元 sourceMetadata") },
  });
  const solution = await Solution.create({
    ...base,
    statement: m("解決策", "公開の解決策"),
    originalSnippets: [mark("発言の断片 originalSnippets")],
    sourceMetadata: { author: mark("取り込み元 sourceMetadata") },
  });
  const hiddenOpinion = await Problem.create({
    ...base,
    statement: mark("非公開の意見"),
    visibility: "hidden",
    hiding: { reason: "other", hiddenAt: new Date() },
  });
  await ChatThread.updateOne(
    { _id: thread._id },
    { extractedProblemIds: [problem._id, hiddenOpinion._id] }
  );
  const questions: string[] = [];
  for (const status of ["published", "draft", "withdrawn"] as const) {
    const secret = hidden || status !== "published";
    const text = secret ? mark(`論点(${status})の文`) : "公開の論点";
    const record = { reason: "理由", redactedAt: new Date() };
    const adminId = oid();
    canaries.set(String(adminId), "操作した管理者の ID");
    const q = await SharpQuestion.create({
      themeId,
      questionText: text,
      tagLine: text,
      status,
      sourceProblemIds: [hiddenOpinion._id],
      ...(status === "withdrawn" && {
        withdrawal: {
          reason: "理由",
          withdrawnAt: new Date(),
          withdrawnBy: adminId,
        },
        redaction: { ...record, redactedBy: adminId },
      }),
    });
    questions.push(String(q._id));
    const src = {
      questionId: q._id,
      questionText: text,
      sourceProblemIds: [problem._id],
    };
    const body = secret ? mark(`論点(${status})の生成物`) : "公開の生成物";
    await QuestionVisualReport.create({ ...src, overallAnalysis: body });
    await ReportExample.create({ ...src, introduction: body, issues: [] });
    await DebateAnalysis.create({ ...src, agreementPoints: [body] });
    for (const item of [problem, hiddenOpinion]) {
      await QuestionLink.create({
        questionId: q._id,
        linkedItemId: item._id,
        linkedItemType: "problem",
        linkedItemTypeModel: "Problem",
        linkType: "prompts_question",
        relevanceScore: 0.95,
        rationale: mark("結び付けの理由 rationale"),
      });
    }
  }
  const doc = await ThemeDocument.create({
    themeId,
    fileName: m("資料名", "資料.txt"),
    fileType: "txt",
    text: m("資料の本文", "公開の本文"),
    sourceGuide: { summary: mark("生成中のガイド"), topics: ["x"] },
    sourceGuideStatus: "generating",
  });
  const change = { themeId, reason: "理由", changedBy: oid() };
  canaries.set(String(change.changedBy), "操作した管理者の ID");
  await ThemeDocumentChangeLog.create({
    ...change,
    documentId: doc._id,
    action: "update",
    fileName: "資料.txt",
    previousText: mark("資料の変更前の本文"),
    newText: "公開の本文",
  });
  await PipelineConfigChangeLog.create({
    ...change,
    stageId: "chat",
    previousPrompt: mark("公開しない設定のプロンプト(履歴)"),
  });
  await Like.create({
    userId: OWNER,
    targetId: problem._id,
    targetType: "problem",
  });
  // 透明性の公開を切ったテーマのプロンプト
  await Theme.updateOne(
    { _id: themeId },
    {
      showTransparency: false,
      customPrompt: mark("公開しない設定のプロンプト"),
      ...(hidden && {
        title: mark("非公開テーマの題名"),
        description: mark("非公開テーマの説明"),
      }),
    }
  );
  return {
    thread: String(thread._id),
    questions,
    opinions: [problem, solution, hiddenOpinion].map((o) => String(o._id)),
    doc: String(doc._id),
  };
};

beforeAll(async () => {
  await connectTestDb();
  await clearDb();
  initSocketService({
    to: (room: string) => {
      const target = {
        except: () => target,
        emit: (event: string, data: unknown) => {
          emitted.push(`${room} ${event} ${JSON.stringify(data)}`);
        },
      };
      return target;
    },
  } as unknown as Server);
  auth = await loginAsFirstAdmin(app);
  await AdminUser.create({
    name: "閲覧",
    email: "editor@example.com",
    password: "editor-password",
    role: "editor",
  });
  await User.create({ userId: OWNER, displayName: "公開の表示名" });
  const themes = await Promise.all([
    createTheme(app, auth),
    createTheme(app, auth, { status: "draft" }),
    createTheme(app, auth),
  ]);
  await Theme.updateOne({ _id: themes[2] }, { status: "archived" });
  const filled = [];
  for (const [i, id] of themes.entries())
    filled.push(await fillTheme(id, i > 0));
  canaries.set("hanako@example.com", "管理者のメール");
  ids = {
    themeId: themes,
    questionId: filled.flatMap((f) => f.questions),
    threadId: filled.map((f) => f.thread),
    documentId: filled.map((f) => f.doc),
    targetId: filled.flatMap((f) => [...f.opinions, ...f.questions]),
    targetType: ["problem", "solution", "question"],
    userId: [OTHER],
  };
}, 90_000);
afterAll(disconnectTestDb);

const expand = (path: string): string[] => {
  const param = path.match(/:(\w+)/);
  if (!param) return [path];
  const values = ids[param[1]];
  if (!values) throw new Error(`値を用意していないパラメータ: ${param[1]}`);
  return values.flatMap((v) => expand(path.replace(param[0], v)));
};

const findLeaks = async (header?: string) => {
  const client = await api(app);
  const leaks = new Map<string, Set<string>>();
  for (const route of await listGetRoutes()) {
    const urls = expand(route);
    // 数十件ずつ並べて呼ぶ
    for (let i = 0; i < urls.length; i += 20) {
      await Promise.all(
        urls.slice(i, i + 20).map(async (url) => {
          const first = route.match(/:themeId/) ? url.split("/")[3] : "";
          const qid = ids.questionId[ids.themeId.indexOf(first) * 3] ?? "";
          const req = client.get(
            `${url}?userId=${OTHER}&questionId=${qid}&includeInactive=true`
          );
          if (header) req.set("Authorization", header);
          const res = await req;
          for (const [value, label] of canaries) {
            if (res.text.includes(value)) {
              const where = leaks.get(route) ?? new Set();
              leaks.set(route, where.add(label));
            }
          }
        })
      );
    }
  }
  return Object.fromEntries([...leaks].map(([k, v]) => [k, [...v].sort()]));
};

describe("読み出し API に、見せない値が出ない", () => {
  it("匿名の参加者", async () => {
    expect(await findLeaks()).toEqual({});
  }, 60_000);
  it("管理者でないアカウント（editor）", async () => {
    const editor = await login(app, "editor@example.com", "editor-password");
    expect(await findLeaks(editor)).toEqual({});
  }, 60_000);
  it("対照: 管理者には目印が見える", async () => {
    const leaks = await findLeaks(auth);
    expect(Object.keys(leaks).length).toBeGreaterThan(5);
  }, 60_000);
});

describe("取り込んだデータの付属情報", () => {
  it("本物の抽出を通しても、応答と通知に出ない", async () => {
    const { processExtraction } = await import(
      "../../workers/extractionWorker.js"
    );
    const themeId = ids.themeId[0];
    const secret = "CANARY-import-author";
    const item = await ImportedItem.create({
      sourceType: "tweet",
      content: "公園が暗い",
      metadata: { author: secret },
      themeId,
    });
    await processExtraction({
      data: {
        sourceType: "tweet",
        sourceOriginId: String(item._id),
        content: item.content,
        metadata: item.metadata,
        themeId,
      },
    } as Parameters<typeof processExtraction>[0]);
    const res = await (await api(app)).get(`/api/themes/${themeId}/detail`);
    expect(res.text).toContain("取り込みから抽出した課題");
    expect({
      detail: res.text.includes(secret),
      socket: emitted.filter((e) => e.includes(secret)).length,
    }).toEqual({ detail: false, socket: 0 });
  });
});
