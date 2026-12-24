/**
 * システム設定モデル
 *
 * 目的: LLM・埋め込みの接続先（種類・URL・API キー）とモデルなど、システムレベルの機密設定を管理する。
 * 注意: レコードは通常1件のみ存在するシングルトンパターンで運用する。
 *       APIキーはAES-256-GCMで暗号化してDBに保存する。
 *       SiteConfigとは分離している理由: SiteConfigのGETは認証不要のため、
 *       機密情報を同じモデルに含めることはセキュリティリスクになる。
 */

import mongoose from "mongoose";
import { LLM_PROVIDER_KINDS } from "../constants/llmProviders.js";
import type { ISystemConfig } from "../types/index.js";

const systemConfigSchema = new mongoose.Schema<ISystemConfig>(
  {
    /** 暗号化されたOpenRouter APIキー（hex文字列） */
    openrouterApiKey: {
      type: String,
      required: false,
    },
    /** AES-256-GCMの初期化ベクトル（hex文字列） */
    openrouterApiKeyIv: {
      type: String,
      required: false,
    },
    /** AES-256-GCMの認証タグ（hex文字列） */
    openrouterApiKeyTag: {
      type: String,
      required: false,
    },
    // 以下は LLM・埋め込みの接続先の選択（Issue #552）。意味は types/index.ts の ISystemConfig を参照
    llmProvider: { type: String, enum: LLM_PROVIDER_KINDS, required: false },
    llmBaseUrl: { type: String, required: false },
    llmModelStandard: { type: String, required: false },
    llmModelPro: { type: String, required: false },
    llmModelVisual: { type: String, required: false },
    embeddingUseSeparateConnection: { type: Boolean, required: false },
    embeddingProvider: {
      type: String,
      enum: LLM_PROVIDER_KINDS,
      required: false,
    },
    embeddingBaseUrl: { type: String, required: false },
    embeddingApiKey: { type: String, required: false },
    embeddingApiKeyIv: { type: String, required: false },
    embeddingApiKeyTag: { type: String, required: false },
    embeddingModel: { type: String, required: false },
    envImportedAt: { type: Date, required: false },
  },
  { timestamps: true }
);

const SystemConfig = mongoose.model<ISystemConfig>(
  "SystemConfig",
  systemConfigSchema
);

export default SystemConfig;
