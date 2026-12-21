// テーマの作成と公開の範囲を、本物の Express と MongoDB で確かめる。

import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../../services/socketService.js", () => ({
  emitNewExtraction: vi.fn(),
  emitExtractionUpdate: vi.fn(),
}));

import Theme from "../../models/Theme.js";
import {
  DB_STARTUP_TIMEOUT,
  clearDb,
  createTheme,
  loginAsAdmin,
  setTestEnv,
  startDb,
  stopDb,
} from "./helpers.js";

setTestEnv();
const { default: app } = await import("../../app.js");

beforeAll(startDb, DB_STARTUP_TIMEOUT);
afterAll(stopDb);

let auth;
beforeEach(async () => {
  await clearDb();
  auth = await loginAsAdmin(app);
});

describe("テーマの一覧", () => {
  it("非アクティブなテーマは参加者向けの一覧に出ない", async () => {
    const activeId = await createTheme(app, auth, { isActive: true });
    const inactiveId = await createTheme(app, auth, { isActive: false });
    const res = await request(app).get("/api/themes").expect(200);
    const ids = res.body.map((t) => t._id);
    expect(ids).toContain(activeId);
    expect(ids).not.toContain(inactiveId);
  });

  it("isActive を省くとアクティブとして作られる", async () => {
    const res = await request(app)
      .post("/api/themes")
      .set("Authorization", auth)
      .send({ title: "既定のテーマ", slug: "default-active" })
      .expect(201);
    expect(res.body.isActive).toBe(true);
  });

  it("新しいテーマが先に並ぶ", async () => {
    const first = await createTheme(app, auth, { title: "先" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await createTheme(app, auth, { title: "後" });
    const res = await request(app).get("/api/themes").expect(200);
    expect(res.body.map((t) => t._id)).toEqual([second, first]);
  });
});

describe("テーマの作成の入力", () => {
  it("title か slug が無ければ 400 で、作られない", async () => {
    await request(app)
      .post("/api/themes")
      .set("Authorization", auth)
      .send({ title: "slug が無い" })
      .expect(400);
    await request(app)
      .post("/api/themes")
      .set("Authorization", auth)
      .send({ slug: "no-title" })
      .expect(400);
    expect(await Theme.countDocuments()).toBe(0);
  });

  it("同じ title のテーマは 2 つ作れず、400 になる", async () => {
    await createTheme(app, auth, { title: "同じ題", slug: "first" });
    const res = await request(app)
      .post("/api/themes")
      .set("Authorization", auth)
      .send({ title: "同じ題", slug: "second" })
      .expect(400);
    expect(res.body.message).toMatch(/title/);
    expect(await Theme.countDocuments({ title: "同じ題" })).toBe(1);
  });

  it("別のテーマと同じ title に変えようとすると 400 で、変わらない", async () => {
    await createTheme(app, auth, { title: "先にある題" });
    const id = await createTheme(app, auth, { title: "変える前の題" });
    const res = await request(app)
      .put(`/api/themes/${id}`)
      .set("Authorization", auth)
      .send({ title: "先にある題" })
      .expect(400);
    expect(res.body.message).toMatch(/title/);
    const theme = await Theme.findById(id);
    expect(theme.title).toBe("変える前の題");
  });

  it("title を別の値に変えるのは通る（対照）", async () => {
    const id = await createTheme(app, auth, { title: "変える前の題" });
    await request(app)
      .put(`/api/themes/${id}`)
      .set("Authorization", auth)
      .send({ title: "変えた後の題" })
      .expect(200);
    expect((await Theme.findById(id)).title).toBe("変えた後の題");
  });

  it("同じ slug のテーマは 2 つ作れない", async () => {
    await createTheme(app, auth, { slug: "same-slug" });
    await request(app)
      .post("/api/themes")
      .set("Authorization", auth)
      .send({ title: "2 つ目", slug: "same-slug" })
      .expect(400);
    expect(await Theme.countDocuments({ slug: "same-slug" })).toBe(1);
  });
});
