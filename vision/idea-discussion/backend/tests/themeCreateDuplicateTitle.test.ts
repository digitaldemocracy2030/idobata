/**
 * テーマ作成 API の、タイトルの重複のテスト
 *
 * 目的: テーマのタイトルは一意である（models/Theme.ts の title の unique）。
 *       管理画面の「新規テーマ作成」では管理者がタイトルを入力して作るため、
 *       既にあるタイトルを入力したときは 409 と、管理者が読める理由を返すことを検証する。
 *       一意制約以外の保存の失敗は、従来どおり 500 を返すことも確かめる。
 * 前提: Theme モデルをモックし、save が MongoDB の一意制約違反（code 11000）で失敗する状況を作る。
 */
import type { Request, Response } from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";

/** save が投げるエラー。テストごとに差し替える（null なら保存に成功する） */
const saveFailure = vi.hoisted(() => ({ error: null as unknown }));

// createTheme は `new Theme(...).save()` を呼ぶため、コンストラクタとして呼べる class でモックする
vi.mock("../models/Theme.js", () => ({
  default: vi.fn(
    class {
      data: Record<string, unknown>;
      constructor(data: Record<string, unknown>) {
        this.data = data;
      }
      save = vi.fn(async () => {
        if (saveFailure.error !== null) {
          throw saveFailure.error;
        }
        return this.data;
      });
    }
  ),
}));

import { createTheme } from "../controllers/themeController.js";

/** リクエスト・レスポンスのモックを生成する */
const createReqRes = (body: unknown) => {
  const req = { params: {}, body };
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return { req, res };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  saveFailure.error = null;
});

describe("createTheme - タイトルの重複", () => {
  test("同じタイトルのテーマがなければ、201 で作ったテーマを返す", async () => {
    const { req, res } = createReqRes({ title: "在宅勤務の制度の見直し" });

    await createTheme(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(201);
  });

  test("同じタイトルのテーマがあれば、409 と、タイトルを変えるよう求める理由を返す", async () => {
    // 前提: 「在宅勤務の制度の見直し」は既にあり、保存が一意制約違反で失敗する
    saveFailure.error = Object.assign(new Error("E11000 duplicate key"), {
      code: 11000,
    });
    const { req, res } = createReqRes({ title: "在宅勤務の制度の見直し" });

    await createTheme(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      message:
        "同じタイトルのテーマがあります。別のタイトルを入力してください。",
    });
  });

  test("一意制約以外の理由で保存に失敗したときは、500 を返す", async () => {
    saveFailure.error = new Error("接続が切れました");
    const { req, res } = createReqRes({ title: "在宅勤務の制度の見直し" });

    await createTheme(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe("createTheme - 埋め込みモデル（issue #291）", () => {
  test("送られた埋め込みモデルをテーマに保存すること", async () => {
    const { req, res } = createReqRes({
      title: "まちの暮らしを考える",
      embeddingModel: "openai/text-embedding-3-large",
    });

    await createTheme(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(201);
    // 保存したテーマ（モックの save は受け取った値をそのまま返す）
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        embeddingModel: "openai/text-embedding-3-large",
      })
    );
  });
});

describe("createTheme - 重要論点の生成方法（issue #296）", () => {
  test("送られた生成方法をテーマに保存すること", async () => {
    const { req, res } = createReqRes({
      title: "まちの暮らしを考える",
      questionGenerationMethod: "clustering",
    });

    await createTheme(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(201);
    // 保存したテーマ（モックの save は受け取った値をそのまま返す）
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ questionGenerationMethod: "clustering" })
    );
  });
});
