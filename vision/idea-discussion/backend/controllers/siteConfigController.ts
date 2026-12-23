/**
 * サイト設定コントローラー
 *
 * 目的: サイト全体の設定（タイトル・概要メッセージ・利用者画面のログイン必須）を取得・更新するAPIを提供する。
 * 注意: 設定が存在しない場合はデフォルト値で自動作成する。
 *       取得（GET）はログイン前の利用者画面が「ログインが必要か」を判定するため、認証なしで呼べる。
 */

import type { Request, Response } from "express";
import SiteConfig from "../models/SiteConfig.js";

export const getSiteConfig = async (req: Request, res: Response) => {
  try {
    let siteConfig = await SiteConfig.findOne();

    if (!siteConfig) {
      siteConfig = await SiteConfig.create({
        title: "XX党 みんなの政策フォーラム",
        aboutMessage:
          "# このサイトについて\n\nこちらは政策フォーラムのサイトです。",
      });
    }

    res.status(200).json(siteConfig);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Internal server error";
    res.status(500).json({ message });
  }
};

export const updateSiteConfig = async (req: Request, res: Response) => {
  try {
    const { title, aboutMessage, requireLogin } = req.body;

    // requireLogin は省略可能（省略時は今の設定を変えない）。指定する場合は真偽値に限る
    if (requireLogin !== undefined && typeof requireLogin !== "boolean") {
      return res.status(400).json({
        message: "requireLogin は true または false を指定してください",
      });
    }

    let siteConfig = await SiteConfig.findOne();

    if (siteConfig) {
      siteConfig.title = title;
      siteConfig.aboutMessage = aboutMessage;
      if (requireLogin !== undefined) {
        siteConfig.requireLogin = requireLogin;
      }
      await siteConfig.save();
    } else {
      siteConfig = await SiteConfig.create({
        title,
        aboutMessage,
        requireLogin,
      });
    }

    res.status(200).json(siteConfig);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Internal server error";
    res.status(500).json({ message });
  }
};
