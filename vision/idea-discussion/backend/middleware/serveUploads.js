import path from "node:path";
import express from "express";

// /uploads で配信してよい拡張子。保存するときに中身から判定した形式の拡張子だけを付けている。
const ALLOWED_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".gif"]);

/**
 * アップロードされた画像を配信する middleware。
 * 画像の拡張子のファイルだけを返し、ブラウザが中身を推測して HTML などとして
 * 扱わないように nosniff と CSP の sandbox を付ける。
 * @param {string} rootDir - 配信するディレクトリ
 */
export const serveUploads = (rootDir) => {
  const serveStatic = express.static(rootDir, {
    dotfiles: "ignore",
    index: false,
    redirect: false,
  });

  return (req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");

    if (!ALLOWED_EXTENSIONS.has(path.extname(req.path).toLowerCase())) {
      return res.status(404).end();
    }

    serveStatic(req, res, () => {
      res.status(404).end();
    });
  };
};
