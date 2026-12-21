import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveUploads } from "./serveUploads.js";

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const HTML = "<html><script>alert(1)</script></html>";

describe("serveUploads", () => {
  let dir;
  let server;
  let baseUrl;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "serve-uploads-"));
    await fs.mkdir(path.join(dir, "profile-images"));
    await fs.writeFile(path.join(dir, "profile-images", "a.png"), PNG);
    await fs.writeFile(path.join(dir, "profile-images", "b.jpeg"), PNG);
    // 修正前に保存された、拡張子がファイル名のままのもの
    await fs.writeFile(path.join(dir, "profile-images", "evil.html"), HTML);
    await fs.writeFile(path.join(dir, "profile-images", "evil.svg"), HTML);
    await fs.writeFile(path.join(dir, "profile-images", "noext"), HTML);

    const app = express();
    app.use("/uploads", serveUploads(dir));
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}/uploads`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  });

  const expectSafeHeaders = (res) => {
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
  };

  it("serves an image with safe headers", async () => {
    const res = await fetch(`${baseUrl}/profile-images/a.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expectSafeHeaders(res);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);
  });

  it("serves the .jpeg extension", async () => {
    const res = await fetch(`${baseUrl}/profile-images/b.jpeg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
  });

  it.each([
    "profile-images/evil.html",
    "profile-images/evil.svg",
    "profile-images/noext",
    "profile-images/",
    "profile-images",
  ])("refuses %s", async (file) => {
    const res = await fetch(`${baseUrl}/${file}`);
    expect(res.status).toBe(404);
    expectSafeHeaders(res);
    expect(await res.text()).toBe("");
  });

  it("returns 404 for a missing image", async () => {
    const res = await fetch(`${baseUrl}/profile-images/missing.png`);
    expect(res.status).toBe(404);
    expectSafeHeaders(res);
  });
});
