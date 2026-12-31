/**
 * 本文の JSON を読み、MongoDB の演算子を含むものを 400 で断るミドルウェア
 *
 * 目的: { "userId": { "$ne": null } } のような本文で、DB の照合をすり抜けられないようにする
 *       （v1.0 の rejectMongoOperators と同じ役割。本家 PR #529）。
 * 注意: 本文は app.ts ではなくルートごとに読むので、app.ts にチェックを置いても本文には効かない。
 *       ルートでは express.json() を直接使わず、必ずこの createJsonParser を使う
 *       （tests/jsonParser.test.ts が routes/ を確かめる）。
 *       クエリは Express 5 の既定の読み方では入れ子にならないので、ここでは見ない。
 *       Express 5 は、本文が無い要求の req.body を undefined のままにする。
 *       コントローラーは `const { userId } = req.body` の形で読むので、そのままだと 500 になる。
 *       本文が無い要求では、ここで空のオブジェクトにそろえ、コントローラーの「必須の値が無い」の
 *       確かめ（400）に届かせる。本文があるのに JSON として読まれなかった要求（Content-Type が
 *       JSON でない。multipart を含む）の req.body には触らない。
 */
import express from "express";
import type { NextFunction, Request, Response } from "express";

/**
 * "$" で始まるキーが、入れ子のどこかにあるか。値の中の "$"（「$5」など）は対象にしない。
 * 深い入れ子でスタックがあふれないよう、再帰を使わない。
 */
export const hasOperatorKey = (value: unknown): boolean => {
  const rest: unknown[] = [value];
  while (rest.length > 0) {
    const current = rest.pop();
    if (current === null || typeof current !== "object") continue;
    for (const [key, child] of Object.entries(current)) {
      if (key.startsWith("$")) return true;
      rest.push(child);
    }
  }
  return false;
};

/** 要求に本文があるか（長さが 0 より大きいか、長さを前もって示さない送り方） */
const hasBody = (req: Request): boolean =>
  req.headers["transfer-encoding"] !== undefined ||
  Number(req.headers["content-length"] ?? 0) > 0;

/**
 * express.json() と同じ options で、演算子のチェックが付いたパーサーを作る。
 * 返す関数の名前（jsonParser）は、tests/routeAuth.test.ts が「本文を読むだけの処理」を見分けるのに使う。
 */
export const createJsonParser = (
  options?: Parameters<typeof express.json>[0]
) => {
  const parse = express.json(options);
  return function jsonParser(req: Request, res: Response, next: NextFunction) {
    parse(req, res, (error?: unknown) => {
      if (error) {
        next(error);
        return;
      }
      if (hasOperatorKey(req.body)) {
        res.status(400).json({ error: "Invalid request." });
        return;
      }
      if (req.body === undefined && !hasBody(req)) {
        req.body = {};
      }
      next();
    });
  };
};
