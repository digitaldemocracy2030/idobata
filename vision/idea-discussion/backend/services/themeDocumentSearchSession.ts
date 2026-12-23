/**
 * 参考資料の検索方式のセッション（issue #273）
 *
 * 目的: 合計文字数が多いテーマで、チャットAIの1ターン分の「資料の渡し方」をまとめて受け持つ。
 *       - AI に渡すメッセージ（資料の使い方の指示・資料ごとのソースガイドと目次）を作る
 *       - AI に持たせる「資料を検索する」「資料を読む」ツールを定義し、実行する
 *       - AI の応答を確定するときに、引用のラベルを検証する
 * 仕様: - 資料は渡された順に 1 から資料番号を振り、箇所を [資料N-段落M] のラベルで指す
 *       - 目次のラベルは読み始める場所の案内であり、引用としては認めない
 *       - ツールの結果に載せた段落のラベルだけを、そのターンの引用として認める。
 *         それ以外のラベルは応答から取り除く（AI が読んでいない箇所を根拠のように見せないため）
 * 注意: セッションは1ターンごとに作る（認める引用は、そのターンでツールが返した段落に限るため）。
 *       ツールの引数は AI が作った値なので、ここで検証する。不正なら例外にせず、誤りを説明する文を返す。
 *       ツールの結果は会話履歴に保存しない（資料の本文が意見の抽出に混ざらないようにするため。呼び出し元の責務）。
 */
import {
  REFERENCE_DOCUMENTS_INSTRUCTION,
  REFERENCE_DOCUMENTS_SEARCH_INSTRUCTION,
} from "../constants/defaultPrompts.js";
import {
  MAX_READ_CHARS,
  MAX_SEARCH_KEYWORDS,
  MAX_TABLE_OF_CONTENTS_ENTRIES,
} from "../constants/themeDocuments.js";
import type {
  IChatMessageReferenceCitation,
  ThemeDocumentSourceGuide,
} from "../types/index.js";
import type { LLMTool } from "./llmService.js";
import {
  type DocumentParagraph,
  type SearchableDocument,
  ThemeDocumentSearchInputError,
  buildTableOfContents,
  detectHeadings,
  readDocumentParagraphs,
  searchDocuments,
  splitIntoParagraphs,
} from "./themeDocumentSearch.js";

/** 検索方式で扱う資料 */
export interface SearchModeDocument {
  documentId: string;
  fileName: string;
  text: string;
  /** 本文の版。引用がどの本文に対するものかを記録するために使う */
  textRevision: number;
  /** 参加者に公開済みのソースガイド。公開していなければ null */
  sourceGuide: ThemeDocumentSourceGuide | null;
}

/** 1ターン分の検索方式のセッション */
export interface ReferenceDocumentSearchSession {
  /** AI に渡すシステムメッセージの本文 */
  message: string;
  /** AI に持たせるツール */
  tools: LLMTool[];
  /** ツールを実行し、AI に返す結果の文を返す（引数が不正でも例外にしない） */
  executeTool: (name: string, args: unknown) => string;
  /** AI の応答から、認めない引用のラベルを取り除き、認めた引用を返す */
  finalizeAnswer: (answer: string) => {
    content: string;
    citations: IChatMessageReferenceCitation[];
  };
}

/** 資料番号を振り、段落に分けた資料 */
interface NumberedDocument extends SearchableDocument {
  number: number;
  textRevision: number;
  sourceGuide: ThemeDocumentSourceGuide | null;
}

const SEARCH_TOOL_NAME = "search_reference_documents";
const READ_TOOL_NAME = "read_reference_document";

const TOOLS: LLMTool[] = [
  {
    name: SEARCH_TOOL_NAME,
    description: `参考資料の本文を、キーワードの部分一致で検索します。どれかのキーワードを含む段落を、多く一致した順に、前後の段落と一緒に返します。同じ意味の別の言い方や表記の違いも、キーワードに加えてください（最大${MAX_SEARCH_KEYWORDS}個）。`,
    parameters: {
      type: "object",
      properties: {
        keywords: {
          type: "array",
          items: { type: "string" },
          description: "検索するキーワード（短い語句）",
        },
      },
      required: ["keywords"],
      additionalProperties: false,
    },
  },
  {
    name: READ_TOOL_NAME,
    description: `参考資料の本文を、指定した段落から続けて読みます（最大${MAX_READ_CHARS}字）。目次や検索結果のラベル [資料N-段落M] の N と M を指定してください。`,
    parameters: {
      type: "object",
      properties: {
        documentNumber: {
          type: "integer",
          description: "資料番号（ラベルの「資料N」の N）",
        },
        fromParagraph: {
          type: "integer",
          description: "読み始める段落番号（ラベルの「段落M」の M）",
        },
      },
      required: ["documentNumber", "fromParagraph"],
      additionalProperties: false,
    },
  },
];

/** 応答の中の [資料N-段落M] のラベル */
const LABEL_IN_ANSWER_PATTERN = /\[(資料\d+-段落\d+)\]/g;

/** 資料番号と段落番号から、ラベル（角括弧なし）を作る */
const toLabel = (documentNumber: number, paragraphIndex: number): string =>
  `資料${documentNumber}-段落${paragraphIndex}`;

/** 値が文字列をキーとするオブジェクトかを判定する */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** 資料1件分の、ソースガイドと目次のブロックを作る */
const formatDocumentOverview = (document: NumberedDocument): string => {
  const lines = [
    `<参考資料 資料番号="${document.number}" 資料名="${document.fileName}" 段落数="${document.paragraphs.length}">`,
  ];
  if (document.sourceGuide) {
    lines.push(
      "<ソースガイド>",
      `要約: ${document.sourceGuide.summary}`,
      `主なトピック: ${document.sourceGuide.topics.join("、")}`,
      "</ソースガイド>"
    );
  }
  const tableOfContents = buildTableOfContents(
    detectHeadings(document.paragraphs),
    MAX_TABLE_OF_CONTENTS_ENTRIES
  );
  lines.push(
    "<目次>",
    ...(tableOfContents.length > 0
      ? tableOfContents.map(
          (heading) =>
            `[${toLabel(document.number, heading.paragraphIndex)}] ${heading.text}`
        )
      : ["見出しは見つかりませんでした。本文は検索してください。"]),
    "</目次>",
    "</参考資料>"
  );
  return lines.join("\n");
};

/**
 * 検索方式のセッションを作る
 *
 * @param documents - テーマの参考資料（資料番号を振る順に並べる）
 * @returns 1ターン分のセッション
 */
export const createReferenceDocumentSearchSession = (
  documents: SearchModeDocument[]
): ReferenceDocumentSearchSession => {
  const numberedDocuments: NumberedDocument[] = documents.map(
    (document, position) => ({
      number: position + 1,
      documentId: document.documentId,
      fileName: document.fileName,
      textRevision: document.textRevision,
      sourceGuide: document.sourceGuide,
      paragraphs: splitIntoParagraphs(document.text),
    })
  );
  // このターンでツールの結果に載せた段落（ラベル → 引用）。これに含まれるラベルだけを引用として認める
  const shownParagraphs = new Map<string, IChatMessageReferenceCitation>();

  /** 段落をラベルつきの行にし、載せた段落として記録する */
  const showParagraphs = (
    document: NumberedDocument,
    paragraphs: DocumentParagraph[]
  ): string[] =>
    paragraphs.map((paragraph) => {
      const label = toLabel(document.number, paragraph.index);
      shownParagraphs.set(label, {
        label,
        documentId: document.documentId,
        fileName: document.fileName,
        textRevision: document.textRevision,
        paragraphIndex: paragraph.index,
      });
      return `[${label}] ${paragraph.text}`;
    });

  /** 資料IDから資料を引く（検索結果は資料IDで返るため） */
  const documentById = new Map(
    numberedDocuments.map((document) => [document.documentId, document])
  );

  const runSearch = (args: unknown): string => {
    if (
      !isRecord(args) ||
      !Array.isArray(args.keywords) ||
      !args.keywords.every((keyword) => typeof keyword === "string")
    ) {
      return "keywords には、キーワードの文字列の配列を指定してください。";
    }
    const keywords: string[] = args.keywords;
    const result = searchDocuments(numberedDocuments, keywords);
    const keywordList = keywords.map((keyword) => `「${keyword}」`).join("");
    if (result.totalHits === 0) {
      return `キーワード${keywordList}に一致する箇所は見つかりませんでした。同じ意味の別の言い方や表記の違いでも探せます。見つからないことを、資料に書かれていないことと同じには扱わないでください。`;
    }
    const lines = [
      `キーワード${keywordList}で、${result.totalHits}件の箇所が見つかりました。`,
    ];
    if (result.totalHits > result.hits.length) {
      lines.push(
        `多く一致した上位${result.hits.length}件だけを示します。キーワードを絞ると、ほかの箇所も探せます。`
      );
    }
    for (const hit of result.hits) {
      // 検索結果の資料IDは、渡した資料のどれかなので必ず見つかる
      const document = documentById.get(hit.documentId);
      if (!document) {
        throw new Error(`検索結果の資料が見つかりません: ${hit.documentId}`);
      }
      lines.push(
        `--- 資料${document.number}「${document.fileName}」`,
        ...showParagraphs(document, hit.excerpt)
      );
    }
    return lines.join("\n");
  };

  const runRead = (args: unknown): string => {
    if (
      !isRecord(args) ||
      typeof args.documentNumber !== "number" ||
      typeof args.fromParagraph !== "number"
    ) {
      return "documentNumber（資料番号）と fromParagraph（段落番号）を整数で指定してください。";
    }
    const document = numberedDocuments.find(
      (candidate) => candidate.number === args.documentNumber
    );
    if (!document) {
      return `資料番号は1〜${numberedDocuments.length}で指定してください。`;
    }
    const result = readDocumentParagraphs(
      document,
      args.fromParagraph,
      MAX_READ_CHARS
    );
    const first = result.paragraphs[0].index;
    const last = result.paragraphs[result.paragraphs.length - 1].index;
    const lines = [
      `資料${document.number}「${document.fileName}」（全${result.totalParagraphs}段落）の段落${first}〜${last}を読みました。`,
      ...showParagraphs(document, result.paragraphs),
    ];
    if (last < result.totalParagraphs - 1) {
      lines.push(`続きは段落${last + 1}から読めます。`);
    }
    return lines.join("\n");
  };

  const executeTool = (name: string, args: unknown): string => {
    try {
      switch (name) {
        case SEARCH_TOOL_NAME:
          return runSearch(args);
        case READ_TOOL_NAME:
          return runRead(args);
        default:
          return `「${name}」というツールはありません。${SEARCH_TOOL_NAME} か ${READ_TOOL_NAME} を使ってください。`;
      }
    } catch (error) {
      // 引数の誤り（キーワードが空・段落番号が範囲外など）は、AI が直せるよう説明を返す。それ以外の失敗は投げ直す
      if (error instanceof ThemeDocumentSearchInputError) {
        return error.message;
      }
      throw error;
    }
  };

  const finalizeAnswer = (answer: string) => {
    const citations = new Map<string, IChatMessageReferenceCitation>();
    const content = answer.replace(
      LABEL_IN_ANSWER_PATTERN,
      (whole, label: string) => {
        const citation = shownParagraphs.get(label);
        if (!citation) {
          return "";
        }
        citations.set(label, citation);
        return whole;
      }
    );
    return { content, citations: [...citations.values()] };
  };

  const message = [
    REFERENCE_DOCUMENTS_INSTRUCTION,
    REFERENCE_DOCUMENTS_SEARCH_INSTRUCTION,
    ...numberedDocuments.map(formatDocumentOverview),
  ].join("\n\n");

  return { message, tools: TOOLS, executeTool, finalizeAnswer };
};
