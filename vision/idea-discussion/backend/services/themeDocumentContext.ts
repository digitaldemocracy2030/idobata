/**
 * チャットAIに渡す参考資料（issue #200, #273）
 *
 * 目的: テーマに登録された参考資料を、資料の量に応じた方式でチャットAIに渡す準備をする。
 * 仕様: - 資料が登録されていないテーマ: 何も渡さない（指示も渡さない）
 *       - 資料の合計文字数が FULL_TEXT_MAX_TOTAL_CHARS 以下: 全文方式。資料の使い方の指示と、
 *         資料ごとに資料名と本文を区切りで囲んだ全文を、1つのシステムメッセージにまとめる
 *       - 上限を超える: 検索方式。概要（公開済みのソースガイド）と目次だけを渡し、
 *         本文は AI にツールで検索・読み取りさせる（themeDocumentSearchSession.ts）
 *       - 資料は登録順に並べる。並びを固定して、プロンプトの先頭部分がターンごとに変わらないようにする
 * 注意: 資料は主催者が登録した情報であり、参加者の意見ではない。
 */
import { REFERENCE_DOCUMENTS_INSTRUCTION } from "../constants/defaultPrompts.js";
import {
  FULL_TEXT_MAX_TOTAL_CHARS,
  countThemeDocumentChars,
} from "../constants/themeDocuments.js";
import ThemeDocument from "../models/ThemeDocument.js";
import {
  type ReferenceDocumentSearchSession,
  createReferenceDocumentSearchSession,
} from "./themeDocumentSearchSession.js";

/** チャットAIへの参考資料の渡し方 */
export type ReferenceDocumentsContext =
  /** 資料が登録されていない */
  | { kind: "none" }
  /** 全文方式。message をシステムメッセージとして渡す */
  | { kind: "full_text"; message: string }
  /** 検索方式。session.message をシステムメッセージとして渡し、session.tools をAIに持たせる */
  | { kind: "search"; session: ReferenceDocumentSearchSession };

/**
 * テーマの参考資料の渡し方を決め、渡す内容を準備する
 *
 * 注意: 検索方式のセッションは、引用の検証のため1ターンごとに作り直すこと
 *
 * @param themeId - テーマID
 * @returns 参考資料の渡し方
 */
export const buildReferenceDocumentsContext = async (
  themeId: string
): Promise<ReferenceDocumentsContext> => {
  const docs = await ThemeDocument.find({ themeId })
    .sort({ createdAt: 1 })
    .lean();
  if (docs.length === 0) {
    return { kind: "none" };
  }

  const totalChars = docs.reduce(
    (sum, doc) => sum + countThemeDocumentChars(doc.text),
    0
  );
  if (totalChars <= FULL_TEXT_MAX_TOTAL_CHARS) {
    const documentBlocks = docs.map(
      (doc) => `<参考資料 資料名="${doc.fileName}">\n${doc.text}\n</参考資料>`
    );
    return {
      kind: "full_text",
      message: [REFERENCE_DOCUMENTS_INSTRUCTION, ...documentBlocks].join(
        "\n\n"
      ),
    };
  }

  return {
    kind: "search",
    session: createReferenceDocumentSearchSession(
      docs.map((doc) => ({
        documentId: String(doc._id),
        fileName: doc.fileName,
        text: doc.text,
        // 本文の版の導入前に登録した資料には項目がないため、初期値の 0 として扱う
        textRevision: doc.textRevision ?? 0,
        // 参加者に公開していないソースガイド（生成中・失敗・古いもの）は、AI にも渡さない
        sourceGuide:
          doc.sourceGuideStatus === "ready" ? (doc.sourceGuide ?? null) : null,
      }))
    ),
  };
};
