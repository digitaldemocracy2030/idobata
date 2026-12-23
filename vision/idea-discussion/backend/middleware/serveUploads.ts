/**
 * アップロードされた画像の配信ミドルウェア
 *
 * 目的: /uploads 配下のファイルのうち、画像の拡張子のものだけを配信する。
 * 注意: すべての応答に X-Content-Type-Options: nosniff と CSP の sandbox を付け、
 *       ブラウザが中身を推測して HTML などとして扱わないようにする。
 *       修正前に元のファイル名の拡張子のまま保存された .html などが残っていても配信しない
 *       （本家 GHSA-p8gm-fmm7-r62w）。
 */
import path from "node:path";
import express, { type RequestHandler } from "express";

/** 配信してよい拡張子。保存するときに、中身から判定した形式の拡張子だけを付けている */
const ALLOWED_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".gif"]);

/** 配信するファイルに付ける CSP。スクリプトなどを一切読み込ませず、sandbox で隔離する */
const UPLOADS_CONTENT_SECURITY_POLICY = "default-src 'none'; sandbox";

const HTTP_NOT_FOUND = 404;

/**
 * アップロードされた画像を配信するミドルウェアを作る
 *
 * @param rootDir - 配信するディレクトリ
 * @returns 画像の拡張子のファイルだけを返し、それ以外・存在しないファイルには空の 404 を返すミドルウェア
 */
export const serveUploads = (rootDir: string): RequestHandler => {
  const serveStatic = express.static(rootDir, {
    dotfiles: "ignore",
    index: false,
    redirect: false,
  });

  return (req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", UPLOADS_CONTENT_SECURITY_POLICY);

    if (!ALLOWED_EXTENSIONS.has(path.extname(req.path).toLowerCase())) {
      res.status(HTTP_NOT_FOUND).end();
      return;
    }

    // express.static が見つけられなかったときは、後ろのルートへ回さず 404 で終える
    serveStatic(req, res, (error?: unknown) => {
      if (error) {
        next(error);
        return;
      }
      res.status(HTTP_NOT_FOUND).end();
    });
  };
};
