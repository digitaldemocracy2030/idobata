/**
 * LLM の応答から HTML の文書を取り出す処理のテスト
 *
 * 目的: 前置き・後書き・コードブロックの囲みが、イラストまとめの画面に出ないことを検証する。
 */
import { describe, expect, it } from "vitest";
import { extractHtmlDocument } from "../utils/extractHtmlDocument.js";

const HTML =
  '<!DOCTYPE html>\n<html lang="ja">\n<body><p>会議を短くする</p></body>\n</html>';

describe("extractHtmlDocument", () => {
  it.each([
    ["HTML だけ", HTML],
    ["コードブロックで囲んだもの", `\`\`\`html\n${HTML}\n\`\`\``],
    ["囲みの後に改行があるもの", `\`\`\`html\n${HTML}\n\`\`\`\n`],
    [
      "前置きと後書きがあるもの",
      `以下がHTMLです。\n\n\`\`\`html\n${HTML}\n\`\`\`\n\nご確認ください。`,
    ],
    ["囲みが無く、前置きがあるもの", `以下がHTMLです。\n${HTML}`],
  ])("%s から、HTML だけを取り出すこと", (_name, completion) => {
    expect(extractHtmlDocument(completion)).toBe(HTML);
  });

  it("DOCTYPE が無くても、大文字のタグでも取り出すこと", () => {
    const html = "<HTML><body>会議</body></HTML>";

    expect(extractHtmlDocument(`結果:\n${html}\n以上です`)).toBe(html);
  });

  it("途中で切れた HTML は、始まりから最後までを残し、前置きは除くこと", () => {
    const cut = "<!DOCTYPE html>\n<html>\n<body><p>会議を短く";

    expect(extractHtmlDocument(`以下です\n\`\`\`html\n${cut}`)).toBe(cut);
  });

  it("</html> を省いた HTML でも、閉じの囲みを残さないこと", () => {
    const html = "<!DOCTYPE html>\n<html>\n<body><p>会議</p></body>";

    expect(extractHtmlDocument(`\`\`\`html\n${html}\n\`\`\`\n`)).toBe(html);
  });

  it("文書の形でない HTML は、囲みだけを除くこと", () => {
    const html = "<div>会議を短くする</div>";

    expect(extractHtmlDocument(`以下です\n\`\`\`html\n${html}\n\`\`\``)).toBe(
      html
    );
    expect(extractHtmlDocument(html)).toBe(html);
  });
});
