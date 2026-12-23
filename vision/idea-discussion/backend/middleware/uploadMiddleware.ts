/**
 * ファイルアップロードミドルウェア
 *
 * 目的: multer を使い、プロフィール画像のファイルを1つ受け取って一時ディレクトリに保存する。
 * 注意: 最大ファイルサイズは 5MB。一時保存先は uploads/temp ディレクトリ。
 *       ここではファイルの形式を判定しない。送り手が申告する Content-Type やファイル名は信用できないため、
 *       形式は受け取った後に中身で判定する（utils/imageFileType.ts、本家 GHSA-p8gm-fmm7-r62w）。
 *       一時ファイルの名前にも、送り手のファイル名の拡張子を付けない。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { RequestHandler } from "express";
import multer from "multer";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const tempDir = path.join(__dirname, "../uploads/temp");

/** 受け付ける最大ファイルサイズ（5MB） */
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

const HTTP_BAD_REQUEST = 400;

const FILE_TOO_LARGE_MESSAGE =
  "ファイルサイズが大きすぎます。5MB以下の画像を選んでください。";
const UPLOAD_FAILED_MESSAGE = "ファイルのアップロードに失敗しました。";

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdir(tempDir, { recursive: true }, (error) => cb(error, tempDir));
  },
  filename: (_req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `${file.fieldname}-${uniqueSuffix}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE_BYTES },
});

/**
 * ファイルを1つ受け取るミドルウェアを作る
 *
 * @param fieldName - フォームのフィールド名
 * @returns 受け取ったファイルを req.file に入れるミドルウェア。
 *          サイズ超過など multer が送り手の誤りとして返すエラーは 400 で返し、それ以外のエラーは次へ渡す
 */
export const uploadSingle = (fieldName: string): RequestHandler => {
  const handler = upload.single(fieldName);
  return (req, res, next) => {
    handler(req, res, (error?: unknown) => {
      if (error instanceof multer.MulterError) {
        const message =
          error.code === "LIMIT_FILE_SIZE"
            ? FILE_TOO_LARGE_MESSAGE
            : UPLOAD_FAILED_MESSAGE;
        res.status(HTTP_BAD_REQUEST).json({ error: message });
        return;
      }
      next(error);
    });
  };
};
