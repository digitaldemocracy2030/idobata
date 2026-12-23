/**
 * 参考資料のテキスト抽出のテスト（issue #200）
 *
 * 目的: テーマに添付する参考資料（PDF・docx・txt・md）から、チャットAIに渡すテキストを取り出せることを確かめる。
 *       テキストを取り出せない資料（スキャンPDF・UTF-8 以外のテキスト・非対応形式）は、
 *       空のテキストとして登録せず、理由の分かるエラーにする（Fail-Fast）。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  detectThemeDocumentFileType,
  extractThemeDocumentText,
} from "../services/themeDocumentTextExtractor.js";

const fixturesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "themeDocuments"
);

/**
 * 文字を含まない1ページだけの PDF を作る（スキャンPDFのように、テキストを取り出せない資料の代わり）
 *
 * 注意: xref の位置は厳密でなくても pdf.js が修復して読む
 */
const buildBlankPdf = (): Buffer =>
  Buffer.from(
    [
      "%PDF-1.4",
      "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
      "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
      "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj",
      "trailer << /Root 1 0 R >>",
      "%%EOF",
    ].join("\n")
  );

describe("detectThemeDocumentFileType", () => {
  it("拡張子から資料の形式を判定する（大文字の拡張子も受け付ける）", () => {
    expect(detectThemeDocumentFileType("社内規程.pdf")).toBe("pdf");
    expect(detectThemeDocumentFileType("議事録.DOCX")).toBe("docx");
    expect(detectThemeDocumentFileType("メモ.txt")).toBe("txt");
    expect(detectThemeDocumentFileType("経緯.md")).toBe("md");
  });

  it("対応していない形式は null を返す", () => {
    expect(detectThemeDocumentFileType("予算表.xlsx")).toBeNull();
    expect(detectThemeDocumentFileType("拡張子なし")).toBeNull();
  });
});

describe("extractThemeDocumentText", () => {
  it("PDF から日本語のテキストを取り出す", async () => {
    const result = await extractThemeDocumentText(
      "社内規程.pdf",
      readFileSync(join(fixturesDir, "社内規程.pdf"))
    );

    const extracted = result._unsafeUnwrap();
    expect(extracted.fileType).toBe("pdf");
    expect(extracted.text).toContain("在宅勤務は週2日まで認められています。");
  });

  it("docx から日本語のテキストを取り出す", async () => {
    const result = await extractThemeDocumentText(
      "社内規程.docx",
      readFileSync(join(fixturesDir, "社内規程.docx"))
    );

    const extracted = result._unsafeUnwrap();
    expect(extracted.fileType).toBe("docx");
    expect(extracted.text).toContain("在宅勤務は週2日まで認められています。");
  });

  it("UTF-8 のテキストファイルは、改行を LF にそろえ、前後の空白を除いて返す", async () => {
    const result = await extractThemeDocumentText(
      "経緯.md",
      Buffer.from(
        "\r\n# 経緯\r\n昨年度は予算の都合で見送られました。\r\n\r\n",
        "utf8"
      )
    );

    expect(result._unsafeUnwrap()).toEqual({
      fileType: "md",
      text: "# 経緯\n昨年度は予算の都合で見送られました。",
    });
  });

  it("UTF-8 として読めないテキストファイルは INVALID_ENCODING のエラーにする", async () => {
    // Shift_JIS の「あ」（0x82 0xA0）は UTF-8 として不正なバイト列になる
    const result = await extractThemeDocumentText(
      "メモ.txt",
      Buffer.from([0x82, 0xa0])
    );

    expect(result._unsafeUnwrapErr().code).toBe("INVALID_ENCODING");
  });

  it("テキストを取り出せない PDF は EMPTY_TEXT のエラーにする（空の資料として登録しない）", async () => {
    const result = await extractThemeDocumentText(
      "スキャン.pdf",
      buildBlankPdf()
    );

    expect(result._unsafeUnwrapErr().code).toBe("EMPTY_TEXT");
  });

  it("壊れた docx は PARSE_FAILED のエラーにする", async () => {
    const result = await extractThemeDocumentText(
      "壊れた資料.docx",
      Buffer.from("これは docx ではありません", "utf8")
    );

    expect(result._unsafeUnwrapErr().code).toBe("PARSE_FAILED");
  });

  it("対応していない形式は UNSUPPORTED_TYPE のエラーにする", async () => {
    const result = await extractThemeDocumentText(
      "予算表.xlsx",
      Buffer.from("dummy", "utf8")
    );

    expect(result._unsafeUnwrapErr().code).toBe("UNSUPPORTED_TYPE");
  });
});
