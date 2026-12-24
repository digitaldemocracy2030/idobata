/**
 * 利用者画面のログイン必須（サイト設定の requireLogin）の結合テスト
 *
 * 目的: 本物の Express（app.ts）と MongoDB を通して、次のことを確かめる。
 *   - 既定（requireLogin を設定していない状態）では、これまでどおりログインなしで使える
 *   - ログイン必須にすると、トークンのない参加者の読み書きが拒否される
 *   - 閲覧用のアカウント（viewer）は、利用者画面の API を使えるが、管理者の操作はできない
 * 注意: ログイン必須の切り替えも、管理者として API（PUT /api/site-config）を呼んで行う。
 */
import type { Express } from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../services/llmService.js")>();
  return {
    ...original,
    callLLM: vi.fn(async () => "AI の返事です。どんな場面で困りましたか？"),
    callLLMWithTools: vi.fn(
      async () => "AI の返事です。どんな場面で困りましたか？"
    ),
  };
});
vi.mock("../../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn(async () => undefined),
}));

import AdminUser from "../../models/AdminUser.js";
import SiteConfig from "../../models/SiteConfig.js";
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
beforeEach(clearDb);

/** 参加者に配る、閲覧用の共有アカウント */
const VIEWER = {
  name: "閲覧用 共有アカウント",
  email: "viewer@example.com",
  password: "shared viewer password 789",
  role: "viewer",
} as const;

/** 参加者の端末が作る userId */
const PARTICIPANT = "uuid-参加者の端末";

let adminAuth: string;
let themeId: string;

beforeEach(async () => {
  // 前提: 管理者がテーマを 1 つ公開している
  adminAuth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, adminAuth);
});

/** 管理者として、サイト設定のログイン必須を切り替える */
const setRequireLogin = async (requireLogin: boolean) => {
  await (await api(app))
    .put("/api/site-config")
    .set("Authorization", adminAuth)
    .send({
      title: "みんなの意見交換の場",
      aboutMessage: "# このサイトについて",
      requireLogin,
    })
    .expect(200);
};

/** 管理者として閲覧用のアカウントを作り、そのアカウントでログインする */
const loginAsViewer = async (): Promise<string> => {
  await (await api(app))
    .post("/api/auth/users")
    .set("Authorization", adminAuth)
    .send(VIEWER)
    .expect(201);
  return login(app, VIEWER.email, VIEWER.password);
};

/** 参加者として、テーマの一覧を読む */
const readThemes = async (auth?: string) => {
  const req = (await api(app)).get("/api/themes");
  if (auth) req.set("Authorization", auth);
  return req;
};

/** 参加者として、チャットに書き込む */
const postMessage = async (auth?: string) => {
  const req = (await api(app))
    .post(`/api/themes/${themeId}/chat/messages`)
    .send({ userId: PARTICIPANT, message: "広場に日陰がほしいです" });
  if (auth) req.set("Authorization", auth);
  return req;
};

describe("既定では、ログインなしで使える", () => {
  it("サイト設定をまだ作っていなくても、読み書きできる", async () => {
    expect(await SiteConfig.countDocuments()).toBe(0);

    expect((await readThemes()).status).toBe(200);
    expect((await postMessage()).status).toBe(200);
  });

  it("requireLogin の項目が無い、以前の版のサイト設定でも、読み書きできる", async () => {
    // 前提: この項目が増える前の版で保存した設定。スキーマの既定値が入らないよう、直接書き込む
    await SiteConfig.collection.insertOne({
      title: "以前の版で作ったサイト",
      aboutMessage: "",
    });

    expect((await readThemes()).status).toBe(200);
    expect((await postMessage()).status).toBe(200);
    const res = await (await api(app)).get("/api/site-config");
    expect(res.body.requireLogin).toBe(false);
  });
});

describe("サイト設定は、いつも 1 件だけを読み書きする", () => {
  it("設定がまだ無いときに、参加者の取得と管理者の更新が同時に来ても、ログイン必須が効くこと", async () => {
    // 前提: 公開した直後に、参加者が画面を開くのと同時に、管理者がログイン必須にした場合。
    //       2 件できると、管理者が保存した方ではない設定を読んで、ログインなしで通してしまう
    const server = await api(app);
    const readSiteConfig = () => server.get("/api/site-config").expect(200);

    await Promise.all([
      readSiteConfig(),
      readSiteConfig(),
      setRequireLogin(true),
      readSiteConfig(),
      readSiteConfig(),
    ]);

    expect(await SiteConfig.countDocuments()).toBe(1);
    expect((await readThemes()).status).toBe(401);
  });
});

describe("ログイン必須にすると、有効なトークンが要る", () => {
  beforeEach(async () => {
    await setRequireLogin(true);
  });

  it("トークンが無ければ、読み書きとも 401 で、テーマの中身は返らない", async () => {
    const read = await readThemes();

    expect(read.status).toBe(401);
    expect(JSON.stringify(read.body)).not.toContain("駅前の広場");
    expect((await postMessage()).status).toBe(401);
  });

  it("不正なトークンなら 401", async () => {
    expect((await readThemes("Bearer not-a-real-token")).status).toBe(401);
  });

  it("削除されたアカウントのトークンなら 401", async () => {
    const viewerAuth = await loginAsViewer();
    await AdminUser.deleteOne({ email: VIEWER.email });

    expect((await readThemes(viewerAuth)).status).toBe(401);
  });

  it("トークンが無くても、サイト設定は読めるが、書き換えられない", async () => {
    const read = await (await api(app)).get("/api/site-config");
    const write = await (await api(app))
      .put("/api/site-config")
      .send({ title: "書き換え", aboutMessage: "", requireLogin: false });

    expect(read.status).toBe(200);
    expect(read.body.requireLogin).toBe(true);
    expect(write.status).toBe(401);
    expect((await SiteConfig.findOne().lean())?.requireLogin).toBe(true);
  });

  it("閲覧用のアカウントなら読み書きできる（対照）", async () => {
    const viewerAuth = await loginAsViewer();

    expect((await readThemes(viewerAuth)).status).toBe(200);
    expect((await postMessage(viewerAuth)).status).toBe(200);
  });

  it("管理者のトークンでも読める", async () => {
    expect((await readThemes(adminAuth)).status).toBe(200);
  });

  it("ログイン必須をやめると、またログインなしで読める", async () => {
    await setRequireLogin(false);

    expect((await readThemes()).status).toBe(200);
  });
});

describe("閲覧用のアカウント（viewer）は、管理者の操作をできない", () => {
  let viewerAuth: string;

  beforeEach(async () => {
    viewerAuth = await loginAsViewer();
  });

  it("サイト設定・テーマの書き換えと、ユーザーの一覧は 403", async () => {
    const siteConfig = await (await api(app))
      .put("/api/site-config")
      .set("Authorization", viewerAuth)
      .send({ title: "書き換え", aboutMessage: "", requireLogin: false });
    const theme = await (await api(app))
      .put(`/api/themes/${themeId}`)
      .set("Authorization", viewerAuth)
      .send({ title: "書き換え" });
    const users = await (await api(app))
      .get("/api/auth/users")
      .set("Authorization", viewerAuth);

    expect(siteConfig.status).toBe(403);
    expect(theme.status).toBe(403);
    expect(users.status).toBe(403);
  });

  it("参加者に見せていない準備中のテーマは、見えない", async () => {
    const draftThemeId = await createTheme(app, adminAuth, {
      title: "準備中のテーマ",
      status: "draft",
    });

    const detail = await (await api(app))
      .get(`/api/themes/${draftThemeId}`)
      .set("Authorization", viewerAuth);

    expect(detail.status).toBe(404);
    expect(JSON.stringify((await readThemes(viewerAuth)).body)).not.toContain(
      "準備中のテーマ"
    );
  });
});
