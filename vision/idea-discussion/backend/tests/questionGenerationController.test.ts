/**
 * 重要論点の生成 API（作り直し）のテスト（issue #293）
 *
 * 目的: 管理画面の生成ボタンから呼ばれる API が、作り直しの結果を HTTP の応答に変えることを検証する。
 *       - 作り直したら、保存した論点の数と、置き換えた古い下書きの数を返す
 *       - 同じテーマの生成が進行中なら 409、テーマが無ければ 404 を返す
 *       - 管理者が対処できる理由で失敗したら（QuestionGenerationError）、422 とその理由を返す（issue #296）
 *       - それ以外の理由で生成に失敗したら 500 を返し、失敗の理由を伝える
 * 対象: POST /api/themes/:themeId/generate-questions（triggerQuestionGenerationByTheme）
 * 前提: 作り直しのサービスはモックする。認可はルーター側で行うため、ここではハンドラーだけをマウントする。
 */
import express from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

vi.mock("../services/questionSetService.js", () => ({
  regenerateQuestions: vi.fn(),
}));

import { triggerQuestionGenerationByTheme } from "../controllers/adminController.js";
import { QuestionGenerationError } from "../services/questionGenerationErrors.js";
import { regenerateQuestions } from "../services/questionSetService.js";

const THEME_ID = "650000000000000000000001";

const app = express();
app.post(
  "/api/themes/:themeId/generate-questions",
  triggerQuestionGenerationByTheme
);

/** 生成 API を呼ぶ */
const postGenerate = async (themeId: string) =>
  request(await listenOnLoopback(app)).post(
    `/api/themes/${themeId}/generate-questions`
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/themes/:themeId/generate-questions", () => {
  test("作り直したら、保存した論点の数と置き換えた古い下書きの数を返す", async () => {
    vi.mocked(regenerateQuestions).mockResolvedValueOnce({
      kind: "done",
      savedCount: 6,
      replacedDraftCount: 4,
    });

    const response = await postGenerate(THEME_ID);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      savedCount: 6,
      replacedDraftCount: 4,
    });
    expect(regenerateQuestions).toHaveBeenCalledWith(THEME_ID);
  });

  test("同じテーマの生成が進行中なら 409 を返す", async () => {
    vi.mocked(regenerateQuestions).mockResolvedValueOnce({
      kind: "inProgress",
    });

    const response = await postGenerate(THEME_ID);

    expect(response.status).toBe(409);
  });

  test("テーマが無ければ 404 を返す", async () => {
    vi.mocked(regenerateQuestions).mockResolvedValueOnce({
      kind: "themeNotFound",
    });

    const response = await postGenerate(THEME_ID);

    expect(response.status).toBe(404);
  });

  test("生成に失敗したら 500 を返し、失敗の理由を伝える", async () => {
    vi.mocked(regenerateQuestions).mockRejectedValueOnce(
      new Error("課題がまだ無いため、重要論点を作れません")
    );

    const response = await postGenerate(THEME_ID);

    expect(response.status).toBe(500);
    expect(response.body.error).toBe(
      "課題がまだ無いため、重要論点を作れません"
    );
  });

  test("管理者が対処できる理由で生成に失敗したら、422 と、その理由を画面に出せる形で返す", async () => {
    // 前提: 課題が少なく、クラスタリングの方式で論点を作れない
    vi.mocked(regenerateQuestions).mockRejectedValueOnce(
      new QuestionGenerationError(
        "課題が4件未満のため、クラスタに分けられません（3件）"
      )
    );

    const response = await postGenerate(THEME_ID);

    expect(response.status).toBe(422);
    expect(response.body.message).toBe(
      "課題が4件未満のため、クラスタに分けられません（3件）"
    );
  });

  test("テーマ ID の形式が不正なら、作り直さずに 400 を返す", async () => {
    const response = await postGenerate("not-an-object-id");

    expect(response.status).toBe(400);
    expect(regenerateQuestions).not.toHaveBeenCalled();
  });
});
