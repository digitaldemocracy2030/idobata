/**
 * 解決策モデル
 *
 * 目的: チャットスレッドまたはインポートアイテムから抽出された解決策を管理する。
 * 注意: sourceOriginId の参照先は sourceType によって ChatThread または ImportedItem になる。
 *       embeddingGeneratedCollections 配列には python-service で埋め込みベクトル生成済みを示すマーカーが格納される。
 *       - テーマ単位: collectionName（例: `${themeId}_openai_text-embedding-3-small`）
 *       - 質問単位: `${collectionName}:question:${questionId}` の形式（generateQuestionEmbeddings が書き込む）
 */

import mongoose from "mongoose";
import type { ISolution } from "../types/index.js";
import { opinionVisibilityFields } from "./opinionHidingSchema.js";
import { opinionOriginRefSchema } from "./opinionOriginSchemas.js";
import { hideInternalOpinionFieldsInJson } from "./sourceOriginPrivacy.js";

const solutionSchema = new mongoose.Schema<ISolution>(
  {
    statement: {
      // 解決策の具体的な手段
      type: String,
      required: true,
    },
    sourceOriginId: {
      // 抽出元の `chat_threads` ID または `imported_items` ID
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      // We can't use a simple ref here as it could be ChatThread or ImportedItem.
      // We'll rely on sourceType to know which collection to query.
    },
    sourceType: {
      // データソース種別
      type: String,
      required: true,
      // Removed enum constraint to allow any string value
    },
    originalSnippets: {
      // (任意) 抽出の元になったユーザー発言の断片
      type: [String],
      default: [],
    },
    sourceMetadata: {
      // (任意) ソースに関する追加情報 (例: tweet ID, URL, author)
      type: Object,
      default: {},
    },
    version: {
      // 更新版管理用バージョン番号
      type: Number,
      required: true,
      default: 1,
    },
    themeId: {
      // 追加：所属するテーマのID
      type: mongoose.Schema.Types.ObjectId,
      ref: "Theme",
      required: true,
    },
    embeddingGeneratedCollections: {
      type: [String],
      default: [],
      index: true,
    },
    originOpinion: {
      // (任意) 他の人の意見を起点に始めた対話から抽出した場合の、起点の意見への参照（issue #177）。
      // 起点とほぼ同じ内容が重複して抽出されても、集計の側で重複を扱えるようにする
      type: opinionOriginRefSchema,
      required: false,
    },
    // 公開の状態と、管理者が非公開にした記録（Issue #512）。
    // 参加者に返す・AI に渡す前に、constants/opinionVisibility.ts の条件か判定で確かめる
    ...opinionVisibilityFields,
  },
  // createdAt, updatedAt を自動追加し、外部へ出すJSONからは内部用の項目を除く
  { timestamps: true, toJSON: hideInternalOpinionFieldsInJson }
);

const Solution = mongoose.model<ISolution>("Solution", solutionSchema);

export default Solution;
