/**
 * ユーザーコントローラー
 *
 * 目的: ユーザー情報取得・表示名更新・プロフィール画像アップロードAPIを提供する。
 * 注意: DB を読めない・保存できないときは、成功を返さず 503 を返す。
 */

import fs from "node:fs/promises";
import path from "node:path";
import type { Request, Response } from "express";
import User from "../models/User.js";
import { createStorageService } from "../services/storage/storageServiceFactory.js";
import type { MulterFile } from "../services/storage/storageServiceInterface.js";
import { generateRandomDisplayName } from "../utils/displayNameGenerator.js";
import { detectImageFileType } from "../utils/imageFileType.js";
import { getUploadsDir } from "../utils/uploadsDir.js";

/** JPEG・PNG・GIF 以外のファイルが上げられたときに返す文言 */
const INVALID_IMAGE_TYPE_MESSAGE =
  "許可されていないファイル形式です。JPG、PNG、GIF画像のみ対応しています。";

const fallbackPort = process.env.PORT || "3000";
const storageService = createStorageService("local", {
  baseUrl: process.env.API_BASE_URL || `http://localhost:${fallbackPort}`,
});

/** MongoDB の一意制約違反のエラーコード */
const MONGO_DUPLICATE_KEY_ERROR_CODE = 11000;

/** 表示名の上限の文字数。利用者画面（pages/MyPage.tsx）の MAX_DISPLAY_NAME_LENGTH と同じにする */
const MAX_DISPLAY_NAME_LENGTH = 50;

/**
 * ユーザーを DB から取得する。存在しない場合はデフォルト表示名で新規作成する。
 *
 * @throws DB を読めない・新しいユーザーを保存できない場合
 */
export const getUser = async (userId: string) => {
  const user = await User.findOne({ userId });
  if (user) return user;

  try {
    return await User.create({
      userId,
      displayName: generateRandomDisplayName(),
      profileImagePath: null,
    });
  } catch (error) {
    // 同じ userId の最初の要求が重なると、後から保存した方が一意制約に違反する。先に保存された方を返す
    if ((error as { code?: number }).code === MONGO_DUPLICATE_KEY_ERROR_CODE) {
      return await User.findOne({ userId }).orFail();
    }
    throw error;
  }
};

/**
 * userId によるユーザー情報取得
 */
export const getUserInfo = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const user = await getUser(userId);

    return res.status(200).json({
      displayName: user.displayName,
      profileImagePath: user.profileImagePath
        ? storageService.getFileUrl(user.profileImagePath)
        : null,
    });
  } catch (error) {
    console.error("Error getting user info:", error);
    return res.status(503).json({
      error: "Failed to get user information",
    });
  }
};

/**
 * ユーザー表示名の更新
 */
export const updateUserDisplayName = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const { displayName } = req.body;

    // 表示名は、空でない文字列で受け取る。配列やオブジェクトは保存できない
    if (typeof displayName !== "string" || !displayName.trim()) {
      return res.status(400).json({
        error: "Display name is required",
      });
    }

    if (displayName.length > MAX_DISPLAY_NAME_LENGTH) {
      return res.status(400).json({
        error: `Display name must be at most ${MAX_DISPLAY_NAME_LENGTH} characters`,
      });
    }

    const user = await getUser(userId);
    user.displayName = displayName;
    await user.save();

    return res.status(200).json({
      success: true,
      message: "Display name updated successfully",
    });
  } catch (error) {
    console.error("Error updating display name:", error);
    return res.status(503).json({
      error: "Failed to update display name",
    });
  }
};

/**
 * プロフィール画像のアップロード
 *
 * 注意: 画像の形式は、送り手が申告する Content-Type やファイル名ではなく、ファイルの先頭のバイトで判定する。
 *       JPEG・PNG・GIF 以外は 400 を返す。保存するファイルの拡張子も、判定した形式から決める
 *       （HTML を画像と申告して上げ、同じオリジンから配信させる stored XSS を防ぐため。本家 GHSA-p8gm-fmm7-r62w）。
 *       multer がディスクに置いた一時ファイルは、途中で失敗しても残さない。
 */
export const uploadProfileImage = async (req: Request, res: Response) => {
  const { file } = req as Request & { file?: MulterFile };
  try {
    const { userId } = req.params;

    if (!file) {
      return res.status(400).json({
        error: "No file uploaded",
      });
    }

    const imageType = await detectImageFileType(file.path);
    if (!imageType) {
      return res.status(400).json({
        error: INVALID_IMAGE_TYPE_MESSAGE,
      });
    }

    const user = await getUser(userId);

    if (user.profileImagePath) {
      await storageService.deleteFile(user.profileImagePath);
    }

    const uploadDir = path.join(getUploadsDir(), "profile-images");
    const filePath = await storageService.saveFile(
      file,
      uploadDir,
      imageType.ext
    );

    user.profileImagePath = filePath;
    await user.save();

    return res.status(200).json({
      success: true,
      message: "Profile image uploaded successfully",
      profileImageUrl: storageService.getFileUrl(filePath),
    });
  } catch (error) {
    console.error("Error uploading profile image:", error);
    return res.status(500).json({
      error: "Failed to upload profile image",
    });
  } finally {
    // 保存できたときは、保存先へ写した後に消えている（force なので、無くてもエラーにならない）
    if (file) {
      await fs.rm(file.path, { force: true }).catch((error) => {
        console.error("Error deleting temporary upload:", error);
      });
    }
  }
};
