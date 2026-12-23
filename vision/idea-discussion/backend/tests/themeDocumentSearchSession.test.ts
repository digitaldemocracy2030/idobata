/**
 * 参考資料の検索方式のセッションのテスト（issue #273）
 *
 * 目的: 合計文字数が多いテーマで、チャットAIに資料の全文ではなく「概要と目次」と「検索・読み取りのツール」を渡し、
 *       AI が実際に読んだ箇所だけを引用として認めることを検証する。
 *       - AI に渡すメッセージ: 資料の使い方の指示・資料番号と資料名・ソースガイド（公開済みのものだけ）・目次。本文は含めない
 *       - ツールの結果: 段落ごとに [資料N-段落M] のラベルを付ける。引数が不正でも例外にせず、誤りを説明する文を返す
 *       - 応答の確定: そのターンでツールが返したラベルだけを引用として残し、それ以外のラベルは応答から取り除く
 *         （AI が読んでいない箇所を根拠のように見せないため）
 */
import { describe, expect, it } from "vitest";
import {
  REFERENCE_DOCUMENTS_INSTRUCTION,
  REFERENCE_DOCUMENTS_SEARCH_INSTRUCTION,
} from "../constants/defaultPrompts.js";
import { createReferenceDocumentSearchSession } from "../services/themeDocumentSearchSession.js";

/** 制度要領を模した資料の本文（段落0〜6） */
const RULEBOOK_TEXT = [
  "第1章　総則",
  "第1条（目的）　この要領は、職員の子育て支援制度について定める。",
  "第2章　育児休業",
  "第2条　職員は、子どもが3歳に達するまで育児休業を取得できる。",
  "ただし、試用期間中の職員は対象外とする。",
  "第3章　テレワーク",
  "第3条　テレワークは週2日までとする。",
].join("\n");

/** 資料番号1: ソースガイドが公開済みの制度要領。資料番号2: ソースガイドのない議事録 */
const createSession = () =>
  createReferenceDocumentSearchSession([
    {
      documentId: "650000000000000000000201",
      fileName: "子育て支援制度要領.pdf",
      text: RULEBOOK_TEXT,
      textRevision: 3,
      sourceGuide: {
        summary: "職員の育児休業とテレワークの制度を定めた要領。",
        topics: ["育児休業の対象と期間", "テレワークの日数"],
      },
    },
    {
      documentId: "650000000000000000000202",
      fileName: "検討会議事録.docx",
      text: "育児休業の延長が議論された。\nテレワークの日数を増やす案は見送られた。",
      textRevision: 0,
      sourceGuide: null,
    },
  ]);

/** 応答に含まれる [資料N-段落M] のラベル */
const LABEL_PATTERN = /\[資料\d+-段落\d+\]/;

describe("AI に渡すメッセージ", () => {
  it("資料の使い方の指示と、検索方式の指示を含める", () => {
    const { message } = createSession();

    expect(message).toContain(REFERENCE_DOCUMENTS_INSTRUCTION);
    expect(message).toContain(REFERENCE_DOCUMENTS_SEARCH_INSTRUCTION);
  });

  it("資料ごとに、資料番号・資料名・公開済みのソースガイド・ラベルつきの目次を含める", () => {
    const { message } = createSession();

    expect(message).toContain('資料番号="1" 資料名="子育て支援制度要領.pdf"');
    expect(message).toContain("職員の育児休業とテレワークの制度を定めた要領。");
    expect(message).toContain("育児休業の対象と期間");
    expect(message).toContain("[資料1-段落2] 第2章　育児休業");
    expect(message).toContain('資料番号="2" 資料名="検討会議事録.docx"');
  });

  it("見出しでない本文は含めない（本文はツールで検索・読み取りさせる）", () => {
    const { message } = createSession();

    expect(message).not.toContain("試用期間中の職員は対象外とする。");
    expect(message).not.toContain("増やす案は見送られた");
  });

  it("検索と読み取りの2つのツールを持たせる", () => {
    const { tools } = createSession();

    expect(tools.map((tool) => tool.name)).toEqual([
      "search_reference_documents",
      "read_reference_document",
    ]);
  });
});

describe("ツールの実行", () => {
  it("検索では、一致した段落と前後の段落を、ラベルと資料名つきで返す", () => {
    const session = createSession();

    const result = session.executeTool("search_reference_documents", {
      keywords: ["試用期間"],
    });

    expect(result).toContain("子育て支援制度要領.pdf");
    expect(result).toContain(
      "[資料1-段落3] 第2条　職員は、子どもが3歳に達するまで育児休業を取得できる。"
    );
    expect(result).toContain(
      "[資料1-段落4] ただし、試用期間中の職員は対象外とする。"
    );
    expect(result).toContain("[資料1-段落5] 第3章　テレワーク");
  });

  it("検索で一致がなければ、ラベルを含まない結果を返す", () => {
    const session = createSession();

    const result = session.executeTool("search_reference_documents", {
      keywords: ["介護休業"],
    });

    expect(result).not.toMatch(LABEL_PATTERN);
  });

  it("読み取りでは、指定した段落から続けて、段落ごとにラベルを付けて返す", () => {
    const session = createSession();

    const result = session.executeTool("read_reference_document", {
      documentNumber: 2,
      fromParagraph: 0,
    });

    expect(result).toContain("検討会議事録.docx");
    expect(result).toContain("[資料2-段落0] 育児休業の延長が議論された。");
    expect(result).toContain(
      "[資料2-段落1] テレワークの日数を増やす案は見送られた。"
    );
  });

  it.each([
    [
      "検索のキーワードが配列でない",
      "search_reference_documents",
      { keywords: "育児休業" },
    ],
    ["検索のキーワードが空", "search_reference_documents", { keywords: [] }],
    [
      "存在しない資料番号を指定した",
      "read_reference_document",
      { documentNumber: 3, fromParagraph: 0 },
    ],
    [
      "範囲外の段落番号を指定した",
      "read_reference_document",
      { documentNumber: 1, fromParagraph: 7 },
    ],
    [
      "整数でない段落番号を指定した",
      "read_reference_document",
      { documentNumber: 1, fromParagraph: 1.5 },
    ],
    [
      "知らないツールを呼んだ",
      "delete_reference_document",
      { documentNumber: 1 },
    ],
  ])(
    "%sときは、例外にせず、ラベルを含まない説明を返す",
    (_case, name, args) => {
      const session = createSession();

      const result = session.executeTool(name, args);

      expect(typeof result).toBe("string");
      expect(result).not.toMatch(LABEL_PATTERN);
    }
  );
});

describe("応答の確定（引用の検証）", () => {
  it("そのターンでツールが返した箇所のラベルだけを引用として残し、資料ID・本文の版・段落番号を記録する", () => {
    const session = createSession();
    session.executeTool("search_reference_documents", {
      keywords: ["試用期間"],
    });

    const { content, citations } = session.finalizeAnswer(
      "試用期間中は対象外です[資料1-段落4]。3歳までです[資料1-段落3][資料1-段落4]。"
    );

    expect(content).toBe(
      "試用期間中は対象外です[資料1-段落4]。3歳までです[資料1-段落3][資料1-段落4]。"
    );
    expect(citations).toEqual([
      {
        label: "資料1-段落4",
        documentId: "650000000000000000000201",
        fileName: "子育て支援制度要領.pdf",
        textRevision: 3,
        paragraphIndex: 4,
      },
      {
        label: "資料1-段落3",
        documentId: "650000000000000000000201",
        fileName: "子育て支援制度要領.pdf",
        textRevision: 3,
        paragraphIndex: 3,
      },
    ]);
  });

  it("ツールが返していない箇所のラベルは、応答から取り除き、引用にしない", () => {
    const session = createSession();
    session.executeTool("search_reference_documents", {
      keywords: ["試用期間"],
    });

    const { content, citations } = session.finalizeAnswer(
      "テレワークは週2日までです[資料1-段落6]。試用期間中は対象外です[資料1-段落4]。"
    );

    expect(content).toBe(
      "テレワークは週2日までです。試用期間中は対象外です[資料1-段落4]。"
    );
    expect(citations.map((citation) => citation.label)).toEqual([
      "資料1-段落4",
    ]);
  });

  it("ツールを使わなかったターンでは、ラベルをすべて取り除き、引用は空にする", () => {
    const session = createSession();

    const { content, citations } = session.finalizeAnswer(
      "週2日までです[資料1-段落6]。"
    );

    expect(content).toBe("週2日までです。");
    expect(citations).toEqual([]);
  });
});
