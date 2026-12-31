/**
 * 表示名の更新が、保存できなかったときに成功を返さないこと の結合テスト
 *
 * 目的: 空・文字列でない・長すぎる表示名を 400 で断ることと、DB に保存できなかったときに
 *       成功を返さず 503 を返すことを確かめる。
 */
import type { Express } from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";

import User from "../../models/User.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import { api, clearDb, setTestEnv } from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

const USER_ID = "participant-sato";

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(clearDb);
afterEach(() => vi.restoreAllMocks());

const displayNameOf = async (userId: string) =>
  (await (await api(app)).get(`/api/users/${userId}`).expect(200)).body
    .displayName;

const updateDisplayName = async (userId: string, displayName: unknown) =>
  (await api(app)).put(`/api/users/${userId}`).send({ displayName });

it.each([
  ["配列", ["山田"]],
  ["オブジェクト", { last: "山田" }],
  ["数値", 1],
  ["空白だけの文字列", "  "],
  ["51字", "あ".repeat(51)],
])(
  "表示名が%sの更新は 400 で断り、表示名を変えないこと",
  async (_label, value) => {
    const before = await displayNameOf(USER_ID);

    const res = await updateDisplayName(USER_ID, value);

    expect(res.status).toBe(400);
    expect(await displayNameOf(USER_ID)).toBe(before);
  }
);

it("50字の表示名は保存すること", async () => {
  const name = "あ".repeat(50);

  expect((await updateDisplayName(USER_ID, name)).status).toBe(200);
  expect(await displayNameOf(USER_ID)).toBe(name);
});

it("前の版で保存した50字を超える表示名は、そのまま返すこと", async () => {
  const name = "あ".repeat(80);
  await User.create({ userId: USER_ID, displayName: name });

  expect(await displayNameOf(USER_ID)).toBe(name);
});

it("DB に保存できなかったら 503 を返し、表示名は前のままで、次の更新は保存できること", async () => {
  const before = await displayNameOf(USER_ID);
  vi.spyOn(User.prototype, "save").mockRejectedValueOnce(
    new Error("保存できない")
  );

  expect((await updateDisplayName(USER_ID, "山田")).status).toBe(503);
  expect(await displayNameOf(USER_ID)).toBe(before);
  expect((await updateDisplayName(USER_ID, "山田")).status).toBe(200);
  expect(await displayNameOf(USER_ID)).toBe("山田");
});

it("DB を読めなかったら、取得も更新も 503 を返すこと", async () => {
  vi.spyOn(User, "findOne").mockRejectedValue(new Error("読めない"));

  const res = await (await api(app)).get(`/api/users/${USER_ID}`);
  expect(res.status).toBe(503);
  expect((await updateDisplayName(USER_ID, "山田")).status).toBe(503);
});

it("同じ userId の最初の要求が重なっても、表示名の更新が DB に届くこと", async () => {
  // 前提: 取得と更新が同時に届き、どちらも「まだ居ない」と読んだ。取得の側が先にユーザーを作ったので、
  //       更新の側の作成は一意制約に違反する
  await User.init();
  await displayNameOf(USER_ID);
  vi.spyOn(User, "findOne").mockResolvedValueOnce(null);

  const res = await updateDisplayName(USER_ID, "山田");

  expect(res.status).toBe(200);
  vi.restoreAllMocks();
  expect((await User.findOne({ userId: USER_ID }).orFail()).displayName).toBe(
    "山田"
  );
});

it("文字列の表示名は、今までどおり保存すること（対照）", async () => {
  const res = await updateDisplayName(USER_ID, "山田");

  expect(res.status).toBe(200);
  expect(await displayNameOf(USER_ID)).toBe("山田");
});
