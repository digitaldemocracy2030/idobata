/**
 * 参考資料のテキスト抽出（issue #200）
 *
 * 目的: テーマに添付された参考資料（PDF・docx・txt・md）から、チャットAIに渡すテキストを取り出す。
 * 仕様: - 形式は拡張子で判定する（.md の mimetype はブラウザ・OS によって揺れるため）
 *       - PDF は unpdf（pdf.js）、docx は mammoth で取り出す。日本語の PDF を読むため、
 *         unpdf は pdfjs-dist の CMap を使う（pdfjs-dist を依存に入れている理由）
 *       - txt / md は UTF-8 としてだけ読む。Shift_JIS 等は推測で読まず、エラーにする
 *       - 改行を LF にそろえ、前後の空白を除く
 * 注意: テキストが空になる資料（スキャンPDF等）は、空の資料として登録せずエラーにする（Fail-Fast）。
 */
import mammoth from "mammoth";
import { type Result, err, ok } from "neverthrow";
import { extractText, getDocumentProxy } from "unpdf";
import {
  type ThemeDocumentFileType,
  isThemeDocumentFileType,
} from "../constants/themeDocuments.js";

/** テキスト抽出のエラーの種類（呼び出し元が利用者向けのメッセージを選ぶのに使う） */
type ThemeDocumentExtractionErrorCode =
  | "UNSUPPORTED_TYPE"
  | "INVALID_ENCODING"
  | "PARSE_FAILED"
  | "EMPTY_TEXT";

/** テキスト抽出のエラー */
export class ThemeDocumentExtractionError extends Error {
  readonly code: ThemeDocumentExtractionErrorCode;
  constructor(message: string, code: ThemeDocumentExtractionErrorCode) {
    super(message);
    this.name = "ThemeDocumentExtractionError";
    this.code = code;
  }
}

/** 抽出結果 */
interface ExtractedThemeDocument {
  fileType: ThemeDocumentFileType;
  text: string;
}

/**
 * ファイル名の拡張子から参考資料の形式を判定する
 *
 * @param fileName - アップロードされたファイル名
 * @returns 対応している形式なら形式名、それ以外は null
 */
export const detectThemeDocumentFileType = (
  fileName: string
): ThemeDocumentFileType | null => {
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex < 0) {
    return null;
  }
  const extension = fileName.slice(dotIndex + 1).toLowerCase();
  return isThemeDocumentFileType(extension) ? extension : null;
};

/**
 * 参考資料のテキストを保存用に整形する（改行を LF にそろえ、前後の空白を除く）
 *
 * 注意: 抽出したテキストと、管理者が編集したテキストの両方に使い、保存される形をそろえる
 */
export const normalizeThemeDocumentText = (text: string): string =>
  text.replace(/\r\n?/g, "\n").trim();

/**
 * 形式ごとに、資料のバイト列から生のテキストを取り出す
 *
 * 注意: ライブラリの例外は呼び出し元で PARSE_FAILED に変換する
 */
const readRawText = async (
  fileType: ThemeDocumentFileType,
  buffer: Buffer
): Promise<Result<string, ThemeDocumentExtractionError>> => {
  switch (fileType) {
    case "pdf": {
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { text } = await extractText(pdf, { mergePages: true });
      return ok(text);
    }
    case "docx": {
      const { value } = await mammoth.extractRawText({ buffer });
      return ok(value);
    }
    case "txt":
    case "md": {
      try {
        return ok(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
      } catch {
        // TextDecoder は不正なバイト列を TypeError で知らせる。原因はエンコーディングに限られるため、理由を付けて返す
        return err(
          new ThemeDocumentExtractionError(
            "テキストファイルを UTF-8 として読めません。UTF-8 で保存し直してください。",
            "INVALID_ENCODING"
          )
        );
      }
    }
    default: {
      const exhaustive: never = fileType;
      throw new Error(`未対応の参考資料の形式です: ${exhaustive}`);
    }
  }
};

/**
 * 参考資料からテキストを取り出す
 *
 * @param fileName - アップロードされたファイル名（形式の判定に使う）
 * @param buffer - ファイルの内容
 * @returns 成功時は形式と整形済みのテキスト、失敗時は理由の種類を持つエラー
 */
export const extractThemeDocumentText = async (
  fileName: string,
  buffer: Buffer
): Promise<Result<ExtractedThemeDocument, ThemeDocumentExtractionError>> => {
  const fileType = detectThemeDocumentFileType(fileName);
  if (fileType === null) {
    return err(
      new ThemeDocumentExtractionError(
        "対応していない形式です。PDF・Word（docx）・テキスト・Markdown を添付してください。",
        "UNSUPPORTED_TYPE"
      )
    );
  }

  let rawText: Result<string, ThemeDocumentExtractionError>;
  try {
    rawText = await readRawText(fileType, buffer);
  } catch (parseError) {
    console.error(
      "[ThemeDocumentTextExtractor] 参考資料を解析できませんでした: fileType=%s",
      fileType,
      parseError
    );
    return err(
      new ThemeDocumentExtractionError(
        "資料を読み込めませんでした。ファイルが壊れていないか確認してください。",
        "PARSE_FAILED"
      )
    );
  }

  return rawText.andThen((text) => {
    const normalizedText = normalizeThemeDocumentText(text);
    if (normalizedText === "") {
      return err(
        new ThemeDocumentExtractionError(
          "資料から文字を取り出せませんでした。画像だけの PDF（スキャンした資料など）には対応していません。",
          "EMPTY_TEXT"
        )
      );
    }
    return ok({ fileType, text: normalizedText });
  });
};
