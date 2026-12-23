/**
 * アップロードされたファイルの配信 テスト
 *
 * 目的: /uploads が画像の拡張子のファイルだけを配信し、ブラウザが中身を推測して HTML などとして
 *       扱わないよう、nosniff と CSP の sandbox を付けることを検証する。
 * 背景: 修正前に保存された .html などのファイルが残っていても、配信しないようにする
 *       （本家 GHSA-p8gm-fmm7-r62w）。
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveUploads } from "../middleware/serveUploads.js";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const HTML = "<html><script>alert('管理者のトークンを盗む')</script></html>";

describe("serveUploads", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "serve-uploads-"));
    await fs.mkdir(path.join(dir, "profile-images"));
    await fs.writeFile(path.join(dir, "profile-images", "a.png"), PNG);
    await fs.writeFile(path.join(dir, "profile-images", "b.jpeg"), PNG);
    // 修正前に保存された、元のファイル名の拡張子のままのファイル
    await fs.writeFile(path.join(dir, "profile-images", "evil.html"), HTML);
    await fs.writeFile(path.join(dir, "profile-images", "evil.svg"), HTML);
    await fs.writeFile(path.join(dir, "profile-images", "noext"), HTML);
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  const createApp = () => {
    const app = express();
    app.use("/uploads", serveUploads(dir));
    return app;
  };

  const expectSafeHeaders = (res: {
    headers: Record<string, string | undefined>;
  }) => {
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toContain("sandbox");
  };

  it("画像を、安全なヘッダーを付けて配信する", async () => {
    const res = await request(await listenOnLoopback(createApp()))
      .get("/uploads/profile-images/a.png")
      .buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expectSafeHeaders(res);
  });

  it("拡張子 .jpeg の画像も配信する", async () => {
    const res = await request(await listenOnLoopback(createApp())).get(
      "/uploads/profile-images/b.jpeg"
    );
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/jpeg");
  });

  it.each([
    "profile-images/evil.html",
    "profile-images/evil.svg",
    "profile-images/noext",
    "profile-images/",
    "profile-images",
  ])("%s は配信せず 404 を返す", async (file) => {
    const res = await request(await listenOnLoopback(createApp())).get(
      `/uploads/${file}`
    );
    expect(res.status).toBe(404);
    expectSafeHeaders(res);
    expect(res.text).toBe("");
  });

  it("存在しない画像は 404 を返す", async () => {
    const res = await request(await listenOnLoopback(createApp())).get(
      "/uploads/profile-images/missing.png"
    );
    expect(res.status).toBe(404);
    expectSafeHeaders(res);
  });
});
