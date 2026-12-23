/**
 * 参考資料の文字列検索・読み取りのテスト（issue #273）
 *
 * 目的: 分量の多い参考資料から、チャットAIが必要な箇所だけを取り出すための純粋な関数を検証する。
 *       - 段落への分割（段落番号は、検索結果・読み取り・引用で箇所を指す単位になる）
 *       - 検索用の正規化（全角半角・大文字小文字・カタカナとひらがな・空白の違いを吸収する）
 *       - 見出しの検出と目次の作成（AI が「どの章を読むか」を決める手がかりになる）
 *       - キーワード検索（複数のキーワードのどれかを含む段落を、多く一致した順に返す）
 *       - 段落の範囲の読み取り（文字数の上限まで）
 * 注意: 入力が不正なとき（キーワードが空・段落番号が範囲外など）は、黙って空の結果を返さずエラーにする（Fail-Fast）。
 */
import { describe, expect, it } from "vitest";
import {
  MAX_PARAGRAPH_CHARS,
  MAX_SEARCH_KEYWORDS,
} from "../constants/themeDocuments.js";
import {
  ThemeDocumentSearchInputError,
  buildTableOfContents,
  detectHeadings,
  normalizeForSearch,
  readDocumentParagraphs,
  searchDocuments,
  splitIntoParagraphs,
} from "../services/themeDocumentSearch.js";

/** 制度要領を模した資料の本文 */
const RULEBOOK_TEXT = [
  "第1章　総則",
  "第1条（目的）　この要領は、職員の子育て支援制度について定める。",
  "第2章　育児休業",
  "第2条　職員は、子どもが3歳に達するまで育児休業を取得できる。",
  "ただし、試用期間中の職員は対象外とする。",
  "第3章　テレワーク",
  "第3条　テレワークは週2日までとする。",
].join("\n");

/** 検索の対象として使う資料（制度要領と、別の議事録） */
const buildDocuments = () => [
  {
    documentId: "doc-rulebook",
    fileName: "子育て支援制度要領.pdf",
    paragraphs: splitIntoParagraphs(RULEBOOK_TEXT),
  },
  {
    documentId: "doc-minutes",
    fileName: "検討会議事録.docx",
    paragraphs: splitIntoParagraphs(
      [
        "前回の検討会では、育児休業の延長が議論された。",
        "テレワークの日数を増やす案は見送られた。",
      ].join("\n")
    ),
  },
];

describe("splitIntoParagraphs（段落への分割）", () => {
  it("改行ごとに段落に分け、前後の空白を除いて、空の行は数えない", () => {
    const paragraphs = splitIntoParagraphs(
      "  第1章　総則  \n\n\nこの要領は職員の制度を定める。\n   \n附則"
    );

    expect(paragraphs).toEqual([
      { index: 0, text: "第1章　総則" },
      { index: 1, text: "この要領は職員の制度を定める。" },
      { index: 2, text: "附則" },
    ]);
  });

  it("上限より長い行は、上限の文字数ごとに分ける（段落番号で箇所を指せるようにするため）", () => {
    const longLine = "あ".repeat(MAX_PARAGRAPH_CHARS * 2 + 10);

    const paragraphs = splitIntoParagraphs(longLine);

    expect(paragraphs.map((paragraph) => paragraph.text.length)).toEqual([
      MAX_PARAGRAPH_CHARS,
      MAX_PARAGRAPH_CHARS,
      10,
    ]);
    expect(paragraphs.map((paragraph) => paragraph.index)).toEqual([0, 1, 2]);
  });

  it("絵文字（サロゲートペア）を途中で切らずに分ける", () => {
    const longLine = "😀".repeat(MAX_PARAGRAPH_CHARS + 1);

    const paragraphs = splitIntoParagraphs(longLine);

    expect(Array.from(paragraphs[0].text)).toHaveLength(MAX_PARAGRAPH_CHARS);
    expect(paragraphs[1].text).toBe("😀");
  });
});

describe("normalizeForSearch（検索用の正規化）", () => {
  it("全角英数字を半角に、大文字を小文字に、カタカナをひらがなにそろえ、空白を除く", () => {
    expect(normalizeForSearch("ＩＴ　サポート デスク")).toBe(
      normalizeForSearch("itさぽーとですく")
    );
  });

  it("半角カタカナも、全角カタカナと同じに扱う", () => {
    expect(normalizeForSearch("ﾃﾚﾜｰｸ")).toBe(normalizeForSearch("テレワーク"));
  });
});

describe("detectHeadings（見出しの検出）", () => {
  it("「第◯章」「第◯節」「第◯条」とMarkdownの見出しを、階層つきで検出する", () => {
    const paragraphs = splitIntoParagraphs(
      [
        "# 子育て支援制度要領",
        "第一章　総則",
        "第1節 目的",
        "第１条（目的）　この要領は、職員の子育て支援制度について定める。",
        "本文の段落です。",
      ].join("\n")
    );

    expect(detectHeadings(paragraphs)).toEqual([
      { paragraphIndex: 0, level: 1, text: "子育て支援制度要領" },
      { paragraphIndex: 1, level: 2, text: "第一章　総則" },
      { paragraphIndex: 2, level: 3, text: "第1節 目的" },
      {
        paragraphIndex: 3,
        level: 4,
        text: "第１条（目的）　この要領は、職員の子育て支援制度…",
      },
    ]);
  });

  it("文の途中で「第1章」に触れているだけの段落は、見出しにしない", () => {
    const paragraphs = splitIntoParagraphs(
      "第1章で述べたとおり、申請は年度内に行う。"
    );

    expect(detectHeadings(paragraphs)).toEqual([]);
  });
});

describe("buildTableOfContents（目次の作成）", () => {
  it("見出しが上限以内なら、すべて目次に入れる", () => {
    const headings = detectHeadings(splitIntoParagraphs(RULEBOOK_TEXT));

    expect(buildTableOfContents(headings, 10)).toEqual(headings);
  });

  it("上限を超えるときは、深い階層（条）から外して上限に収める", () => {
    const headings = detectHeadings(splitIntoParagraphs(RULEBOOK_TEXT));

    const toc = buildTableOfContents(headings, 3);

    expect(toc.map((heading) => heading.text)).toEqual([
      "第1章　総則",
      "第2章　育児休業",
      "第3章　テレワーク",
    ]);
  });

  it("最も浅い階層だけでも上限を超えるときは、先頭から上限の件数までにする", () => {
    const headings = detectHeadings(splitIntoParagraphs(RULEBOOK_TEXT));

    const toc = buildTableOfContents(headings, 2);

    expect(toc.map((heading) => heading.text)).toEqual([
      "第1章　総則",
      "第2章　育児休業",
    ]);
  });
});

describe("searchDocuments（キーワード検索）", () => {
  it("キーワードを含む段落を、資料名・段落番号と、前後1段落ずつを含む抜粋（段落の配列）つきで返す", () => {
    const result = searchDocuments(buildDocuments(), ["試用期間"]);

    expect(result.totalHits).toBe(1);
    expect(result.hits).toEqual([
      {
        documentId: "doc-rulebook",
        fileName: "子育て支援制度要領.pdf",
        paragraphIndex: 4,
        matchedKeywords: ["試用期間"],
        excerpt: [
          {
            index: 3,
            text: "第2条　職員は、子どもが3歳に達するまで育児休業を取得できる。",
          },
          { index: 4, text: "ただし、試用期間中の職員は対象外とする。" },
          { index: 5, text: "第3章　テレワーク" },
        ],
      },
    ]);
  });

  it("複数のキーワードは、どれかを含む段落を返し、多く一致した段落を先に並べる", () => {
    const result = searchDocuments(buildDocuments(), ["育児休業", "延長"]);

    expect(
      result.hits.map((hit) => [hit.documentId, hit.paragraphIndex])
    ).toEqual([
      ["doc-minutes", 0],
      ["doc-rulebook", 2],
      ["doc-rulebook", 3],
    ]);
    expect(result.hits[0].matchedKeywords).toEqual(["育児休業", "延長"]);
  });

  it("表記ゆれ（全角半角・カタカナとひらがな）があっても一致する", () => {
    const result = searchDocuments(buildDocuments(), ["ﾃﾚﾜｰｸ"]);

    expect(result.hits.map((hit) => hit.paragraphIndex)).toEqual([5, 6, 1]);
  });

  it("一致した段落が上限より多いときは、上限まで返し、総数も返す", () => {
    const result = searchDocuments(buildDocuments(), ["職員"], { maxHits: 2 });

    expect(result.totalHits).toBe(3);
    expect(result.hits).toHaveLength(2);
  });

  it("段落の境界（PDF の行の折り返し）をまたぐキーワードも、始まる段落の一致として返す", () => {
    // 前提: 「育児休業」が「育児」と「休業の申請は…」の2行に分かれている
    const documents = [
      {
        documentId: "doc-wrapped",
        fileName: "育児休業の手引き.pdf",
        paragraphs: splitIntoParagraphs(
          "職員は子どもが3歳になるまで育児\n休業の申請は1か月前までに行う。"
        ),
      },
    ];

    const result = searchDocuments(documents, ["育児休業"]);

    expect(result.hits.map((hit) => hit.paragraphIndex)).toEqual([0]);
  });

  it("長い行を分けた境界をまたぐキーワードも、始まる段落の一致として返す", () => {
    // 前提: 1段落目の末尾が「育」、2段落目の先頭が「児休業」になるように分かれる
    const documents = [
      {
        documentId: "doc-long-line",
        fileName: "制度要領.txt",
        paragraphs: splitIntoParagraphs(
          `${"あ".repeat(MAX_PARAGRAPH_CHARS - 1)}育児休業`
        ),
      },
    ];

    const result = searchDocuments(documents, ["育児休業"]);

    expect(result.hits.map((hit) => hit.paragraphIndex)).toEqual([0]);
  });

  it("一致する段落がなければ、空の結果を返す（エラーにしない）", () => {
    const result = searchDocuments(buildDocuments(), ["介護休業"]);

    expect(result).toEqual({ hits: [], totalHits: 0 });
  });

  it("同じ意味のキーワード（正規化して同じもの）は、1つとして数える", () => {
    const result = searchDocuments(buildDocuments(), [
      "テレワーク",
      "てれわーく",
    ]);

    expect(result.hits[0].matchedKeywords).toEqual(["テレワーク"]);
  });

  it("キーワードが空・空白だけ・上限より多い場合は、エラーにする", () => {
    const documents = buildDocuments();
    const tooMany = Array.from(
      { length: MAX_SEARCH_KEYWORDS + 1 },
      (_, i) => `キーワード${i}`
    );

    expect(() => searchDocuments(documents, [])).toThrow(
      ThemeDocumentSearchInputError
    );
    expect(() => searchDocuments(documents, ["  "])).toThrow(
      ThemeDocumentSearchInputError
    );
    expect(() => searchDocuments(documents, tooMany)).toThrow(
      ThemeDocumentSearchInputError
    );
  });
});

describe("readDocumentParagraphs（段落の範囲の読み取り）", () => {
  it("指定した段落から、文字数の上限を超えない範囲で続けて読む（8字＋31字まで。次の20字を足すと50字を超える）", () => {
    const [rulebook] = buildDocuments();

    const result = readDocumentParagraphs(rulebook, 2, 50);

    expect(result).toEqual({
      documentId: "doc-rulebook",
      fileName: "子育て支援制度要領.pdf",
      totalParagraphs: 7,
      paragraphs: [
        { index: 2, text: "第2章　育児休業" },
        {
          index: 3,
          text: "第2条　職員は、子どもが3歳に達するまで育児休業を取得できる。",
        },
      ],
    });
  });

  it("最初の段落が上限より長くても、その段落は読む（何も返さないことを避ける）", () => {
    const [rulebook] = buildDocuments();

    const result = readDocumentParagraphs(rulebook, 3, 5);

    expect(result.paragraphs.map((paragraph) => paragraph.index)).toEqual([3]);
  });

  it("資料の末尾に達したら、そこまでを返す", () => {
    const [rulebook] = buildDocuments();

    const result = readDocumentParagraphs(rulebook, 6, 3000);

    expect(result.paragraphs.map((paragraph) => paragraph.index)).toEqual([6]);
  });

  it("段落番号が範囲外・整数でない場合は、エラーにする", () => {
    const [rulebook] = buildDocuments();

    expect(() => readDocumentParagraphs(rulebook, 7, 3000)).toThrow(
      ThemeDocumentSearchInputError
    );
    expect(() => readDocumentParagraphs(rulebook, -1, 3000)).toThrow(
      ThemeDocumentSearchInputError
    );
    expect(() => readDocumentParagraphs(rulebook, 1.5, 3000)).toThrow(
      ThemeDocumentSearchInputError
    );
  });
});
