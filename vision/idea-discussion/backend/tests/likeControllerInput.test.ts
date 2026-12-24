/**
 * いいねの API が、対象の種類と userId を検証してから DB に問い合わせること のテスト
 *
 * 目的: GET /api/likes/:targetType/:targetId と POST の toggleLike が、定義にない対象の種類や
 *       文字列でない userId を 400 で拒否し、DB に問い合わせないことを検証する。
 * 背景: 対象の種類は URL のパスから届く文字列で、DB のスキーマは question・problem・solution だけを持つ。
 *       検証しないと、定義にない種類でも件数 0 として 200 を返していた。
 * 前提: Like モデルだけをモックし、問い合わせが届いたかを確かめる。
 */
import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const likeMock = vi.hoisted(() => ({
  countDocuments: vi.fn(),
  findOne: vi.fn(),
  findByIdAndDelete: vi.fn(),
  create: vi.fn(),
}));
vi.mock("../models/Like.js", () => ({ default: likeMock }));

const { getLikeStatus, toggleLike } = await import(
  "../controllers/likeController.js"
);

/** 実在しそうな論点の ID */
const QUESTION_ID = "650000000000000000000001";

/** ステータスコードと JSON の本文を記録する Response の偽物を作る */
const createResponse = () => {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      return res;
    },
  };
  return res;
};

const createRequest = (fields: {
  params: Record<string, string>;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
}) =>
  ({
    params: fields.params,
    query: fields.query ?? {},
    body: fields.body ?? {},
  }) as unknown as Request;

beforeEach(() => {
  vi.clearAllMocks();
  likeMock.countDocuments.mockResolvedValue(3);
  likeMock.findOne.mockResolvedValue(null);
});

describe("getLikeStatus", () => {
  it("定義にある対象の種類なら、件数を返すこと", async () => {
    const res = createResponse();

    await getLikeStatus(
      createRequest({
        params: { targetType: "question", targetId: QUESTION_ID },
        query: { userId: "参加者-001" },
      }),
      res as unknown as Response
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ liked: false, count: 3 });
    expect(likeMock.countDocuments).toHaveBeenCalledWith({
      targetId: QUESTION_ID,
      targetType: "question",
    });
  });

  it("定義にない対象の種類なら、400 を返し DB に問い合わせないこと", async () => {
    const res = createResponse();

    await getLikeStatus(
      createRequest({
        params: { targetType: "opinion", targetId: QUESTION_ID },
      }),
      res as unknown as Response
    );

    expect(res.statusCode).toBe(400);
    expect(likeMock.countDocuments).not.toHaveBeenCalled();
  });

  it("userId が文字列でなければ、400 を返し DB に問い合わせないこと", async () => {
    const res = createResponse();

    await getLikeStatus(
      createRequest({
        params: { targetType: "question", targetId: QUESTION_ID },
        query: { userId: ["参加者-001", "参加者-002"] },
      }),
      res as unknown as Response
    );

    expect(res.statusCode).toBe(400);
    expect(likeMock.countDocuments).not.toHaveBeenCalled();
    expect(likeMock.findOne).not.toHaveBeenCalled();
  });
});

describe("toggleLike", () => {
  it("定義にある対象の種類なら、いいねを作ること", async () => {
    const res = createResponse();

    await toggleLike(
      createRequest({
        params: { targetType: "problem", targetId: QUESTION_ID },
        body: { userId: "参加者-001" },
      }),
      res as unknown as Response
    );

    expect(likeMock.create).toHaveBeenCalledWith({
      userId: "参加者-001",
      targetId: QUESTION_ID,
      targetType: "problem",
    });
  });

  it("定義にない対象の種類なら、400 を返し DB に問い合わせないこと", async () => {
    const res = createResponse();

    await toggleLike(
      createRequest({
        params: { targetType: "opinion", targetId: QUESTION_ID },
        body: { userId: "参加者-001" },
      }),
      res as unknown as Response
    );

    expect(res.statusCode).toBe(400);
    expect(likeMock.findOne).not.toHaveBeenCalled();
    expect(likeMock.create).not.toHaveBeenCalled();
  });

  it("userId が文字列でなければ、400 を返し DB に問い合わせないこと", async () => {
    const res = createResponse();

    await toggleLike(
      createRequest({
        params: { targetType: "problem", targetId: QUESTION_ID },
        body: { userId: { $ne: null } },
      }),
      res as unknown as Response
    );

    expect(res.statusCode).toBe(400);
    expect(likeMock.findOne).not.toHaveBeenCalled();
    expect(likeMock.findByIdAndDelete).not.toHaveBeenCalled();
  });
});
