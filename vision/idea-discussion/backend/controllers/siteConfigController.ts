/**
 * サイト設定コントローラー
 *
 * 目的: サイト全体の設定（タイトル・概要メッセージ・利用者画面のログイン必須・
 *       AI のプロンプトとモデルの公開）を取得・更新するAPIを提供する。
 * 注意: 設定が存在しない場合はデフォルト値で自動作成する。
 *       取得（GET）はログイン前の利用者画面が「ログインが必要か」を判定するため、認証なしで呼べる。
 */

import type { Request, Response } from "express";
import { getOrCreateSiteConfig } from "../services/siteConfigService.js";

export const getSiteConfig = async (req: Request, res: Response) => {
  try {
    const siteConfig = await getOrCreateSiteConfig();

    res.status(200).json(siteConfig);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Internal server error";
    res.status(500).json({ message });
  }
};

export const updateSiteConfig = async (req: Request, res: Response) => {
  try {
    const { title, aboutMessage, requireLogin, showTransparency } = req.body;

    // title は必須。無い・文字列でない場合は、保存の失敗（500）にせず、送った側の誤りとして断る
    if (typeof title !== "string" || title === "") {
      return res.status(400).json({ message: "title は必須です" });
    }

    // requireLogin は省略可能（省略時は今の設定を変えない）。指定する場合は真偽値に限る
    if (requireLogin !== undefined && typeof requireLogin !== "boolean") {
      return res.status(400).json({
        message: "requireLogin は true または false を指定してください",
      });
    }

    // showTransparency も同じく省略可能
    if (
      showTransparency !== undefined &&
      typeof showTransparency !== "boolean"
    ) {
      return res.status(400).json({
        message: "showTransparency は true または false を指定してください",
      });
    }

    const siteConfig = await getOrCreateSiteConfig();
    siteConfig.title = title;
    siteConfig.aboutMessage = aboutMessage;
    if (requireLogin !== undefined) {
      siteConfig.requireLogin = requireLogin;
    }
    if (showTransparency !== undefined) {
      siteConfig.showTransparency = showTransparency;
    }
    await siteConfig.save();

    res.status(200).json(siteConfig);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Internal server error";
    res.status(500).json({ message });
  }
};
