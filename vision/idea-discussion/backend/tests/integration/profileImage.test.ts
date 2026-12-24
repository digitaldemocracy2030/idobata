/**
 * プロフィール画像の保存から配信までの結合テスト
 *
 * 目的: アップロードの応答で返った URL から、保存した画像をそのまま取得できることを確かめる。
 * 背景: 保存先は作業ディレクトリ、配信元は app.ts の場所を基準にしていた。本番は build/app.js を動かすので
 *       2 つがずれ、保存は成功するのに画像が 404 になっていた。
 * 前提: 作業ディレクトリ（process.cwd()）を一時ディレクトリに向け、app.ts の場所と違う状態にする。
 *       本番と同じずれを作り、保存した画像を本物の uploads に残さないため。
 * 注意: multer の一時保存先（uploads/temp）はコードの場所が基準なので、差し替わらない。
 *       一時ファイルは、保存先へ写した後に消える。
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import { api, setTestEnv } from "./helpers.js";

/** PNG と判定される最小のバイト列（シグネチャと IHDR の長さ） */
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe("プロフィール画像の保存と配信", () => {
  let app: Express;
  let workDir: string;

  beforeAll(async () => {
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), "profile-image-app-"));
    vi.spyOn(process, "cwd").mockReturnValue(workDir);
    setTestEnv();
    await connectTestDb();
    ({ default: app } = await import("../../app.js"));
  }, DB_STARTUP_TIMEOUT_MS);

  afterAll(async () => {
    vi.restoreAllMocks();
    await disconnectTestDb();
    await fs.rm(workDir, { recursive: true, force: true });
  });

  it("アップロードの応答の URL から、保存した画像を取得できる", async () => {
    const uploaded = await (await api(app))
      .post("/api/users/11111111-2222-4333-8444-555555555555/profile-image")
      .attach("profileImage", PNG, {
        filename: "face.png",
        contentType: "image/png",
      });
    expect(uploaded.status).toBe(200);

    // API_BASE_URL の値に左右されないよう、URL のパスだけを使う
    const { pathname } = new URL(
      uploaded.body.profileImageUrl,
      "http://localhost"
    );
    const image = await (await api(app)).get(pathname);

    expect(image.status).toBe(200);
    expect(image.headers["content-type"]).toBe("image/png");
    expect(image.body).toEqual(PNG);
  });
});
