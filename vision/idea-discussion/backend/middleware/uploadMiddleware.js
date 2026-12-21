import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import multer from "multer";
import { detectImageFileType } from "../utils/imageFileType.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const tempDir = path.join(__dirname, "../uploads/temp");

export const INVALID_IMAGE_TYPE_MESSAGE =
  "許可されていないファイル形式です。JPG、PNG、GIF画像のみ対応しています。";
const FILE_TOO_LARGE_MESSAGE =
  "ファイルサイズが大きすぎます。5MB以下の画像を選んでください。";
const UPLOAD_FAILED_MESSAGE = "ファイルのアップロードに失敗しました。";

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdir(tempDir, { recursive: true }, (err) => cb(err, tempDir));
  },
  filename: (req, file, cb) => {
    // クライアントが送ったファイル名の拡張子は使わない。
    // 保存するときに、中身から判定した形式の拡張子を付ける。
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `${file.fieldname}-${uniqueSuffix}`);
  },
});

const limits = {
  fileSize: 5 * 1024 * 1024,
};

const upload = multer({
  storage: storage,
  limits: limits,
});

/**
 * 1 つのファイルを受け取る middleware。multer のエラーは 400 で返す
 * @param {string} fieldName - フォームのフィールド名
 */
export const uploadSingle = (fieldName) => {
  const handler = upload.single(fieldName);
  return (req, res, next) => {
    handler(req, res, (err) => {
      if (err instanceof multer.MulterError) {
        const message =
          err.code === "LIMIT_FILE_SIZE"
            ? FILE_TOO_LARGE_MESSAGE
            : UPLOAD_FAILED_MESSAGE;
        return res.status(400).json({ error: message });
      }
      next(err);
    });
  };
};

/**
 * 受け取ったファイルの先頭のバイトから画像の形式を判定する middleware。
 * JPG・PNG・GIF 以外は一時ファイルを消して 400 を返す。
 * 判定した形式は req.file.detectedType に入れる。
 */
export const verifyImageFile = async (req, res, next) => {
  if (!req.file) return next();

  try {
    const detectedType = await detectImageFileType(req.file.path);
    if (!detectedType) {
      await fs.promises.rm(req.file.path, { force: true });
      return res.status(400).json({ error: INVALID_IMAGE_TYPE_MESSAGE });
    }
    req.file.detectedType = detectedType;
    return next();
  } catch (error) {
    await fs.promises.rm(req.file.path, { force: true }).catch(() => {});
    return next(error);
  }
};
