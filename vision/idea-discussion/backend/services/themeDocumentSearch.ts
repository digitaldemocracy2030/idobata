/**
 * 参考資料の文字列検索と読み取り（issue #273）
 *
 * 目的: 分量の多い参考資料から、チャットAIが必要な箇所だけを取り出せるようにする。
 *       AI に持たせる「資料を検索する」「資料を読む」ツールの中身として使う。
 * 仕様: - 資料の本文を段落（改行区切りの行。長い行は MAX_PARAGRAPH_CHARS ごとに分ける）に分け、
 *         段落番号で箇所を指す。段落番号は 0 から数える
 *       - 検索は、全角半角・大文字小文字・カタカナとひらがな・空白の違いを吸収したうえでの部分一致とする。
 *         段落の境界をまたぐ一致も、始まる段落の一致として扱う。
 *         言い換え（意味は同じで語が違うもの）は吸収しないため、AI が複数のキーワードを渡して補う
 *       - 見出し（「第◯編/部/章/節/条」と Markdown の見出し）を検出し、目次として AI に渡せるようにする
 * 注意: すべて純粋な関数で、データベースや外部サービスには触れない。
 *       入力が不正なとき（キーワードが空・段落番号が範囲外など）は ThemeDocumentSearchInputError を投げる（Fail-Fast）。
 *       ツールの呼び出し側は、このエラーを AI へのツールの応答として返す想定である。
 */
import {
  DEFAULT_MAX_SEARCH_HITS,
  MAX_HEADING_CHARS,
  MAX_PARAGRAPH_CHARS,
  MAX_SEARCH_KEYWORDS,
  MAX_SEARCH_KEYWORD_CHARS,
  countThemeDocumentChars,
} from "../constants/themeDocuments.js";

/** 資料の段落 */
export interface DocumentParagraph {
  /** 段落番号（0 から数える） */
  index: number;
  /** 段落の本文（前後の空白を除いたもの） */
  text: string;
}

/** 資料の見出し */
export interface DocumentHeading {
  /** 見出しのある段落の番号 */
  paragraphIndex: number;
  /** 階層（1 が最も浅い） */
  level: number;
  /** 見出しの文（MAX_HEADING_CHARS を超える部分は「…」で省く） */
  text: string;
}

/** 検索・読み取りの対象とする資料 */
export interface SearchableDocument {
  documentId: string;
  fileName: string;
  paragraphs: DocumentParagraph[];
}

/** 検索で一致した箇所 */
export interface DocumentSearchHit {
  documentId: string;
  fileName: string;
  /** 一致した段落の番号 */
  paragraphIndex: number;
  /** 一致したキーワード（呼び出し元が渡した表記のまま） */
  matchedKeywords: string[];
  /** 一致した段落と、その前後1段落ずつの抜粋（段落の順） */
  excerpt: DocumentParagraph[];
}

/** 検索の結果 */
export interface DocumentSearchResult {
  /** 一致した箇所（多く一致した順、同数なら資料の順・段落の順） */
  hits: DocumentSearchHit[];
  /** 上限で切る前の、一致した段落の総数 */
  totalHits: number;
}

/** 段落の範囲の読み取り結果 */
export interface DocumentReadResult {
  documentId: string;
  fileName: string;
  /** 資料の段落の総数（続きを読むかの判断に使う） */
  totalParagraphs: number;
  /** 読んだ段落（段落の順。1つ以上） */
  paragraphs: DocumentParagraph[];
}

/**
 * 検索・読み取りの入力が不正であることを表すエラー
 *
 * 注意: AI がツールに渡した引数の誤りを、呼び出し側が他の失敗と区別して AI に伝えるために使う
 */
export class ThemeDocumentSearchInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ThemeDocumentSearchInputError";
  }
}

/** カタカナ（ァ〜ヶ）の範囲と、ひらがなとの文字コードの差 */
const KATAKANA_START = 0x30a1;
const KATAKANA_END = 0x30f6;
const KATAKANA_TO_HIRAGANA_OFFSET = 0x60;

/**
 * 漢数字・算用数字（全角を含む）で書かれた番号
 *
 * 注意: 「第一章」「第1章」「第１章」のどれも見出しとして扱うため
 */
const HEADING_NUMBER = "[0-9０-９〇一二三四五六七八九十百千]+";

/**
 * 「第◯◯」の見出しの単位と階層
 *
 * 注意: 単位の直後が空白・括弧・行末の場合だけ見出しとする。
 *       「第1章で述べたとおり」のように、文の途中で触れているだけの行を除くため
 */
const NUMBERED_HEADING_LEVELS: Record<string, number> = {
  編: 1,
  部: 1,
  章: 2,
  節: 3,
  条: 4,
};
const NUMBERED_HEADING_PATTERN = new RegExp(
  `^第${HEADING_NUMBER}(編|部|章|節|条)(?:[\\s（(]|$)`
);

/** Markdown の見出し（「# 見出し」）。# の数を階層とする */
const MARKDOWN_HEADING_PATTERN = /^(#{1,6})\s+(.+)$/;

/**
 * 文字列をコードポイント単位で、指定した文字数ごとに分ける
 *
 * 注意: 絵文字などのサロゲートペアを途中で切らないため、Array.from で分ける
 */
const chunkByCodePoints = (text: string, size: number): string[] => {
  const codePoints = Array.from(text);
  const chunks: string[] = [];
  for (let start = 0; start < codePoints.length; start += size) {
    chunks.push(codePoints.slice(start, start + size).join(""));
  }
  return chunks;
};

/**
 * 資料の本文を段落に分ける
 *
 * 仕様: 改行ごとに分け、前後の空白を除き、空の行は数えない。
 *       MAX_PARAGRAPH_CHARS より長い行は、その文字数ごとに分ける。
 *
 * @param text - 資料の本文
 * @returns 段落の配列（段落番号は 0 から連番）
 */
export const splitIntoParagraphs = (text: string): DocumentParagraph[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .flatMap((line) => chunkByCodePoints(line, MAX_PARAGRAPH_CHARS))
    .map((paragraphText, index) => ({ index, text: paragraphText }));

/**
 * 文字列を検索用に正規化する
 *
 * 仕様: NFKC（全角英数字・半角カタカナをそろえる）→ 小文字 → カタカナをひらがなへ → 空白を除く
 *
 * @param text - 正規化する文字列
 * @returns 正規化した文字列
 */
export const normalizeForSearch = (text: string): string =>
  Array.from(text.normalize("NFKC").toLowerCase())
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code >= KATAKANA_START && code <= KATAKANA_END
        ? String.fromCodePoint(code - KATAKANA_TO_HIRAGANA_OFFSET)
        : char;
    })
    .join("")
    .replace(/\s/g, "");

/** 見出しの文が長すぎる場合に、末尾を「…」で省く */
const truncateHeading = (text: string): string => {
  const codePoints = Array.from(text);
  return codePoints.length > MAX_HEADING_CHARS
    ? `${codePoints.slice(0, MAX_HEADING_CHARS).join("")}…`
    : text;
};

/**
 * 段落が見出しなら、その階層と文を返す
 *
 * @returns 見出しでなければ null
 */
const parseHeading = (
  paragraph: DocumentParagraph
): Omit<DocumentHeading, "paragraphIndex"> | null => {
  const markdown = MARKDOWN_HEADING_PATTERN.exec(paragraph.text);
  if (markdown) {
    return { level: markdown[1].length, text: truncateHeading(markdown[2]) };
  }
  const numbered = NUMBERED_HEADING_PATTERN.exec(paragraph.text);
  if (numbered) {
    return {
      level: NUMBERED_HEADING_LEVELS[numbered[1]],
      text: truncateHeading(paragraph.text),
    };
  }
  return null;
};

/**
 * 段落から見出しを検出する
 *
 * @param paragraphs - 資料の段落
 * @returns 見出し（段落の順）
 */
export const detectHeadings = (
  paragraphs: DocumentParagraph[]
): DocumentHeading[] =>
  paragraphs.flatMap((paragraph) => {
    const heading = parseHeading(paragraph);
    return heading ? [{ paragraphIndex: paragraph.index, ...heading }] : [];
  });

/**
 * 見出しから、件数の上限に収まる目次を作る
 *
 * 仕様: 上限を超えるときは、最も深い階層の見出しから外していく。
 *       最も浅い階層だけでも上限を超えるときは、先頭から上限の件数までにする。
 *
 * @param headings - 資料の見出し（段落の順）
 * @param maxEntries - 目次の最大件数
 * @returns 目次（段落の順）
 */
export const buildTableOfContents = (
  headings: DocumentHeading[],
  maxEntries: number
): DocumentHeading[] => {
  let entries = headings;
  while (entries.length > maxEntries) {
    const deepestLevel = Math.max(...entries.map((heading) => heading.level));
    const shallower = entries.filter((heading) => heading.level < deepestLevel);
    if (shallower.length === 0) {
      return entries.slice(0, maxEntries);
    }
    entries = shallower;
  }
  return entries;
};

/** 検索用に正規化したキーワードと、呼び出し元が渡した表記の組 */
interface SearchKeyword {
  original: string;
  normalized: string;
}

/**
 * キーワードを検証し、正規化した形が同じものを1つにまとめる
 *
 * @throws ThemeDocumentSearchInputError キーワードが0件・上限より多い・空白だけ・長すぎる場合
 */
const parseKeywords = (keywords: string[]): SearchKeyword[] => {
  if (keywords.length === 0 || keywords.length > MAX_SEARCH_KEYWORDS) {
    throw new ThemeDocumentSearchInputError(
      `キーワードは1〜${MAX_SEARCH_KEYWORDS}個で指定してください。`
    );
  }
  const parsed = new Map<string, SearchKeyword>();
  for (const keyword of keywords) {
    const original = keyword.trim();
    const normalized = normalizeForSearch(original);
    if (normalized === "") {
      throw new ThemeDocumentSearchInputError(
        "空のキーワードは指定できません。"
      );
    }
    if (countThemeDocumentChars(original) > MAX_SEARCH_KEYWORD_CHARS) {
      throw new ThemeDocumentSearchInputError(
        `キーワードは${MAX_SEARCH_KEYWORD_CHARS}文字以内で指定してください。`
      );
    }
    if (!parsed.has(normalized)) {
      parsed.set(normalized, { original, normalized });
    }
  }
  return [...parsed.values()];
};

/**
 * 資料から、キーワードのどれかを含む段落を探す
 *
 * 仕様: 一致したキーワードの数が多い段落を先に並べる。同数なら、渡された資料の順・段落の順にする。
 *       抜粋には、一致した段落の前後1段落ずつを含める（前後の文脈で条件や例外を読み違えないため）。
 *
 * @param documents - 検索する資料（並び順を同数のときの順位に使う）
 * @param keywords - キーワード（1〜MAX_SEARCH_KEYWORDS 個）
 * @param options.maxHits - 返す一致の最大件数（既定は DEFAULT_MAX_SEARCH_HITS）
 * @returns 一致した箇所と総数。一致がなければ空の結果
 * @throws ThemeDocumentSearchInputError キーワードが不正な場合
 */
export const searchDocuments = (
  documents: SearchableDocument[],
  keywords: string[],
  { maxHits = DEFAULT_MAX_SEARCH_HITS }: { maxHits?: number } = {}
): DocumentSearchResult => {
  const parsedKeywords = parseKeywords(keywords);

  const hits = documents.flatMap((document) => {
    const normalizedParagraphs = document.paragraphs.map((paragraph) =>
      normalizeForSearch(paragraph.text)
    );
    return document.paragraphs.flatMap((paragraph, position) => {
      const normalizedParagraph = normalizedParagraphs[position];
      const normalizedNext = normalizedParagraphs[position + 1] ?? "";
      // 段落の境界（PDF の行の折り返し・長い行を分けた箇所）をまたぐキーワードも見つけるため、
      // 次の段落の先頭を「キーワードの長さ - 1」文字だけつないで探す。
      // つなぐ部分はキーワードより短いので、見つかった一致は必ずこの段落の中で始まっている
      const matched = parsedKeywords.filter((keyword) =>
        (
          normalizedParagraph +
          normalizedNext.slice(0, keyword.normalized.length - 1)
        ).includes(keyword.normalized)
      );
      if (matched.length === 0) {
        return [];
      }
      const excerpt = document.paragraphs.slice(
        Math.max(0, paragraph.index - 1),
        paragraph.index + 2
      );
      return [
        {
          documentId: document.documentId,
          fileName: document.fileName,
          paragraphIndex: paragraph.index,
          matchedKeywords: matched.map((keyword) => keyword.original),
          excerpt,
        },
      ];
    });
  });

  // Array.prototype.sort は安定なので、同数のときは資料の順・段落の順が保たれる
  const ranked = [...hits].sort(
    (a, b) => b.matchedKeywords.length - a.matchedKeywords.length
  );
  return { hits: ranked.slice(0, maxHits), totalHits: hits.length };
};

/**
 * 資料の指定した段落から、文字数の上限を超えない範囲で続けて読む
 *
 * 仕様: 最初の段落は、上限より長くても必ず読む（何も返さないことを避けるため）。
 *       2つ目以降の段落は、足しても段落の文字数の合計が上限以内の場合だけ読む。
 *
 * @param document - 読む資料
 * @param fromParagraphIndex - 読み始める段落の番号
 * @param maxChars - 読む文字数の上限（段落の本文の文字数の合計。区切りの改行は数えない）
 * @returns 読んだ段落と、資料の段落の総数
 * @throws ThemeDocumentSearchInputError 段落の番号が整数でない・範囲外の場合
 */
export const readDocumentParagraphs = (
  document: SearchableDocument,
  fromParagraphIndex: number,
  maxChars: number
): DocumentReadResult => {
  const { paragraphs } = document;
  if (
    !Number.isInteger(fromParagraphIndex) ||
    fromParagraphIndex < 0 ||
    fromParagraphIndex >= paragraphs.length
  ) {
    throw new ThemeDocumentSearchInputError(
      `段落の番号は0〜${paragraphs.length - 1}の整数で指定してください。`
    );
  }

  const read = [paragraphs[fromParagraphIndex]];
  let usedChars = countThemeDocumentChars(read[0].text);
  for (const paragraph of paragraphs.slice(fromParagraphIndex + 1)) {
    const paragraphChars = countThemeDocumentChars(paragraph.text);
    if (usedChars + paragraphChars > maxChars) {
      break;
    }
    read.push(paragraph);
    usedChars += paragraphChars;
  }

  return {
    documentId: document.documentId,
    fileName: document.fileName,
    totalParagraphs: paragraphs.length,
    paragraphs: read,
  };
};
