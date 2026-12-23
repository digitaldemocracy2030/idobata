/**
 * 画像の形式の判定 テスト
 *
 * 目的: プロフィール画像の形式を、送り手が申告する Content-Type やファイル名ではなく、
 *       ファイルの先頭のバイト（マジックナンバー）で判定することを検証する。
 * 背景: 申告された形式だけで判定していたため、HTML を image/png と申告して上げると、
 *       API と同じオリジンから HTML として配信できた（stored XSS。本家 GHSA-p8gm-fmm7-r62w）。
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  detectImageFileType,
  detectImageType,
} from "../utils/imageFileType.js";

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const GIF87 = Buffer.from("GIF87a\x01\x00\x01\x00", "latin1");
const GIF89 = Buffer.from("GIF89a\x01\x00\x01\x00", "latin1");
const HTML = Buffer.from("<html><script>alert('参加者の画像')</script></html>");
const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
);

describe("detectImageType", () => {
  it.each([
    ["PNG", PNG, { ext: ".png", mime: "image/png" }],
    ["JPEG", JPEG, { ext: ".jpg", mime: "image/jpeg" }],
    ["GIF87a", GIF87, { ext: ".gif", mime: "image/gif" }],
    ["GIF89a", GIF89, { ext: ".gif", mime: "image/gif" }],
  ])("%s を判定できる", (_name, bytes, expected) => {
    expect(detectImageType(bytes)).toEqual(expected);
  });

  it.each([
    ["HTML", HTML],
    ["SVG", SVG],
    ["空のファイル", Buffer.alloc(0)],
    ["途中で切れた PNG", PNG.subarray(0, 4)],
    ["先頭以外に PNG の印があるもの", Buffer.concat([HTML, PNG])],
  ])("%s は画像として扱わない", (_name, bytes) => {
    expect(detectImageType(bytes)).toBeNull();
  });
});

describe("detectImageFileType", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "image-file-type-"));
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("ファイルの先頭のバイトから形式を判定する", async () => {
    const file = path.join(dir, "研修参加者の写真");
    await fs.writeFile(file, Buffer.concat([PNG, Buffer.alloc(1024)]));
    expect(await detectImageFileType(file)).toEqual({
      ext: ".png",
      mime: "image/png",
    });
  });

  it("ファイル名が画像らしくても、中身が HTML なら画像として扱わない", async () => {
    const file = path.join(dir, "画像に見える名前.png");
    await fs.writeFile(file, HTML);
    expect(await detectImageFileType(file)).toBeNull();
  });

  it("空のファイルは画像として扱わない", async () => {
    const file = path.join(dir, "空.gif");
    await fs.writeFile(file, "");
    expect(await detectImageFileType(file)).toBeNull();
  });
});
