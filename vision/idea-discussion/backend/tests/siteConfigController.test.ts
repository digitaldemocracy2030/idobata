/**
 * siteConfigController の更新処理のテスト
 *
 * 目的: サイト設定の更新（PUT /api/site-config）で、ポータルのログイン必須設定（requireLogin）を
 *       保存できること、不正な値を拒否することを検証する。
 * 前提: SiteConfig モデルはモックし、保存済みの設定を1件持つ状態を再現する。
 */
import express from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

/** 保存済みのサイト設定。save() で保存した内容を確かめるために使う */
const store = vi.hoisted(() => {
  const state = {
    saved: {
      title: "社内研修 意見交換の場",
      aboutMessage: "# このサイトについて",
      requireLogin: false,
    },
  };
  const findOne = async () => {
    const doc = {
      ...state.saved,
      save: async () => {
        state.saved = {
          title: doc.title,
          aboutMessage: doc.aboutMessage,
          requireLogin: doc.requireLogin,
        };
        return doc;
      },
      toJSON: () => ({ ...state.saved }),
    };
    return doc;
  };
  return { state, findOne };
});

vi.mock("../models/SiteConfig.js", () => ({
  default: { findOne: store.findOne, create: vi.fn() },
}));

import { updateSiteConfig } from "../controllers/siteConfigController.js";

// 認証・認可はルート側の責務のため、コントローラーだけをマウントする
const app = express();
app.put("/api/site-config", express.json(), updateSiteConfig);

describe("サイト設定の更新", () => {
  beforeEach(() => {
    store.state.saved = {
      title: "社内研修 意見交換の場",
      aboutMessage: "# このサイトについて",
      requireLogin: false,
    };
  });

  test("ポータルのログイン必須を ON にして保存できること", async () => {
    const response = await request(await listenOnLoopback(app))
      .put("/api/site-config")
      .send({
        title: "社内研修 意見交換の場",
        aboutMessage: "# このサイトについて",
        requireLogin: true,
      });

    expect(response.status).toBe(200);
    expect(store.state.saved.requireLogin).toBe(true);
  });

  test("requireLogin を送らなければ、ログイン必須の設定は変わらないこと", async () => {
    // 前提: すでにログイン必須が ON になっている
    store.state.saved.requireLogin = true;

    const response = await request(await listenOnLoopback(app))
      .put("/api/site-config")
      .send({
        title: "社内研修 意見交換の場（第2期）",
        aboutMessage: "# このサイトについて",
      });

    expect(response.status).toBe(200);
    expect(store.state.saved).toEqual({
      title: "社内研修 意見交換の場（第2期）",
      aboutMessage: "# このサイトについて",
      requireLogin: true,
    });
  });

  test("requireLogin が真偽値でなければ 400 を返し、保存しないこと", async () => {
    const response = await request(await listenOnLoopback(app))
      .put("/api/site-config")
      .send({
        title: "社内研修 意見交換の場",
        aboutMessage: "# このサイトについて",
        requireLogin: "はい",
      });

    expect(response.status).toBe(400);
    expect(store.state.saved.requireLogin).toBe(false);
  });
});
