/**
 * Socket.IO サービスのテスト
 *
 * 目的: 抽出イベント（new-extraction・extraction-update）を、テーマのルームとスレッドのルームに
 *       送ることを検証する。
 *       スレッドのルームは、スレッドの持ち主の userId を示したときだけ購読できることも検証する。
 *       同じ参加者に同じイベントが2回届かないよう、テーマのルームに送るときはスレッドのルームの
 *       購読者を除くこと、受け取った側が自分の発言からの抽出かを見分けられるよう、
 *       イベントに送り先のルームの種類（room）を付けることも検証する。
 * 前提: io インスタンスと ChatThread モデルはモックする。
 */
import type { Server } from "socket.io";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../models/ChatThread.js", () => ({ default: { findById: vi.fn() } }));

import ChatThread from "../models/ChatThread.js";
import {
  authorizeThreadSubscription,
  emitExtractionUpdate,
  emitNewExtraction,
  initSocketService,
} from "../services/socketService.js";

/** テスト用のモック io インスタンス */
const mockIo = {
  to: vi.fn().mockReturnThis(),
  except: vi.fn().mockReturnThis(),
  emit: vi.fn(),
};

const themeId = "650000000000000000000001";
const threadId = "650000000000000000000099";

describe("Socket Service Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // DI パターン: テスト開始前にモック io を注入する
    initSocketService(mockIo as unknown as Server);
  });

  describe("テーマのルームとスレッドのルームへの送信", () => {
    test("emitNewExtraction should emit to theme room", async () => {
      const type = "problem";
      const data = { statement: "テスト課題", description: "テスト課題の説明" };

      await emitNewExtraction(themeId, null, type, data);

      expect(mockIo.to).toHaveBeenCalledWith(`theme:${themeId}`);
      expect(mockIo.emit).toHaveBeenCalledWith("new-extraction", {
        type,
        data,
        room: "theme",
      });
    });

    test("emitNewExtraction should emit to theme and thread rooms", async () => {
      const type = "solution";
      const data = {
        statement: "テスト解決策",
        description: "テスト解決策の説明",
      };

      await emitNewExtraction(themeId, threadId, type, data);

      expect(mockIo.to).toHaveBeenCalledWith(`theme:${themeId}`);
      expect(mockIo.to).toHaveBeenCalledWith(`thread:${threadId}`);
      expect(mockIo.emit).toHaveBeenCalledTimes(2);
      expect(mockIo.emit).toHaveBeenCalledWith("new-extraction", {
        type,
        data,
        room: "theme",
      });
      expect(mockIo.emit).toHaveBeenCalledWith("new-extraction", {
        type,
        data,
        room: "thread",
      });
    });

    test("emitExtractionUpdate should emit to theme room", async () => {
      const type = "problem";
      const data = { statement: "テスト課題", description: "テスト課題の説明" };

      await emitExtractionUpdate(themeId, null, type, data);

      expect(mockIo.to).toHaveBeenCalledWith(`theme:${themeId}`);
      expect(mockIo.emit).toHaveBeenCalledWith("extraction-update", {
        type,
        data,
        room: "theme",
      });
    });

    test("emitExtractionUpdate should emit to theme and thread rooms", async () => {
      const type = "solution";
      const data = {
        statement: "テスト解決策",
        description: "テスト解決策の説明",
      };

      await emitExtractionUpdate(themeId, threadId, type, data);

      expect(mockIo.to).toHaveBeenCalledWith(`theme:${themeId}`);
      expect(mockIo.to).toHaveBeenCalledWith(`thread:${threadId}`);
      expect(mockIo.emit).toHaveBeenCalledTimes(2);
      expect(mockIo.emit).toHaveBeenCalledWith("extraction-update", {
        type,
        data,
        room: "theme",
      });
      expect(mockIo.emit).toHaveBeenCalledWith("extraction-update", {
        type,
        data,
        room: "thread",
      });
    });
  });

  describe("同じ参加者に2回届けないこと", () => {
    test("スレッドの指定がある場合、テーマのルームにはスレッドのルームの購読者を除いて送ること", async () => {
      const data = { statement: "定例会議が長引いて結論が出ない" };

      await emitNewExtraction(themeId, threadId, "problem", data);

      expect(mockIo.except).toHaveBeenCalledWith(`thread:${threadId}`);
    });

    test("スレッドの指定がない場合、テーマのルームの全員に送ること", async () => {
      const data = { statement: "定例会議が長引いて結論が出ない" };

      await emitNewExtraction(themeId, null, "problem", data);

      expect(mockIo.except).not.toHaveBeenCalled();
      expect(mockIo.emit).toHaveBeenCalledTimes(1);
    });
  });

  describe("authorizeThreadSubscription（スレッドのルームの購読の可否）", () => {
    const ownerUserId = "uuid-営業部の佐藤さんの端末";

    beforeEach(() => {
      (ChatThread.findById as ReturnType<typeof vi.fn>).mockReturnValue({
        select: () => ({
          lean: vi
            .fn()
            .mockResolvedValue({ _id: threadId, userId: ownerUserId }),
        }),
      });
    });

    test("スレッドの持ち主の userId を示した場合は、購読してよいスレッド ID を返すこと", async () => {
      const result = await authorizeThreadSubscription({
        threadId,
        userId: ownerUserId,
      });

      expect(result).toBe(threadId);
    });

    test("持ち主でない userId の場合は、null を返すこと", async () => {
      const result = await authorizeThreadSubscription({
        threadId,
        userId: "uuid-同じ研修に参加した鈴木さんの端末",
      });

      expect(result).toBeNull();
    });

    test("スレッド ID だけ（従来の形式）の場合は、null を返すこと", async () => {
      const result = await authorizeThreadSubscription(threadId);

      expect(result).toBeNull();
    });

    test("スレッド ID の形式が正しくない場合は、DB を参照せずに null を返すこと", async () => {
      const result = await authorizeThreadSubscription({
        threadId: { $ne: null },
        userId: ownerUserId,
      });

      expect(result).toBeNull();
      expect(ChatThread.findById).not.toHaveBeenCalled();
    });

    test("スレッドが存在しない場合は、null を返すこと", async () => {
      (ChatThread.findById as ReturnType<typeof vi.fn>).mockReturnValue({
        select: () => ({ lean: vi.fn().mockResolvedValue(null) }),
      });

      const result = await authorizeThreadSubscription({
        threadId,
        userId: ownerUserId,
      });

      expect(result).toBeNull();
    });
  });
});
