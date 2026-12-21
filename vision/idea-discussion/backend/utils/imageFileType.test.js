import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detectImageFileType, detectImageType } from "./imageFileType.js";

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const GIF87 = Buffer.from("GIF87a\x01\x00\x01\x00", "latin1");
const GIF89 = Buffer.from("GIF89a\x01\x00\x01\x00", "latin1");
const HTML = Buffer.from("<html><script>alert(1)</script></html>");
const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
);

describe("detectImageType", () => {
  it.each([
    ["PNG", PNG, { ext: ".png", mime: "image/png" }],
    ["JPEG", JPEG, { ext: ".jpg", mime: "image/jpeg" }],
    ["GIF87a", GIF87, { ext: ".gif", mime: "image/gif" }],
    ["GIF89a", GIF89, { ext: ".gif", mime: "image/gif" }],
  ])("detects %s", (_name, bytes, expected) => {
    expect(detectImageType(bytes)).toEqual(expected);
  });

  it.each([
    ["HTML", HTML],
    ["SVG", SVG],
    ["empty", Buffer.alloc(0)],
    ["truncated PNG", PNG.subarray(0, 4)],
    ["PNG signature not at the start", Buffer.concat([HTML, PNG])],
  ])("rejects %s", (_name, bytes) => {
    expect(detectImageType(bytes)).toBeNull();
  });

  it("rejects missing input", () => {
    expect(detectImageType(undefined)).toBeNull();
  });
});

describe("detectImageFileType", () => {
  let dir;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "image-file-type-"));
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("reads the leading bytes of a file", async () => {
    const file = path.join(dir, "photo");
    await fs.writeFile(file, Buffer.concat([PNG, Buffer.alloc(1024)]));
    expect(await detectImageFileType(file)).toEqual({
      ext: ".png",
      mime: "image/png",
    });
  });

  it("ignores the file name", async () => {
    const file = path.join(dir, "looks-like-an-image.png");
    await fs.writeFile(file, HTML);
    expect(await detectImageFileType(file)).toBeNull();
  });

  it("handles an empty file", async () => {
    const file = path.join(dir, "empty.gif");
    await fs.writeFile(file, "");
    expect(await detectImageFileType(file)).toBeNull();
  });
});
