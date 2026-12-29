/**
 * 参考資料のソースガイドが「生成中」のまま止まったときに、管理者がやり直せること の結合テスト
 *
 * 目的: 長い間「生成中」のままの資料を、失敗した資料と同じように、再生成と一括作成でやり直せることを確かめる。
 * 背景: 生成は API のプロセスの中で走るので、途中でサーバーが止まると、資料は「生成中」のまま残る。
 *       生成中の資料は、再生成も一括作成もソースガイドの編集も断っていたので、管理者が戻せず、
 *       下書きのテーマは公開できないままになっていた（抜け道は、本文を変えるか、資料を消して足し直すこと）。
 * 仕組み: サーバーが止まった後の状態は、資料を「生成中」で直接作り、更新時刻を過去にして再現する。
 */
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/llmService.js")>()),
  callLLM: vi.fn(async () => ({
    summary: "駅前の広場を、歩く人のための場所にする計画。",
    topics: ["歩道", "自転車置き場"],
  })),
}));

import { SOURCE_GUIDE_GENERATING_TTL_MS } from "../../constants/themeDocuments.js";
import ThemeDocument from "../../models/ThemeDocument.js";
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

const ONE_MINUTE_MS = 60 * 1000;
let auth: string;
let themeId: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth, { status: "draft" });
});

/** 「生成中」になってから elapsedMs たった資料を作り、ID を返す */
const createGeneratingDocument = async (elapsedMs: number) => {
  const doc = await ThemeDocument.create({
    themeId,
    fileName: "駅前の計画.txt",
    fileType: "txt",
    text: "駅前の広場を、歩く人のための場所にする計画です。",
    sourceGuideStatus: "generating",
    sourceGuideRevision: 1,
  });
  // timestamps の自動更新を通さずに、更新時刻だけを過去にする
  const since = new Date(Date.now() - elapsedMs);
  await ThemeDocument.collection.updateOne(
    { _id: doc._id },
    { $set: { createdAt: since, updatedAt: since } }
  );
  return String(doc._id);
};

const request = async (method: "get" | "post" | "put", path: string) =>
  (await api(app))
    [method](`/api/themes/${themeId}${path}`)
    .set("Authorization", auth);

/** 資料のソースガイドの状態を、管理者向けの一覧から読む */
const listedStatus = async () =>
  (await request("get", "/documents")).body.documents[0].sourceGuideStatus;

/** 起動した生成が終わるまで待つ */
const waitUntilReady = (documentId: string) =>
  vi.waitFor(async () =>
    expect(
      (await ThemeDocument.findById(documentId).orFail()).sourceGuideStatus
    ).toBe("ready")
  );

const STALLED_MS = SOURCE_GUIDE_GENERATING_TTL_MS + ONE_MINUTE_MS;

it("生成中のまま止まった資料は、一覧で失敗として返し、再生成でやり直せること", async () => {
  const documentId = await createGeneratingDocument(STALLED_MS);
  expect(await listedStatus()).toBe("failed");

  const res = await request(
    "post",
    `/documents/${documentId}/source-guide/regenerate`
  );

  expect(res.status).toBe(202);
  await waitUntilReady(documentId);
});

it("生成中のまま止まった資料は、一括作成の対象になること", async () => {
  const documentId = await createGeneratingDocument(STALLED_MS);

  const res = await request("post", "/documents/source-guides/generate");

  expect(res.status).toBe(202);
  await waitUntilReady(documentId);
});

it("生成中のまま止まった資料は、ソースガイドを手で編集して作成済みにできること", async () => {
  const documentId = await createGeneratingDocument(STALLED_MS);

  const res = await (await api(app))
    .put(`/api/themes/${themeId}/documents/${documentId}/source-guide`)
    .set("Authorization", auth)
    .send({ summary: "駅前の広場の計画。", topics: ["歩道"] });

  expect(res.status).toBe(200);
  expect(res.body.sourceGuideStatus).toBe("ready");
});

it("生成中のまま止まった資料があるテーマの公開は、資料を作成に失敗として知らせること", async () => {
  await createGeneratingDocument(STALLED_MS);

  const res = await (await api(app))
    .put(`/api/themes/${themeId}`)
    .set("Authorization", auth)
    .send({ status: "active" });

  expect(res.status).toBe(409);
  expect(res.body.message).toContain("駅前の計画.txt（作成に失敗）");
});

it("生成中になって間もない資料の再生成は、今までどおり断ること（対照）", async () => {
  const documentId = await createGeneratingDocument(ONE_MINUTE_MS);
  expect(await listedStatus()).toBe("generating");

  const res = await request(
    "post",
    `/documents/${documentId}/source-guide/regenerate`
  );

  expect(res.status).toBe(409);
});
