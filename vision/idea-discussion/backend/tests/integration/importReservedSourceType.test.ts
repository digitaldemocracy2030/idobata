/**
 * 外部データの取り込みが、内部で使っている種類（chat）の行を受け付けないこと の結合テスト
 *
 * 目的: 受け付けた行（201）が、抽出されないまま残らないことを確かめる。
 * 背景: 種類（sourceType）の "chat" は、意見の出所が対話であることを表す値として内部で使っている。
 *       取り込みで "chat" と書いた行は 201 で受け付けていたが、抽出がその行の ID を会話の ID として探し、
 *       見つからずに終わるので、行は pending のまま残り、AI は呼ばれず、意見も出なかった。
 */
import type { Express } from "express";
import type { Server } from "socket.io";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../services/llmService.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/llmService.js")>()),
  callLLM: vi.fn(),
}));

import ImportedItem from "../../models/ImportedItem.js";
import Problem from "../../models/Problem.js";
import { callLLM } from "../../services/llmService.js";
import { initSocketService } from "../../services/socketService.js";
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

const STATEMENT = "駅前の店の前は、歩道が自転車でふさがっている。";
let auth: string;
let themeId: string;

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  vi.mocked(callLLM).mockReset();
  vi.mocked(callLLM).mockResolvedValue({
    additions: [{ type: "problem", statement: STATEMENT }],
  });
  const room = { emit: () => true, except: () => room };
  initSocketService({ to: () => room } as unknown as Server);
  auth = await loginAsFirstAdmin(app);
  themeId = await createTheme(app, auth);
});

const importRow = async (body: Record<string, unknown>) =>
  (await api(app))
    .post(`/api/themes/${themeId}/import/generic`)
    .set("Authorization", auth)
    .send(body);

it("種類に chat と書いた行は 400 で断り、行を残さないこと", async () => {
  const res = await importRow({
    sourceType: "chat",
    content: "店の前、自転車で歩けないんです",
  });

  expect(res.status).toBe(400);
  expect(res.body.message).toContain("reserved");
  expect(await ImportedItem.countDocuments()).toBe(0);
});

it.each([
  ["種類が配列", { sourceType: ["tweet"], content: "店の前が歩けない" }],
  [
    "本文がオブジェクト",
    { sourceType: "tweet", content: { text: "歩けない" } },
  ],
])("%sの行は 400 で断り、行を残さないこと", async (_label, body) => {
  const res = await importRow(body);

  expect(res.status).toBe(400);
  expect(await ImportedItem.countDocuments()).toBe(0);
});

it("ほかの種類の行は、今までどおり受け付けて、抽出まで進むこと（対照）", async () => {
  const res = await importRow({
    sourceType: "アンケート",
    content: "店の前、自転車で歩けないんです",
  });

  expect(res.status).toBe(201);
  await vi.waitFor(async () =>
    expect((await ImportedItem.findOne().orFail()).status).toBe("completed")
  );
  expect((await Problem.find()).map(({ statement }) => statement)).toEqual([
    STATEMENT,
  ]);
});
