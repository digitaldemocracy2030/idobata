/**
 * プロフィール画像のアップロード（POST /api/users/:userId/profile-image）テスト
 *
 * 目的: プロフィール画像の形式を、送り手が申告する Content-Type やファイル名ではなく中身で判定し、
 *       保存するファイルの拡張子も判定した形式から決めることを検証する。
 * 背景: 申告された形式だけで判定し、元のファイル名の拡張子のまま保存・配信していたため、
 *       HTML を image/png と申告して上げると、API と同じオリジンから HTML として配信できた
 *       （stored XSS。本家 GHSA-p8gm-fmm7-r62w）。
 * 前提: 実際の userRoutes・multer・ローカルストレージ・コントローラーを使う。
 *       DB（User モデル）だけをモックする。保存先はカレントディレクトリ基準のため、
 *       process.cwd() を一時ディレクトリに向け、本物の uploads を汚さないようにする。
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

/** DB に登録済みの参加者。アップロード後に profileImagePath が書き換わる */
const participant = vi.hoisted(() => ({
  userId: "研修参加者-山田",
  displayName: "営業部 山田",
  profileImagePath: null as string | null,
  save: async () => undefined,
}));

vi.mock("../models/User.js", () => ({
  default: {
    findOne: vi.fn(async () => participant),
  },
}));

const { default: User } = await import("../models/User.js");
const { default: userRoutes } = await import("../routes/userRoutes.js");

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const HTML = Buffer.from(
  "<html><script>alert('管理者のトークンを盗む')</script></html>"
);

describe("POST /api/users/:userId/profile-image", () => {
  let workDir: string;

  beforeAll(async () => {
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), "profile-image-"));
  });

  afterAll(async () => {
    await fs.rm(workDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    // 前のテストで保存した画像を消し、保存先を空にしてから始める
    await fs.rm(path.join(workDir, "uploads"), {
      recursive: true,
      force: true,
    });
    vi.spyOn(process, "cwd").mockReturnValue(workDir);
    participant.profileImagePath = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const createApp = () => {
    const app = express();
    app.use("/api/users", userRoutes);
    return app;
  };

  const uploadPath = `/api/users/${encodeURIComponent(participant.userId)}/profile-image`;

  /** 保存先（<cwd>/uploads/profile-images）にあるファイル名の一覧 */
  const savedFiles = async () =>
    fs
      .readdir(path.join(workDir, "uploads", "profile-images"))
      .catch(() => [] as string[]);

  it("HTML を image/png と申告して上げても、400 を返して保存しない", async () => {
    const res = await request(await listenOnLoopback(createApp()))
      .post(uploadPath)
      .attach("profileImage", HTML, {
        filename: "face.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(400);
    expect(participant.profileImagePath).toBeNull();
    expect(await savedFiles()).toEqual([]);
  });

  it("中身が PNG なら、申告やファイル名が HTML でも .png として保存する", async () => {
    const res = await request(await listenOnLoopback(createApp()))
      .post(uploadPath)
      .attach("profileImage", PNG, {
        filename: "face.html",
        contentType: "text/html",
      });

    expect(res.status).toBe(200);
    const files = await savedFiles();
    expect(files).toHaveLength(1);
    expect(path.extname(files[0])).toBe(".png");
    expect(participant.profileImagePath).toBe(
      path.join(workDir, "uploads", "profile-images", files[0])
    );
    expect(res.body.profileImageUrl).toMatch(/\.png$/);
  });

  it("DB を読めずに失敗したら、画像の一時ファイルを残さない", async () => {
    // multer の一時ファイルのパスは、消すときの引数で知る
    const rm = vi.spyOn(fs, "rm");
    vi.mocked(User.findOne).mockRejectedValueOnce(new Error("読めない"));

    const res = await request(await listenOnLoopback(createApp()))
      .post(uploadPath)
      .attach("profileImage", PNG, {
        filename: "face.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(500);
    expect(await savedFiles()).toEqual([]);
    expect(rm).toHaveBeenCalledTimes(1);
    // 応答を返した後に消すので、終わるのを待つ
    await rm.mock.results[0].value;
    await expect(fs.access(String(rm.mock.calls[0][0]))).rejects.toThrow();
  });

  it("5MB を超えるファイルは 400 を返す", async () => {
    const tooLarge = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await request(await listenOnLoopback(createApp()))
      .post(uploadPath)
      .attach("profileImage", tooLarge, {
        filename: "large.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(400);
    expect(await savedFiles()).toEqual([]);
  });
});
