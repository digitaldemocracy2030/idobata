/**
 * テーマ設定の下書きを作るコントローラー（issue #201, #241）
 *
 * 目的: 管理画面のテーマの編集を支える。
 *       - createThemeDraft: フォームに入力中のタイトル・説明・タグ、テーマの参考資料、
 *         「参加者に聞きたいこと」から、タイトル・説明・タグの下書きを AI に作らせて返す
 * 仕様: 下書きはどのステータスのテーマでも作れる（タイトル・説明・タグはどのステータスでも編集できるため）。
 *       参考資料・説明・「参加者に聞きたいこと」のどれもないときは作らない（材料なしで想像で書かせないため）。
 *       仮のタイトル（以前の新規作成で作られた「無題のテーマ」）は材料に含めない。
 *       下書きは返すだけで保存しない。管理者が確認して、テーマの更新 API で保存する。
 *       資料の合計が FULL_TEXT_MAX_TOTAL_CHARS を超えるテーマでは、全文の代わりに資料ごとのソースガイド
 *       （要約と主なトピック）を渡す（issue #273）。生成済みでない資料があれば作らない（409）。
 * 注意: テーマの新規作成は、管理者がタイトルを入力して POST /api/themes で行う（themeController の createTheme）。
 */
import type { Request, Response } from "express";
import mongoose from "mongoose";
import {
  FULL_TEXT_MAX_TOTAL_CHARS,
  countThemeDocumentChars,
} from "../constants/themeDocuments.js";
import {
  MAX_THEME_DRAFT_PURPOSE_CHARS,
  UNTITLED_THEME_TITLE_PATTERN,
  parseThemeDraftCurrent,
} from "../constants/themeDraft.js";
import Theme from "../models/Theme.js";
import ThemeDocument from "../models/ThemeDocument.js";
import { LlmModelNotConfiguredError } from "../services/llmConnectionService.js";
import {
  AI_CREDIT_LIMIT_EXCEEDED_CODE,
  LlmCreditLimitExceededError,
} from "../services/llmErrors.js";
import { generateThemeDraft } from "../services/themeDraftGenerator.js";
import type { IThemeDocument } from "../types/index.js";

/** 下書きの材料にする資料の項目 */
type DraftSourceDocument = Pick<
  IThemeDocument,
  "fileName" | "text" | "sourceGuide" | "sourceGuideStatus"
>;

/**
 * 下書きの材料として AI に渡す資料の内容を決める
 *
 * 仕様: 資料の合計が FULL_TEXT_MAX_TOTAL_CHARS 以下なら全文を渡す。超えるなら、全文を渡すと
 *       コンテキスト長と費用がかさむため、資料ごとのソースガイド（要約と主なトピック）を渡す（issue #273）。
 *
 * @returns AI に渡す資料。ソースガイドが生成済みでない資料があれば null
 */
const toDraftSourceDocuments = (
  documents: DraftSourceDocument[]
): { fileName: string; text: string }[] | null => {
  const totalChars = documents.reduce(
    (total, doc) => total + countThemeDocumentChars(doc.text),
    0
  );
  if (totalChars <= FULL_TEXT_MAX_TOTAL_CHARS) {
    return documents.map(({ fileName, text }) => ({ fileName, text }));
  }
  const summarized: { fileName: string; text: string }[] = [];
  for (const doc of documents) {
    if (doc.sourceGuideStatus !== "ready" || !doc.sourceGuide) {
      return null;
    }
    summarized.push({
      fileName: doc.fileName,
      text: `（資料が長いため、全文の代わりに要約と主なトピックを示します）\n要約: ${doc.sourceGuide.summary}\n主なトピック: ${doc.sourceGuide.topics.join(" / ")}`,
    });
  }
  return summarized;
};

/**
 * テーマの情報から、タイトル・説明・タグの下書きを作って返す
 *
 * リクエストボディ:
 *   - current: { title, description, tags }（フォームに入力中の内容。保存前の値を材料にするため、クライアントが送る）
 *   - purpose?: string（参加者に聞きたいこと。MAX_THEME_DRAFT_PURPOSE_CHARS 字まで）
 * 応答: 200 { title, description, tags } / 400 入力が不正 / 404 テーマがない /
 *       409 材料（参考資料・説明・参加者に聞きたいこと）がない / 502 AI の呼び出しの失敗・出力の形の誤り
 */
export const createThemeDraft = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "テーマIDの形式が不正です。" });
  }

  const purpose: unknown = req.body?.purpose ?? "";
  if (typeof purpose !== "string") {
    return res
      .status(400)
      .json({ message: "参加者に聞きたいことは文字列で指定してください。" });
  }
  if (Array.from(purpose).length > MAX_THEME_DRAFT_PURPOSE_CHARS) {
    return res.status(400).json({
      message: `参加者に聞きたいことは ${MAX_THEME_DRAFT_PURPOSE_CHARS.toLocaleString("ja-JP")} 字までです。`,
    });
  }

  const parsedCurrent = parseThemeDraftCurrent(req.body?.current);
  if (parsedCurrent === null) {
    return res.status(400).json({
      message:
        "今の内容（current）は、タイトル・説明の文字列とタグの文字列の配列で指定してください。",
    });
  }
  // 仮のタイトルは管理者が書いた内容ではないため、材料に含めない
  const current = UNTITLED_THEME_TITLE_PATTERN.test(parsedCurrent.title.trim())
    ? { ...parsedCurrent, title: "" }
    : parsedCurrent;

  try {
    const theme = await Theme.findById(themeId).select("status").lean();
    if (!theme) {
      return res.status(404).json({ message: "テーマが見つかりません。" });
    }

    const documents = await ThemeDocument.find({ themeId })
      .sort({ createdAt: 1 })
      .lean();
    if (
      documents.length === 0 &&
      current.description.trim() === "" &&
      purpose.trim() === ""
    ) {
      return res.status(409).json({
        message:
          "下書きの材料がありません。参考資料を添付するか、説明か「参加者に聞きたいこと」を書いてから、もう一度お試しください。",
      });
    }

    const sourceDocuments = toDraftSourceDocuments(documents);
    if (sourceDocuments === null) {
      return res.status(409).json({
        message:
          "参考資料が長いため、下書きにはソースガイドを使います。参考資料の欄でソースガイドを作成してから、もう一度お試しください。",
      });
    }

    let draft: Awaited<ReturnType<typeof generateThemeDraft>>;
    try {
      draft = await generateThemeDraft({
        documents: sourceDocuments,
        current,
        purpose,
      });
    } catch (error) {
      console.error(
        "[ThemeDraft] AI の呼び出しに失敗しました: themeId=%s",
        themeId,
        error
      );
      // 利用上限への到達は、再試行しても直らないため別の案内にする
      if (error instanceof LlmCreditLimitExceededError) {
        return res.status(503).json({
          message:
            "OpenRouter の APIキーの利用上限に達しているため、AIで下書きを作れません。",
          code: AI_CREDIT_LIMIT_EXCEEDED_CODE,
        });
      }
      // 段のモデルが未登録（OpenRouter 以外の接続先）も、再試行しても直らないので設定の登録を案内する
      if (error instanceof LlmModelNotConfiguredError) {
        return res.status(503).json({
          message:
            "AIで下書きを作るモデルが登録されていません。管理画面のシステム設定の「用途ごとのモデル」で、標準のモデルを登録してください。",
        });
      }
      return res.status(502).json({
        message:
          "AIで下書きを作れませんでした。時間をおいて、もう一度お試しください。",
      });
    }
    if (draft === null) {
      console.error(
        "[ThemeDraft] AI の出力の形が正しくありません: themeId=%s",
        themeId
      );
      return res.status(502).json({
        message:
          "AIの出力が下書きの形になっていませんでした。もう一度お試しください。",
      });
    }
    return res.status(200).json(draft);
  } catch (error) {
    console.error(
      "[ThemeDraft] 下書きの準備に失敗しました: themeId=%s",
      themeId,
      error
    );
    return res.status(500).json({ message: "下書きの作成に失敗しました。" });
  }
};
