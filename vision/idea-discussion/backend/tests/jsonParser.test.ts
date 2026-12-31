/**
 * 本文の JSON を読むミドルウェアが、MongoDB の演算子を含む本文を断ること のテスト
 *
 * 目的: 入れ子のどこに演算子があっても 400 になり、ふつうの本文と大きさの上限は今までどおり働くことを確かめる。
 *       あわせて、routes/ がチェックの無い express.json() を直接使っていないことを確かめる。
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { createJsonParser, hasOperatorKey } from "../middleware/jsonParser.js";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

const createApp = () => {
  const app = express();
  app.post(
    "/echo",
    createJsonParser({ limit: "1kb" }),
    (req: Request, res: Response) => {
      res.json({ received: req.body });
    }
  );
  app.use(
    (
      err: Error & { status?: number },
      _req: Request,
      res: Response,
      _next: NextFunction
    ) => {
      res.status(err.status ?? 500).json({ error: err.message });
    }
  );
  return app;
};

const post = async (body: string) =>
  (await request(await listenOnLoopback(createApp())))
    .post("/echo")
    .set("Content-Type", "application/json")
    .send(body);

describe("hasOperatorKey", () => {
  it.each([
    [{ userId: { $ne: null } }, true],
    [{ a: [{ b: { $gt: "" } }] }, true],
    [{ $where: "1" }, true],
    [{ userId: "abc", message: "price is $5" }, false],
    [{ list: ["$x"] }, false],
    [null, false],
    [undefined, false],
  ])("%j → %s", (value, expected) => {
    expect(hasOperatorKey(value)).toBe(expected);
  });

  it("とても深い入れ子の奥の演算子も見つけること", () => {
    let value: unknown = { $ne: null };
    for (let i = 0; i < 50_000; i++) value = [value];

    expect(hasOperatorKey(value)).toBe(true);
  });
});

describe("createJsonParser", () => {
  it("演算子を含む本文は 400 で断り、本体の処理に渡さないこと", async () => {
    const res = await post('{"userId":{"$ne":null}}');

    expect(res.status).toBe(400);
    expect(res.body.received).toBeUndefined();
  });

  it("ふつうの本文は、そのまま渡すこと（対照）", async () => {
    const res = await post('{"message":"ベンチは $5 くらい"}');

    expect(res.status).toBe(200);
    expect(res.body.received).toEqual({ message: "ベンチは $5 くらい" });
  });

  it("上限を超える本文は 413 のままであること", async () => {
    const res = await post(JSON.stringify({ message: "あ".repeat(1000) }));

    expect(res.status).toBe(413);
  });

  it("本文があるのに JSON として読まれなかった要求の req.body には、触らないこと", async () => {
    const res = await (await request(await listenOnLoopback(createApp())))
      .post("/echo")
      .set("Content-Type", "text/plain")
      .send('{"message":"ベンチ"}');

    expect(res.status).toBe(200);
    expect(res.body.received).toBeUndefined();
  });

  it("本文の無い要求の req.body は、空のオブジェクトにそろえること", async () => {
    const res = await (await request(await listenOnLoopback(createApp()))).post(
      "/echo"
    );

    expect(res.status).toBe(200);
    expect(res.body.received).toEqual({});
  });
});

describe("routes/", () => {
  it("express.json() を直接使わず、createJsonParser を使うこと", () => {
    const dir = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "../routes"
    );
    const files = readdirSync(dir).filter((name) => name.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(10);

    const direct = files.filter((name) =>
      readFileSync(path.join(dir, name), "utf8").includes("express.json(")
    );
    expect(direct).toEqual([]);
  });
});
