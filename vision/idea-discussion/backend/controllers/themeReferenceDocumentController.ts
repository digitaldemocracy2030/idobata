/**
 * 参加者向けの参考資料の読み取りコントローラー（issue #200）
 *
 * 目的: 参加者がテーマの参考資料（資料名・ソースガイド・抽出テキスト）を読めるようにする。
 *       AI が何を前提に話しているかを、参加者自身が確かめられるようにするため。
 * 仕様: - 一覧には本文を含めない（一覧を軽くするため）。本文は1件の取得で返す
 *       - ソースガイドは生成済み（ready）のときだけ返す。生成中・失敗のときは null
 *       - 返す項目は許可したものだけを詰め直す（作成者・生成の状態などの内部情報は返さない）
 *       - 1件の取得では、AI の引用が指す段落を開けるよう、本文の版と段落の配列も返す（issue #273）
 * 注意: 参加者に見せていないテーマ（draft・archived）は、ルートの hideUnpublishedTheme が 404 にする。
 */
import type { Request, Response } from "express";
import mongoose from "mongoose";
import { countThemeDocumentChars } from "../constants/themeDocuments.js";
import Theme from "../models/Theme.js";
import ThemeDocument from "../models/ThemeDocument.js";
import { splitIntoParagraphs } from "../services/themeDocumentSearch.js";
import type {
  IThemeDocument,
  ThemeDocumentSourceGuide,
} from "../types/index.js";

/** 参加者向けの一覧で返す参考資料の形 */
interface ReferenceDocumentSummary {
  _id: unknown;
  fileName: string;
  fileType: string;
  charCount: number;
  updatedAt: Date;
  sourceGuide: ThemeDocumentSourceGuide | null;
}

/** 参加者向けの1件の取得で返す参考資料の形 */
interface ReferenceDocumentDetail extends ReferenceDocumentSummary {
  text: string;
  /** 本文の版。AI の引用が、今の本文と同じ版を指しているかを画面で見分けるために返す（issue #273） */
  textRevision: number;
  /** AI の引用（[資料N-段落M]）と同じ分け方の段落。画面は段落番号でこの配列を引く（issue #273） */
  paragraphs: string[];
}

type PublicSource = Pick<
  IThemeDocument,
  | "_id"
  | "fileName"
  | "fileType"
  | "text"
  | "sourceGuide"
  | "sourceGuideStatus"
  | "updatedAt"
  | "textRevision"
>;

/** 参考資料を、参加者に返してよい項目だけの形にする（本文は含めない） */
const toSummary = (doc: PublicSource): ReferenceDocumentSummary => ({
  _id: doc._id,
  fileName: doc.fileName,
  fileType: doc.fileType,
  charCount: countThemeDocumentChars(doc.text),
  updatedAt: doc.updatedAt,
  sourceGuide:
    doc.sourceGuideStatus === "ready" && doc.sourceGuide
      ? { summary: doc.sourceGuide.summary, topics: doc.sourceGuide.topics }
      : null,
});

/**
 * テーマIDを検証してテーマの存在を確かめる。問題があれば応答を返して false を返す
 */
const ensureThemeExists = async (
  themeId: string,
  res: Response
): Promise<boolean> => {
  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    res.status(400).json({ message: "テーマIDの形式が不正です。" });
    return false;
  }
  const theme = await Theme.findById(themeId).select("_id").lean();
  if (!theme) {
    res.status(404).json({ message: "テーマが見つかりません。" });
    return false;
  }
  return true;
};

/**
 * GET /api/themes/:themeId/reference-documents
 * テーマの参考資料の一覧（本文なし）を登録順に返す
 */
export const listReferenceDocuments = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  try {
    if (!(await ensureThemeExists(themeId, res))) return;

    const docs = await ThemeDocument.find({ themeId })
      .sort({ createdAt: 1 })
      .lean();
    return res.status(200).json({ documents: docs.map(toSummary) });
  } catch (error) {
    console.error(
      "[ReferenceDocument] 一覧の取得に失敗: themeId=%s",
      themeId,
      error
    );
    return res.status(500).json({ message: "参考資料の取得に失敗しました。" });
  }
};

/**
 * GET /api/themes/:themeId/reference-documents/:documentId
 * テーマの参考資料1件を、本文を含めて返す
 */
export const getReferenceDocument = async (req: Request, res: Response) => {
  const { themeId, documentId } = req.params;
  try {
    if (!(await ensureThemeExists(themeId, res))) return;

    if (!mongoose.Types.ObjectId.isValid(documentId)) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }
    const doc = await ThemeDocument.findOne({
      _id: new mongoose.Types.ObjectId(documentId).toHexString(),
      themeId,
    }).lean();
    if (!doc) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }

    const detail: ReferenceDocumentDetail = {
      ...toSummary(doc),
      text: doc.text,
      // 本文の版の項目がない以前の資料は 0 とみなす（モデルの既定値と同じ）
      textRevision: doc.textRevision ?? 0,
      paragraphs: splitIntoParagraphs(doc.text).map(
        (paragraph) => paragraph.text
      ),
    };
    return res.status(200).json(detail);
  } catch (error) {
    console.error(
      "[ReferenceDocument] 資料の取得に失敗: themeId=%s documentId=%s",
      themeId,
      documentId,
      error
    );
    return res.status(500).json({ message: "参考資料の取得に失敗しました。" });
  }
};
