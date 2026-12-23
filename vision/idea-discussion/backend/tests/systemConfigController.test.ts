/**
 * systemConfigController のユニットテスト
 *
 * 目的: GET/PUT/DELETE /api/system-config の動作を検証する。
 *       - getSystemConfig: APIキーの部分マスク表示（先頭12+末尾3）・hasOpenrouterApiKeyフラグ
 *       - updateSystemConfig: APIキーの暗号化保存・キャッシュ無効化
 *       - deleteOpenrouterApiKey: APIキーフィールドのクリア・キャッシュ無効化
 */
import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../models/SystemConfig.js", () => ({
  default: {
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
  },
}));

vi.mock("../services/encryptionService.js", () => ({
  encrypt: vi.fn(),
  decrypt: vi.fn(),
}));

vi.mock("../services/apiKeyService.js", () => ({
  invalidateApiKeyCache: vi.fn(),
}));

vi.mock("../services/openRouterKeyStatusService.js", () => ({
  getOpenRouterCreditStatus: vi.fn(),
}));

import {
  deleteOpenrouterApiKey,
  getCreditStatus,
  getSystemConfig,
  updateSystemConfig,
} from "../controllers/systemConfigController.js";
import SystemConfig from "../models/SystemConfig.js";
import { invalidateApiKeyCache } from "../services/apiKeyService.js";
import { decrypt, encrypt } from "../services/encryptionService.js";
import { getOpenRouterCreditStatus } from "../services/openRouterKeyStatusService.js";

const mockFindOne = vi.mocked(SystemConfig.findOne);
const mockFindOneAndUpdate = vi.mocked(SystemConfig.findOneAndUpdate);
const mockEncrypt = vi.mocked(encrypt);
const mockDecrypt = vi.mocked(decrypt);
const mockInvalidateCache = vi.mocked(invalidateApiKeyCache);

/** モックReqを生成するヘルパー */
const createMockReq = (body: Record<string, unknown> = {}): Request =>
  ({ body }) as unknown as Request;

/** モックResを生成するヘルパー */
const createMockRes = (): Response => {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return res;
};

describe("systemConfigController", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getSystemConfig", () => {
    it("APIキーが設定済みの場合は部分マスク表示とhasOpenrouterApiKey=trueを返すこと", async () => {
      mockFindOne.mockResolvedValue({
        openrouterApiKey: "暗号化済みキー",
        openrouterApiKeyIv: "iv値",
        openrouterApiKeyTag: "tag値",
      } as never);
      // 復号後のキー（先頭12文字: "sk-or-v1-abc"、末尾3文字: "xyz"）
      mockDecrypt.mockReturnValue("sk-or-v1-abcdef123xyz");

      const req = createMockReq();
      const res = createMockRes();

      await getSystemConfig(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(mockDecrypt).toHaveBeenCalledWith(
        "暗号化済みキー",
        "iv値",
        "tag値"
      );
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          hasOpenrouterApiKey: true,
          // 先頭12文字 + "..." + 末尾3文字のマスク形式
          openrouterApiKeyMasked: "sk-or-v1-abc...xyz",
        })
      );
      // 実際のAPIキー値はレスポンスに含まれないこと
      const jsonArg = vi.mocked(res.json).mock.calls[0][0];
      expect(jsonArg).not.toHaveProperty("openrouterApiKey");
    });

    it("APIキーが未設定の場合はhasOpenrouterApiKey=falseを返すこと", async () => {
      mockFindOne.mockResolvedValue(null);

      const req = createMockReq();
      const res = createMockRes();

      await getSystemConfig(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          hasOpenrouterApiKey: false,
          openrouterApiKeyMasked: null,
        })
      );
    });

    it("DBエラー時は500を返すこと", async () => {
      mockFindOne.mockRejectedValue(new Error("DB接続エラー"));

      const req = createMockReq();
      const res = createMockRes();

      await getSystemConfig(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
    });
  });

  describe("updateSystemConfig", () => {
    it("APIキーを暗号化してDBにupsert保存しキャッシュを無効化すること", async () => {
      mockFindOneAndUpdate.mockResolvedValue({} as never);
      mockEncrypt.mockReturnValue({
        encrypted: "暗号文",
        iv: "iv値",
        tag: "tag値",
      });

      const req = createMockReq({ openrouterApiKey: "sk-or-new-key" });
      const res = createMockRes();

      await updateSystemConfig(req, res);

      expect(mockEncrypt).toHaveBeenCalledWith("sk-or-new-key");
      expect(mockFindOneAndUpdate).toHaveBeenCalledWith(
        {},
        expect.objectContaining({
          $set: expect.objectContaining({
            openrouterApiKey: "暗号文",
            openrouterApiKeyIv: "iv値",
            openrouterApiKeyTag: "tag値",
          }),
        }),
        { upsert: true }
      );
      expect(mockInvalidateCache).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("openrouterApiKeyが未指定の場合は400を返すこと", async () => {
      const req = createMockReq({});
      const res = createMockRes();

      await updateSystemConfig(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
    });

    it("DBエラー時は500を返すこと", async () => {
      mockFindOneAndUpdate.mockRejectedValue(new Error("DB接続エラー"));
      const req = createMockReq({ openrouterApiKey: "sk-or-key" });
      const res = createMockRes();

      await updateSystemConfig(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
    });
  });

  describe("deleteOpenrouterApiKey", () => {
    it("APIキーフィールドを$unsetしキャッシュを無効化すること", async () => {
      mockFindOneAndUpdate.mockResolvedValue({} as never);

      const req = createMockReq();
      const res = createMockRes();

      await deleteOpenrouterApiKey(req, res);

      expect(mockFindOneAndUpdate).toHaveBeenCalledWith(
        {},
        expect.objectContaining({
          $unset: expect.objectContaining({
            openrouterApiKey: "",
            openrouterApiKeyIv: "",
            openrouterApiKeyTag: "",
          }),
        })
      );
      expect(mockInvalidateCache).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        hasOpenrouterApiKey: false,
        openrouterApiKeyMasked: null,
      });
    });

    it("DBエラー時は500を返すこと", async () => {
      mockFindOneAndUpdate.mockRejectedValue(new Error("DB接続エラー"));

      const req = createMockReq();
      const res = createMockRes();

      await deleteOpenrouterApiKey(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
    });
  });

  describe("getCreditStatus", () => {
    it("OpenRouter の APIキーが上限に達しているかを 200 で返すこと", async () => {
      // 前提: OpenRouter の APIキーの月間上限を使い切っている
      vi.mocked(getOpenRouterCreditStatus).mockResolvedValue({
        creditLimitReached: true,
      });
      const res = createMockRes();

      await getCreditStatus(createMockReq(), res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ creditLimitReached: true });
    });

    it("OpenRouter から状態を取得できない場合は 502 を返すこと", async () => {
      // 前提: OpenRouter が応答しない
      vi.mocked(getOpenRouterCreditStatus).mockRejectedValue(
        new Error("OpenRouter が応答しません")
      );
      const res = createMockRes();

      await getCreditStatus(createMockReq(), res);

      expect(res.status).toHaveBeenCalledWith(502);
    });
  });
});
