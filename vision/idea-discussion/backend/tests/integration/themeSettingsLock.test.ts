/**
 * テーマの設定の保存と、公開後の AI の設定のロックの結合テスト
 *
 * 目的: 準備中（draft）のテーマでは、管理画面から送った AI のモデルとプロンプトが保存されることと、
 *       公開した後は、同じ操作で変わらないことを、本物の MongoDB に保存された値で確かめる。
 */
import type { Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import Theme from "../../models/Theme.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  api,
  clearDb,
  createTheme,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(clearDb);

const BEFORE = { model: "openai/gpt-5.4-mini", prompt: "変更前の指示" };
const AFTER = { model: "google/gemini-3.1-flash-lite", prompt: "変更後の指示" };

/** 保存されているチャットの設定と、v1.0 から残る customPrompt を読む */
const readSaved = async (themeId: string) => {
  const theme = await Theme.findById(themeId).orFail();
  const chat = theme.pipelineConfig?.get("chat");
  return {
    title: theme.title,
    chat: { model: chat?.model, prompt: chat?.prompt },
    customPrompt: theme.customPrompt,
  };
};

describe("テーマの説明とタグ", () => {
  it("送った項目だけが変わり、送らなかった項目は残る", async () => {
    const auth = await loginAsFirstAdmin(app);
    const themeId = await createTheme(app, auth, {
      description: "元の説明",
      tags: ["元のタグ"],
    });
    const update = async (body: object) => {
      await (await api(app))
        .put(`/api/themes/${themeId}`)
        .set("Authorization", auth)
        .send(body)
        .expect(200);
      const { description, tags, status } =
        await Theme.findById(themeId).orFail();
      return { description, tags: [...tags], status };
    };

    expect(await update({ title: "新しい題名" })).toEqual({
      description: "元の説明",
      tags: ["元のタグ"],
      status: "active",
    });
    expect(await update({ description: "", tags: ["新しいタグ"] })).toEqual({
      description: "",
      tags: ["新しいタグ"],
      status: "active",
    });
  });
});

describe("テーマの AI の設定", () => {
  it("準備中のテーマでは、送ったモデルとプロンプトが保存される", async () => {
    const auth = await loginAsFirstAdmin(app);
    const themeId = await createTheme(app, auth, {
      status: "draft",
      pipelineConfig: { chat: BEFORE },
      customPrompt: "変更前の指示",
    });

    await (await api(app))
      .put(`/api/themes/${themeId}`)
      .set("Authorization", auth)
      .send({ pipelineConfig: { chat: AFTER }, customPrompt: "変更後の指示" })
      .expect(200);

    expect(await readSaved(themeId)).toMatchObject({
      chat: AFTER,
      customPrompt: "変更後の指示",
    });
  });

  it("準備中のテーマで題名だけを送っても、モデルとプロンプトは消えない", async () => {
    const auth = await loginAsFirstAdmin(app);
    const themeId = await createTheme(app, auth, {
      status: "draft",
      pipelineConfig: { chat: BEFORE },
      customPrompt: "変更前の指示",
    });

    await (await api(app))
      .put(`/api/themes/${themeId}`)
      .set("Authorization", auth)
      .send({ title: "新しい題名" })
      .expect(200);

    expect(await readSaved(themeId)).toEqual({
      title: "新しい題名",
      chat: BEFORE,
      customPrompt: "変更前の指示",
    });
  });

  it.each(["active", "closed", "archived"])(
    "%s のテーマでは、題名は変わり、モデルとプロンプトは変わらない",
    async (status) => {
      const auth = await loginAsFirstAdmin(app);
      const themeId = await createTheme(app, auth, {
        status,
        pipelineConfig: { chat: BEFORE },
        customPrompt: "変更前の指示",
      });

      await (await api(app))
        .put(`/api/themes/${themeId}`)
        .set("Authorization", auth)
        .send({
          title: "新しい題名",
          pipelineConfig: { chat: AFTER },
          customPrompt: "変更後の指示",
        })
        .expect(200);

      expect(await readSaved(themeId)).toEqual({
        title: "新しい題名",
        chat: BEFORE,
        customPrompt: "変更前の指示",
      });
    }
  );
});
