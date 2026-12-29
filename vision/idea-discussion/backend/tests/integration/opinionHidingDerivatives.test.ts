/**
 * 非公開にした意見から派生したものの結合テスト（Issue #512）
 *
 * 目的: 意見を非公開にした後に、同じ内容が別の形で参加者に見え続けないか、管理者が気付けるかを確かめる。
 * 内容:
 *   - その意見への反応から抽出した公開中の意見を、管理者に知らせる
 *   - 材料の記録が欠けている以前の「その他の意見」は、同じ版の要約をすべて止める
 *   - 非公開の意見を含む書き出しファイルは、公開の状態を知らない版が断る形式の版にする
 */
import type { Express } from "express";
import mongoose from "mongoose";
import type { Server } from "socket.io";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/llmService.js")>()),
  callLLM: vi.fn(async () => ({ is_relevant: false })),
}));

import ChatThread from "../../models/ChatThread.js";
import OtherOpinions from "../../models/OtherOpinions.js";
import Problem from "../../models/Problem.js";
import Solution from "../../models/Solution.js";
import { findOriginStatement } from "../../services/opinionOrigin.js";
import { initSocketService } from "../../services/socketService.js";
import type { OpinionOriginType } from "../../types/index.js";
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
/** 意見の抽出元のスレッド（書き出しでは、実在するスレッドが要る） */
let threadId: mongoose.Types.ObjectId;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  const room = { emit: () => true, except: () => room };
  initSocketService({ to: () => room } as unknown as Server);
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);
  threadId = (await ChatThread.create({ userId: "uuid-参加者", themeId }))._id;
});

const createProblem = async (statement: string, extra: object = {}) =>
  String(
    (
      await Problem.create({
        statement,
        themeId,
        sourceOriginId: threadId,
        sourceType: "chat",
        ...extra,
      })
    )._id
  );

const createSolution = async (statement: string): Promise<string> =>
  String(
    (
      await Solution.create({
        statement,
        themeId,
        sourceOriginId: threadId,
        sourceType: "chat",
      })
    )._id
  );

const hide = async (opinionId: string, type: OpinionOriginType = "problem") => {
  const res = await (await api(app))
    .post(`/api/themes/${themeId}/opinions/${type}/${opinionId}/hide`)
    .set("Authorization", auth)
    .send({ reason: "personal_info" });
  expect(res.status).toBe(200);
  return res.body;
};

const readSummaries = async (id = themeId): Promise<string[]> => {
  const res = await (await api(app)).get(`/api/themes/${id}/detail`);
  return res.body.otherOpinions.groups.map(
    ({ summary }: { summary: string }) => summary
  );
};

const exportTheme = async () =>
  (
    await (
      await api(app)
    )
      .get(`/api/themes/${themeId}/export`)
      .set("Authorization", auth)
  ).body;

/** 2つ目の要約にも hiddenId を使ったが、1つ目にだけ記録した版（v2.0.0 までの記録のしかた）を作る */
const createOtherOpinions = async (hiddenId: string, extra: object = {}) => {
  const benchId = await createProblem("ベンチが足りない。");
  return OtherOpinions.create({
    themeId,
    groups: [
      { summary: "一つ目の要約", problemIds: [hiddenId] },
      { summary: "二つ目の要約", problemIds: [benchId] },
    ],
    version: 1,
    ...extra,
  });
};

it("その意見と、それを材料にした要約への反応から抽出した、公開中の意見だけを知らせる", async () => {
  const hiddenId = await createProblem("山田さんの病歴が心配。");
  const version = await createOtherOpinions(hiddenId, {
    recordsAllSources: true,
  });
  const from = (
    type: OpinionOriginType,
    id: string | mongoose.Types.ObjectId,
    minutesAgo: number
  ) => ({
    originOpinion: { type, id: new mongoose.Types.ObjectId(id) },
    createdAt: new Date(Date.now() - minutesAgo * 60_000),
  });
  await createProblem("私も心配。", from("problem", hiddenId, 1));
  await Solution.create({
    statement: "見守りを増やす。",
    themeId,
    sourceOriginId: threadId,
    sourceType: "chat",
    ...from("otherOpinion", version.groups[0]._id, 2),
  });
  await createProblem("別の要約への反応", {
    ...from("otherOpinion", version.groups[1]._id, 3),
  });
  await createProblem("別の意見への反応", {
    ...from("problem", new mongoose.Types.ObjectId(), 4),
  });
  await createProblem("すでに非公開の反応", {
    ...from("problem", hiddenId, 5),
    visibility: "hidden",
    hiding: { reason: "other", hiddenAt: new Date() },
  });

  const { derivedOpinions } = await hide(hiddenId);

  expect(derivedOpinions).toEqual([
    expect.objectContaining({ type: "problem", statement: "私も心配。" }),
    expect.objectContaining({
      type: "solution",
      statement: "見守りを増やす。",
    }),
  ]);
  // 自動では非公開にしない
  expect(await Problem.countDocuments({ visibility: "hidden" })).toBe(2);
});

it("材料の記録が欠けている以前の「その他の意見」は、1件でも非公開なら、同じ版の要約をどれも見せず、AI にも渡さない", async () => {
  const hiddenId = await createProblem("山田さんの病歴が心配。");
  const version = await createOtherOpinions(hiddenId);
  expect(await readSummaries()).toHaveLength(2);

  expect((await hide(hiddenId)).otherOpinionsStale).toBe(true);

  expect(await readSummaries()).toEqual([]);
  expect(
    await findOriginStatement(
      { type: "otherOpinion", id: version.groups[1]._id },
      themeId,
      { acceptedOrigin: true }
    )
  ).toBeNull();
});

it("AI に渡した意見を記録した「その他の意見」は、どの要約にも記録の無い意見を非公開にしても、すべての要約を止め、書き出して取り込んだ先でも同じにする", async () => {
  const hiddenId = await createProblem("山田さんの病歴が心配。");
  const benchId = await createProblem("ベンチが足りない。");
  const version = await OtherOpinions.create({
    themeId,
    // AI は 2 件とも読んで要約を書いたが、材料としてベンチの意見だけを返した
    groups: [{ summary: "ベンチと病歴の要約", problemIds: [benchId] }],
    recordsAllSources: true,
    sourceProblemIds: [hiddenId, benchId],
    sourceSolutionIds: [],
    version: 1,
  });
  await createProblem("私も病歴が心配。", {
    originOpinion: { type: "otherOpinion", id: version.groups[0]._id },
  });
  expect(await readSummaries()).toEqual(["ベンチと病歴の要約"]);

  const followUps = await hide(hiddenId);

  expect(followUps.otherOpinionsStale).toBe(true);
  expect(followUps.derivedOpinions).toEqual([
    expect.objectContaining({ statement: "私も病歴が心配。" }),
  ]);
  expect(await readSummaries()).toEqual([]);

  const imported = await (await api(app))
    .post("/api/themes/import")
    .set("Authorization", auth)
    .send(await exportTheme());

  expect(imported.status).toBe(201);
  const { default: Theme } = await import("../../models/Theme.js");
  await Theme.updateOne({ _id: imported.body.themeId }, { status: "active" });
  expect(await readSummaries(imported.body.themeId)).toEqual([]);
});

it("要約ごとの材料だけを記録した以前の「その他の意見」は、関係する要約だけを止め、書き出して取り込んだ先でも同じにする", async () => {
  const hiddenId = await createProblem("山田さんの病歴が心配。");
  await createOtherOpinions(hiddenId, { recordsAllSources: true });
  await hide(hiddenId);
  expect(await readSummaries()).toEqual(["二つ目の要約"]);

  const imported = await (await api(app))
    .post("/api/themes/import")
    .set("Authorization", auth)
    .send(await exportTheme());

  expect(imported.status).toBe(201);
  const { default: Theme } = await import("../../models/Theme.js");
  await Theme.updateOne({ _id: imported.body.themeId }, { status: "active" });
  expect(await readSummaries(imported.body.themeId)).toEqual(["二つ目の要約"]);
});

it("解決策を材料にした「その他の意見」（要約ごとの材料だけを記録した版）も、非公開にすると、関係する要約と、そこへの反応から抽出した意見を知らせ、取り込んだ先でも止める", async () => {
  const hiddenId = await createSolution("山田さんの店の前で祭りをやめる。");
  const keepId = await createSolution("祭りは続ける。");
  const version = await OtherOpinions.create({
    themeId,
    groups: [
      { summary: "やめる", problemIds: [], solutionIds: [hiddenId] },
      { summary: "続ける", problemIds: [], solutionIds: [keepId] },
    ],
    recordsAllSources: true,
    version: 1,
  });
  await createProblem("私もやめてほしい。", {
    originOpinion: { type: "otherOpinion", id: version.groups[0]._id },
  });
  expect(await readSummaries()).toEqual(["やめる", "続ける"]);

  const followUps = await hide(hiddenId, "solution");

  expect(followUps.otherOpinionsStale).toBe(true);
  expect(followUps.derivedOpinions).toEqual([
    expect.objectContaining({ statement: "私もやめてほしい。" }),
  ]);
  expect(await readSummaries()).toEqual(["続ける"]);
  expect(
    await findOriginStatement(
      { type: "otherOpinion", id: version.groups[0]._id },
      themeId,
      { acceptedOrigin: true }
    )
  ).toBeNull();

  const imported = await (await api(app))
    .post("/api/themes/import")
    .set("Authorization", auth)
    .send(await exportTheme());
  expect(imported.status).toBe(201);
  const { default: Theme } = await import("../../models/Theme.js");
  await Theme.updateOne({ _id: imported.body.themeId }, { status: "active" });
  expect(await readSummaries(imported.body.themeId)).toEqual(["続ける"]);
});

it("非公開の意見を含むときだけ、書き出しファイルの形式の版を上げる", async () => {
  const hiddenId = await createProblem("山田さんの病歴が心配。");
  expect((await exportTheme()).version).toBe("1.0.0");

  await hide(hiddenId);

  expect((await exportTheme()).version).toBe("1.1.0");
});
