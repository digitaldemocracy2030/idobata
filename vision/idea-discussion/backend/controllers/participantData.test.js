import { beforeEach, describe, expect, it, vi } from "vitest";

// extractionWorker → socketService → server.js の読み込み（サーバーの起動と DB への接続）を避ける
vi.mock("../services/socketService.js", () => ({
  emitNewExtraction: vi.fn(),
  emitExtractionUpdate: vi.fn(),
}));

const findById = vi.fn();
vi.mock("../models/ChatThread.js", () => ({
  default: { findById: (...args) => findById(...args) },
}));

import { hasOperatorKey } from "../middleware/rejectMongoOperators.js";
import Problem from "../models/Problem.js";
import Solution from "../models/Solution.js";
import {
  getThreadExtractionsByTheme,
  getThreadMessagesByTheme,
  handleNewMessageByTheme,
} from "./chatController.js";

const themeId = "64b000000000000000000001";
const threadId = "64b000000000000000000002";
const owner = "0b0b0b0b-0000-4000-8000-000000000001";

const thread = {
  _id: threadId,
  themeId,
  userId: owner,
  messages: [{ role: "user", content: "秘密の話" }],
  extractedProblemIds: [],
  extractedSolutionIds: [],
};

// findById(...) も findById(...).populate(...).populate(...) も同じスレッドを返す
const queryOf = (value) => {
  const q = Promise.resolve(value);
  q.populate = () => q;
  return q;
};

const mockRes = () => {
  const res = {};
  res.status = vi.fn(() => res);
  res.json = vi.fn(() => res);
  return res;
};

describe("chat threads are readable and writable only by their participant", () => {
  beforeEach(() => {
    findById.mockReset();
    findById.mockImplementation(() => queryOf(thread));
  });

  for (const [name, handler] of [
    ["messages", getThreadMessagesByTheme],
    ["extractions", getThreadExtractionsByTheme],
  ]) {
    it(`${name}: refuses without userId`, async () => {
      const res = mockRes();
      await handler({ params: { themeId, threadId }, query: {} }, res);
      expect(res.status).toHaveBeenCalledWith(403);
    });

    it(`${name}: refuses another userId`, async () => {
      const res = mockRes();
      await handler(
        { params: { themeId, threadId }, query: { userId: "someone-else" } },
        res
      );
      expect(res.status).toHaveBeenCalledWith(403);
    });

    it(`${name}: refuses a non-string userId`, async () => {
      const res = mockRes();
      await handler(
        { params: { themeId, threadId }, query: { userId: [owner] } },
        res
      );
      expect(res.status).toHaveBeenCalledWith(403);
    });

    it(`${name}: returns the thread to its participant`, async () => {
      const res = mockRes();
      await handler(
        { params: { themeId, threadId }, query: { userId: owner } },
        res
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });
  }

  it("new message: refuses writing to another participant's thread", async () => {
    const res = mockRes();
    await handleNewMessageByTheme(
      {
        params: { themeId },
        body: { userId: "someone-else", message: "hi", threadId },
      },
      res
    );
    expect(res.status).toHaveBeenCalledWith(403);
  });
});

describe("problems and solutions do not reveal their chat thread", () => {
  it.each([
    ["Problem", Problem],
    ["Solution", Solution],
  ])("%s.toJSON drops sourceOriginId", (_name, Model) => {
    const doc = new Model({
      statement: "s",
      sourceOriginId: threadId,
      sourceType: "chat",
      themeId,
    });
    const json = JSON.parse(JSON.stringify(doc));
    expect(json.sourceOriginId).toBeUndefined();
    expect(json.statement).toBe("s");
    // サーバーの中では使える
    expect(doc.sourceOriginId.toString()).toBe(threadId);
  });
});

describe("hasOperatorKey", () => {
  it.each([
    [{ userId: { $ne: null } }, true],
    [{ a: [{ b: { $gt: "" } }] }, true],
    [{ $where: "1" }, true],
    [{ userId: "abc", message: "price is $5" }, false],
    [{ list: ["$x"] }, false],
    [undefined, false],
  ])("%j → %s", (value, expected) => {
    expect(hasOperatorKey(value)).toBe(expected);
  });
});
