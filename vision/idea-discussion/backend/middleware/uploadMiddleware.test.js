import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  INVALID_IMAGE_TYPE_MESSAGE,
  verifyImageFile,
} from "./uploadMiddleware.js";

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const createRes = () => {
  const res = {};
  res.status = vi.fn(() => res);
  res.json = vi.fn(() => res);
  return res;
};

const exists = (file) =>
  fs.access(file).then(
    () => true,
    () => false
  );

describe("verifyImageFile", () => {
  let dir;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "verify-image-file-"));
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("accepts a PNG and records the detected type", async () => {
    const file = path.join(dir, "profileImage-1");
    await fs.writeFile(file, PNG);
    const req = {
      file: { path: file, originalname: "x.html", mimetype: "text/html" },
    };
    const res = createRes();
    const next = vi.fn();

    await verifyImageFile(req, res, next);

    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
    expect(req.file.detectedType).toEqual({ ext: ".png", mime: "image/png" });
    expect(await exists(file)).toBe(true);
  });

  it("rejects HTML declared as a PNG and deletes the temp file", async () => {
    const file = path.join(dir, "profileImage-2");
    await fs.writeFile(file, "<html><script>alert(1)</script></html>");
    const req = {
      file: { path: file, originalname: "x.png", mimetype: "image/png" },
    };
    const res = createRes();
    const next = vi.fn();

    await verifyImageFile(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      error: INVALID_IMAGE_TYPE_MESSAGE,
    });
    expect(await exists(file)).toBe(false);
  });

  it("passes through when no file was uploaded", async () => {
    const res = createRes();
    const next = vi.fn();

    await verifyImageFile({}, res, next);

    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
  });
});
