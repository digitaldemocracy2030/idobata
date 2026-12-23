/**
 * 参考資料のアップロード（issue #200）
 *
 * 目的: テーマの参考資料ファイルを1件だけ受け取り、メモリ上に保持する（原本はディスクにも DB にも保存しない）。
 * 仕様: - フィールド名は file。サイズの上限は MAX_THEME_DOCUMENT_FILE_SIZE
 *       - 日本語のファイル名が化けないよう、ファイル名を UTF-8 として読む（multer の既定は latin1）
 *       - multer のエラーは、ここで 413（サイズ超過）/ 400（その他）に変換する。
 *         server.ts のグローバルエラーハンドラに渡すと 500 になってしまうため
 * 注意: 形式（拡張子）の判定はテキスト抽出（themeDocumentTextExtractor）で行う。
 *       判定を一か所にまとめ、理由の種類（UNSUPPORTED_TYPE）を利用者に返すため。
 */
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { MAX_THEME_DOCUMENT_FILE_SIZE } from "../constants/themeDocuments.js";

const themeDocumentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_THEME_DOCUMENT_FILE_SIZE, files: 1 },
  defParamCharset: "utf8",
});

const MAX_FILE_SIZE_MB = MAX_THEME_DOCUMENT_FILE_SIZE / (1024 * 1024);

/**
 * 参考資料ファイル（フィールド名 file）を受け取るミドルウェア
 *
 * 受け取ったファイルは req.file（buffer を持つ）に入る。テキストのフィールド（reason）は req.body に入る。
 */
export const uploadThemeDocumentFile = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  themeDocumentUpload.single("file")(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          message: `ファイルが大きすぎます。${MAX_FILE_SIZE_MB}MB 以下のファイルを添付してください。`,
        });
        return;
      }
      res.status(400).json({
        message: "ファイルを受け取れませんでした。1件ずつ添付してください。",
      });
      return;
    }
    next(error);
  });
};
