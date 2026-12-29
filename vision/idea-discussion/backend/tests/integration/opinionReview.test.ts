/**
 * 管理者が確かめてから意見を公開する設定の結合テスト（Issue #512 の第 2 段階）
 *
 * 目的: 公開のしかたが after_review のテーマで、管理者が読んでいない文が参加者に届かないことを、
 *       本物の Express（app.ts）と MongoDB で確かめる。
 * 内容:
 *   - 抽出した意見は確認待ちになり、参加者向けの API・テーマのルームの通知・AI への入力に出ない
 *   - 公開できるのは、管理者が読んだ版の文だけ。公開した後に文が書き換わったら、確認待ちに戻る
 *   - 設定を選んでいない既存のテーマは、今までどおり、すぐに公開する
 * 前提: LLM だけを差し替える。Socket.IO は、送った内容を記録する偽物にする。
 */
import type { Express } from "express";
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

import ChatThread from "../../models/ChatThread.js";
import ImportedItem from "../../models/ImportedItem.js";
import Problem from "../../models/Problem.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Solution from "../../models/Solution.js";
import Theme from "../../models/Theme.js";
import { callLLM } from "../../services/llmService.js";
import { initSocketService } from "../../services/socketService.js";
import { processExtraction } from "../../workers/extractionWorker.js";
import { generateSharpQuestions } from "../../workers/questionGenerator.js";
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

const AUTHOR = "uuid-佐藤さんの端末";
const FIRST = "山田さんの店の前は、自転車でふさがっている。";
const OPEN = "駅の裏の道は、夜に明かりが足りない。";
const REWRITTEN = "山田太郎さんの店の前は、放置自転車でふさがっている。";
const SOLUTION = "山田さんの店の前に、駐輪場を作る。";

let auth: string;
let themeId: string;
let threadId: string;
/** 次の抽出で AI が返す応答。関数なら、応答を待つ間の出来事を起こせる */
let extraction: () => Promise<object> | object;
let emitted: { room: string; event: string; data: Record<string, unknown> }[];

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  vi.clearAllMocks();
  emitted = [];
  initSocketService({
    to: (room: string) => {
      const target = {
        except: () => target,
        emit: (event: string, data: unknown) =>
          emitted.push({ room, event, data: JSON.parse(JSON.stringify(data)) }),
      };
      return target;
    },
  } as unknown as Server);
  vi.mocked(callLLM).mockImplementation((async (
    _messages: unknown,
    _json: unknown,
    _model: unknown,
    options?: { purpose?: string }
  ) => {
    if (options?.purpose?.startsWith("extraction")) return extraction();
    if (options?.purpose === "question_generation") {
      return { questions: [{ question: "論点", tagLine: "", tags: [] }] };
    }
    return { is_relevant: false };
  }) as unknown as typeof callLLM);

  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth, {
    opinionPublicationMode: "after_review",
  });
  const thread = await ChatThread.create({
    themeId,
    userId: AUTHOR,
    messages: [{ role: "user", content: "店の前が通れない" }],
  });
  threadId = String(thread._id);
});

const extract = async (response: typeof extraction) => {
  extraction = response;
  await processExtraction({
    data: { sourceType: "chat", sourceOriginId: threadId },
  });
};
const add = (statement = FIRST, type = "problem") =>
  extract(() => ({ additions: [{ type, statement }], updates: [] }));
const rewrite = (id: unknown, statement = REWRITTEN) =>
  extract(() => ({
    additions: [],
    updates: [{ id: String(id), type: "problem", statement }],
  }));

const listForAdmin = async () => {
  const res = await (await api(app))
    .get(`/api/themes/${themeId}/opinions`)
    .set("Authorization", auth)
    .expect(200);
  return res.body.opinions as {
    _id: string;
    type: string;
    statement: string;
    version: number;
    visibility: string;
  }[];
};
const approve = async (opinions: unknown, authorization = auth) =>
  (await api(app))
    .post(`/api/themes/${themeId}/opinions/approve`)
    .set("Authorization", authorization)
    .send({ opinions });
/** 管理画面で一覧を読み、そのとき見えた版を公開する */
const approveAll = async () =>
  approve(
    (await listForAdmin()).map(({ _id, type, version }) => ({
      id: _id,
      type,
      version,
    }))
  );
const setMode = async (opinionPublicationMode: string) =>
  (await api(app))
    .put(`/api/themes/${themeId}`)
    .set("Authorization", auth)
    .send({ opinionPublicationMode });

/** 参加者（書いた本人の userId を付けた場合も含む）に返る応答の全文 */
const participantViews = async () => {
  const client = await api(app);
  const bodies: string[] = [];
  for (const path of [
    `/api/themes/${themeId}/detail`,
    `/api/themes/${themeId}/detail?userId=${encodeURIComponent(AUTHOR)}`,
    `/api/themes/${themeId}/problems`,
    `/api/themes/${themeId}/solutions`,
    "/api/top-page-data",
  ]) {
    const res = await client.get(path).expect(200);
    bodies.push(res.text);
  }
  return bodies.join("\n");
};
const themeRoomEvents = () =>
  emitted.filter(({ room }) => room === `theme:${themeId}`);

describe("確かめてから公開するテーマ", () => {
  it("抽出した意見を参加者に見せず、書いた本人のスレッドにだけ、確認待ちと知らせる", async () => {
    await add(FIRST);
    await add(SOLUTION, "solution");

    expect(await participantViews()).not.toContain("山田");
    expect(themeRoomEvents()).toEqual([]);
    expect(emitted).toHaveLength(2);
    for (const { room, data } of emitted) {
      expect(room).toBe(`thread:${threadId}`);
      expect(data.awaitingReview).toBe(true);
    }
    expect((await listForAdmin()).map(({ visibility }) => visibility)).toEqual([
      "pending",
      "pending",
    ]);
  });

  it("確認待ちの意見を、重要論点を作る AI に渡さない", async () => {
    await setMode("automatic");
    await add(OPEN);
    await setMode("after_review");
    await add(FIRST);
    await generateSharpQuestions(themeId);

    const inputs = vi
      .mocked(callLLM)
      .mock.calls.filter(([, , , o]) => o?.purpose === "question_generation")
      .map(([messages]) => JSON.stringify(messages));
    expect(inputs.join()).toContain(OPEN);
    expect(inputs.join()).not.toContain("山田");
  });

  it("取り込んだ意見も、確認待ちにする", async () => {
    const item = await ImportedItem.create({
      sourceType: "tweet",
      content: "店の前が通れない",
      themeId,
    });
    extraction = () => ({
      additions: [{ type: "problem", statement: FIRST }],
    });
    await processExtraction({
      data: { sourceType: "tweet", sourceOriginId: String(item._id) },
    });

    expect((await Problem.findOne().orFail()).visibility).toBe("pending");
    expect(themeRoomEvents()).toEqual([]);
  });

  it("まとめて公開すると、参加者に見え、画面に読み直しを知らせ、重要論点に結び付ける", async () => {
    await SharpQuestion.create({
      themeId,
      questionText: "店の前をどう使うか？",
      status: "published",
    });
    await add(FIRST);
    await add(SOLUTION, "solution");
    const linkingCalls = () =>
      vi
        .mocked(callLLM)
        .mock.calls.filter(([, , , o]) => o?.purpose === "linking").length;
    expect(linkingCalls()).toBe(0);

    const res = await approveAll();

    expect(res.status).toBe(200);
    expect(res.body.approvedIds).toHaveLength(2);
    expect(res.body.skippedIds).toEqual([]);
    const views = await participantViews();
    expect(views).toContain(FIRST);
    expect(views).toContain(SOLUTION);
    expect(themeRoomEvents().map(({ event }) => event)).toContain(
      "opinions-changed"
    );
    await vi.waitFor(() => expect(linkingCalls()).toBe(2));
  });

  it("まとめて公開する途中で失敗しても、先に公開した意見を知らせ、重要論点に結び付ける", async () => {
    await SharpQuestion.create({
      themeId,
      questionText: "店の前をどう使うか？",
      status: "published",
    });
    await add(FIRST);
    await add(SOLUTION, "solution");
    const opinions = (await listForAdmin())
      .map(({ _id, type, version }) => ({ id: _id, type, version }))
      .sort((a, b) => a.type.localeCompare(b.type));
    const failure = vi
      .spyOn(Solution, "updateOne")
      .mockRejectedValueOnce(new Error("DB に届かない"));

    const res = await approve(opinions);
    failure.mockRestore();

    expect(res.status).toBe(500);
    expect(await participantViews()).toContain(FIRST);
    expect(themeRoomEvents().map(({ event }) => event)).toContain(
      "opinions-changed"
    );
    await vi.waitFor(() =>
      expect(
        vi
          .mocked(callLLM)
          .mock.calls.filter(([, , , o]) => o?.purpose === "linking")
      ).toHaveLength(1)
    );
  });

  it("AI が同じ文を更新として返しても、公開した意見を確認待ちに戻さない", async () => {
    await add(FIRST);
    const [{ _id, version }] = await listForAdmin();
    await approveAll();

    await rewrite(_id, FIRST);

    expect(await listForAdmin()).toMatchObject([
      { visibility: "public", version },
    ]);
  });

  it("文を書き換える途中で管理者が公開しても、書き換えを捨てず、確認待ちに戻す", async () => {
    await add(FIRST);
    const [{ _id }] = await listForAdmin();
    const original = Problem.findOneAndUpdate.bind(Problem);
    let calls = 0;
    // 1 つ目の更新（公開中が条件）が外れた後、2 つ目（確認待ち・非公開が条件）の前に公開する
    const spy = vi.spyOn(Problem, "findOneAndUpdate").mockImplementation(((
      ...args: Parameters<typeof original>
    ) => {
      calls += 1;
      return calls === 2
        ? approveAll().then(() => original(...args))
        : original(...args);
    }) as unknown as typeof Problem.findOneAndUpdate);

    await rewrite(_id);
    spy.mockRestore();

    expect(await listForAdmin()).toMatchObject([
      { statement: REWRITTEN, visibility: "pending" },
    ]);
    expect(await participantViews()).not.toContain("山田");
  });

  it("管理者が読んだ後に文が書き換わった意見は、公開しない", async () => {
    await add(FIRST);
    const [read] = await listForAdmin();
    await rewrite(read._id);

    const res = await approve([
      { id: read._id, type: read.type, version: read.version },
    ]);

    expect(res.body).toEqual({ approvedIds: [], skippedIds: [read._id] });
    expect(await participantViews()).not.toContain("山田");
  });

  it("公開した意見の文が会話の続きで書き換わったら、確認待ちに戻し、開いている画面からも消す", async () => {
    await add(FIRST);
    const [{ _id }] = await listForAdmin();
    await approveAll();
    // 公開した後の結び付けの知らせ（まだ公開中の文）を待ってから、書き換える
    await vi.waitFor(() =>
      expect(themeRoomEvents().map(({ event }) => event)).toContain(
        "extraction-update"
      )
    );
    emitted = [];

    await rewrite(_id);

    expect(await participantViews()).not.toContain("山田");
    expect(themeRoomEvents()).toEqual([
      {
        room: `theme:${themeId}`,
        event: "opinions-changed",
        data: { themeId },
      },
    ]);
    // 書いた本人には、消えた理由が分かるよう、確認待ちに戻ったことを知らせる
    expect(emitted).toContainEqual(
      expect.objectContaining({
        room: `thread:${threadId}`,
        data: expect.objectContaining({ awaitingReview: true }),
      })
    );
    await approveAll();
    expect(await participantViews()).toContain(REWRITTEN);
  });

  it("公開しないと決めた意見は非公開にでき、会話が続いても確認待ちに戻らない", async () => {
    await add(FIRST);
    const [{ _id }] = await listForAdmin();
    await (await api(app))
      .post(`/api/themes/${themeId}/opinions/problem/${_id}/hide`)
      .set("Authorization", auth)
      .send({ reason: "personal_info" })
      .expect(200);

    await rewrite(_id);

    expect((await listForAdmin())[0].visibility).toBe("hidden");
    expect((await approveAll()).body.approvedIds).toEqual([]);
    const detail = await (await api(app)).get(`/api/themes/${themeId}/detail`);
    expect(detail.body.hiddenOpinions).toMatchObject({ total: 1 });
    expect(detail.text).not.toContain("山田");
  });
});

describe("設定の切り替え", () => {
  it("選んでいないテーマでは、抽出した意見をすぐに公開し、書き換わっても公開のままにする", async () => {
    await Theme.collection.updateMany(
      {},
      { $unset: { opinionPublicationMode: "" } }
    );
    await add(FIRST);
    expect(await participantViews()).toContain(FIRST);
    expect(themeRoomEvents().map(({ event }) => event)).toContain(
      "new-extraction"
    );

    await rewrite((await Problem.findOne().orFail())._id);
    expect(await participantViews()).toContain(REWRITTEN);
  });

  it("AI の応答を待つ間に切り替えても、その抽出から確認待ちにする。前からの公開の意見は、公開のままにする", async () => {
    await setMode("automatic");
    await add(FIRST);

    await extract(async () => {
      await setMode("after_review");
      return {
        additions: [{ type: "solution", statement: SOLUTION }],
        updates: [],
      };
    });

    const views = await participantViews();
    expect(views).toContain(FIRST);
    expect(views).not.toContain(SOLUTION);
  });

  it("自動の公開に戻しても、確認待ちの意見は公開しない", async () => {
    await add(FIRST);
    expect((await setMode("automatic")).status).toBe(200);
    await rewrite((await Problem.findOne().orFail())._id);

    expect(await participantViews()).not.toContain("山田");
  });

  it("切り替えると、開いている参加者の画面に読み直しを知らせ、案内のもとになる設定を返す。変えなければ知らせない", async () => {
    await setMode("after_review");
    expect(themeRoomEvents()).toEqual([]);

    await setMode("automatic");
    expect(themeRoomEvents().map(({ event }) => event)).toEqual([
      "opinions-changed",
    ]);
    await setMode("after_review");
    const detail = await (await api(app)).get(`/api/themes/${themeId}/detail`);
    expect(detail.body.theme.opinionPublicationMode).toBe("after_review");
  });

  it("知らない値を拒否する", async () => {
    expect((await setMode("sometimes")).status).toBe(400);
  });
});

describe("管理者が確認忘れに気づくための件数", () => {
  const readCount = async (authorization = auth) =>
    (await api(app))
      .get(`/api/themes/${themeId}/opinions/pending-count`)
      .set("Authorization", authorization);
  const listThemes = async (query: string, authorization = auth) => {
    const res = await (await api(app))
      .get(`/api/themes${query}`)
      .set("Authorization", authorization)
      .expect(200);
    return res.body as { _id: string; pendingOpinionCount?: number }[];
  };

  it("課題と解決策を合わせて数え、公開すると減る。ほかのテーマの分は数えない", async () => {
    const otherThemeId = await createTheme(app, auth);
    await add(FIRST);
    await add(SOLUTION, "solution");

    expect((await readCount()).body).toEqual({ count: 2 });
    const counts = Object.fromEntries(
      (await listThemes("?includeInactive=true")).map((theme) => [
        theme._id,
        theme.pendingOpinionCount,
      ])
    );
    expect(counts).toEqual({ [themeId]: 2, [otherThemeId]: 0 });

    await approveAll();
    expect((await readCount()).body).toEqual({ count: 0 });
  });

  it("参加者には返さない", async () => {
    await add(FIRST);

    expect((await readCount("")).status).toBe(401);
    for (const theme of [
      ...(await listThemes("", "")),
      ...(await listThemes("?includeInactive=true", "")),
    ]) {
      expect(theme).not.toHaveProperty("pendingOpinionCount");
    }
  });

  it("テーマの ID が不正なら 400 を返す", async () => {
    const res = await (await api(app))
      .get("/api/themes/invalid/opinions/pending-count")
      .set("Authorization", auth);
    expect(res.status).toBe(400);
  });
});

describe("公開する操作の認可と入力", () => {
  it("管理者でなければ公開できない", async () => {
    await add(FIRST);
    const [{ _id, version }] = await listForAdmin();
    const res = await approve([{ id: _id, type: "problem", version }], "");
    expect(res.status).toBe(401);
    expect((await listForAdmin())[0].visibility).toBe("pending");
  });

  it("別のテーマの意見は公開しない", async () => {
    await add(FIRST);
    const [{ _id, version }] = await listForAdmin();
    const otherThemeId = await createTheme(app, auth);
    const res = await (await api(app))
      .post(`/api/themes/${otherThemeId}/opinions/approve`)
      .set("Authorization", auth)
      .send({ opinions: [{ id: _id, type: "problem", version }] });
    expect(res.body).toEqual({ approvedIds: [], skippedIds: [_id] });
    expect((await listForAdmin())[0].visibility).toBe("pending");
  });

  it.each([
    ["配列でない", "all"],
    ["空", []],
    ["版が無い", [{ id: "a".repeat(24), type: "problem" }]],
    ["ID が演算子", [{ id: { $ne: null }, type: "problem", version: 1 }]],
  ])("不正な入力（%s）を 400 で断る", async (_name, opinions) => {
    expect((await approve(opinions)).status).toBe(400);
  });
});

it("書き出して取り込んでも、確認待ちの意見と公開のしかたが変わらない", async () => {
  await add(FIRST);
  const client = await api(app);
  const exported = await client
    .get(`/api/themes/${themeId}/export`)
    .set("Authorization", auth)
    .expect(200);
  // 公開の状態を知らない v2.0.0 までの版に、取り込みを断らせる
  expect(exported.body.version).toBe("1.1.0");

  await client
    .post("/api/themes/import")
    .set("Authorization", auth)
    .send(exported.body)
    .expect(201);

  const imported = await Theme.findOne({ _id: { $ne: themeId } }).orFail();
  expect(imported.opinionPublicationMode).toBe("after_review");
  expect(await Problem.findOne({ themeId: imported._id }).lean()).toMatchObject(
    { statement: FIRST, visibility: "pending" }
  );
  expect(await Solution.countDocuments()).toBe(0);
});
