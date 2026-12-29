/**
 * IllustrationSummaryContent（イラスト要約の中身）のテスト
 *
 * 目的: イラスト要約の値（LLM の返事、または取り込んだファイルの値）は信頼できない。
 *       論点のページを開いた人のブラウザが、値に書かれた外部のサーバーへ要求を出さないことを守る。
 *       - HTML は、先頭に CSP の meta を入れた文書に直してから iframe に入れること
 *       - 枠の中のリンクを押せないこと（sandbox も CSP も、押されたリンクによる枠の中の遷移を止めないため）
 *       - HTML の形でない値は、埋め込みの画像とこのサイトの /uploads/ の下だけを画像として出すこと
 *       - 大文字のタグで書かれた HTML も、iframe で表示すること
 * 前提: jsdom は CSP も sandbox も実行しない。ここで確かめるのは、iframe と img に渡す値だけ。
 *       CSP が外部への要求を実際に止めることは、ブラウザで確かめる。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VISUAL_REPORT_CSP } from "../../lib/visualReportDocument";
import IllustrationSummaryContent from "./IllustrationSummaryContent";

const GOOGLE_FONTS_IMPORT =
  "@import url('https://fonts.googleapis.com/css2?family=Zen+Maru+Gothic&display=swap');";

describe("イラスト要約の中身", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  /** イラスト要約を表示し、iframe に渡した文書を解釈して返す */
  function renderAndParseSrcDoc(visualReport: string): {
    iframe: HTMLIFrameElement;
    srcDoc: string;
    parsed: Document;
  } {
    act(() => {
      root.render(<IllustrationSummaryContent visualReport={visualReport} />);
    });
    const iframe = container.querySelector("iframe");
    if (!iframe) {
      throw new Error("iframe が表示されていません");
    }
    const srcDoc = iframe.getAttribute("srcdoc") ?? "";
    return {
      iframe,
      srcDoc,
      parsed: new DOMParser().parseFromString(srcDoc, "text/html"),
    };
  }

  describe("HTML の値", () => {
    it.each([
      [
        "head に外部の CSS を読む style がある HTML",
        '<!DOCTYPE html><html><head><style>@import url("https://tracker.example/s.css");</style><title>絵</title></head><body>会議を短くする</body></html>',
      ],
      [
        // <head> のタグの直後に meta を足す作りだと、meta は body に入り、CSP が効かない
        "head より前に画像がある HTML",
        '<!DOCTYPE html><html><img src="https://tracker.example/p.png"><head><title>絵</title></head><body>会議を短くする</body></html>',
      ],
    ])(
      "%s でも、CSP の meta が head の先頭に入ること（meta の CSP は、それより前の要素に効かない）",
      (_label, html) => {
        const { srcDoc, parsed } = renderAndParseSrcDoc(html);

        const first = parsed.head.firstElementChild;
        expect(first?.getAttribute("http-equiv")).toBe(
          "Content-Security-Policy"
        );
        expect(first?.getAttribute("content")).toBe(VISUAL_REPORT_CSP);
        // 文書の中で、CSP の meta より前にある要素は html と head だけ
        expect(
          srcDoc.startsWith(
            '<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy"'
          )
        ).toBe(true);
        expect(parsed.body.textContent).toContain("会議を短くする");
      }
    );

    it("CSP は、外部への読み込みを Google Fonts だけに限ること", () => {
      expect(VISUAL_REPORT_CSP.split("; ")).toEqual([
        "default-src 'none'",
        "style-src 'unsafe-inline' https://fonts.googleapis.com",
        "font-src https://fonts.gstatic.com",
        "img-src data:",
        "base-uri 'none'",
        "form-action 'none'",
      ]);
    });

    it("iframe は、スクリプトを許さず、リファラーを送らないこと", () => {
      const { iframe, parsed } = renderAndParseSrcDoc(
        '<!DOCTYPE html><html><head><meta name="Referrer" content="unsafe-url"></head><body><img referrerpolicy="unsafe-url" src="data:image/png;base64,AAAA"></body></html>'
      );

      expect(iframe.getAttribute("sandbox")).toBe("allow-same-origin");
      expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
      // 中身が持ち込んだリファラーの指定は外し、送らない指定だけを残す
      const referrers = Array.from(parsed.querySelectorAll("meta")).filter(
        (meta) => meta.getAttribute("name")?.toLowerCase() === "referrer"
      );
      expect(referrers.map((meta) => meta.getAttribute("content"))).toEqual([
        "no-referrer",
      ]);
      expect(parsed.querySelector("[referrerpolicy]")).toBeNull();
    });

    it("リンクは押せないこと（href を外し、文字は残す）", () => {
      const { parsed } = renderAndParseSrcDoc(
        [
          "<!DOCTYPE html><html><body>",
          '<a href="https://evil.example/login" target="_self">詳しくはこちら</a>',
          '<map name="m"><area href="https://evil.example/area" shape="rect" coords="0,0,9,9"></map>',
          '<svg><a href="https://evil.example/svg" xlink:href="https://evil.example/xlink"><text>図</text></a></svg>',
          '<math><mi href="https://evil.example/math">x</mi></math>',
          // DOMParser では中身が木に入らず、iframe では表示される書き方
          '<div><template shadowrootmode="open"><a href="https://evil.example/shadow">影</a></template></div>',
          "</body></html>",
        ].join("")
      );

      expect(parsed.body.textContent).toContain("詳しくはこちら");
      expect(parsed.querySelectorAll("a")).toHaveLength(2);
      expect(parsed.documentElement.outerHTML).not.toContain("evil.example");
    });

    it("CSP が止めない読み込み（preconnect など）と、中身が持ち込んだ meta http-equiv・base を外すこと", () => {
      const { parsed } = renderAndParseSrcDoc(
        [
          "<!DOCTYPE html><html><head>",
          '<base href="https://evil.example/">',
          '<meta http-equiv="refresh" content="0;url=https://evil.example/landing">',
          '<meta http-equiv="x-dns-prefetch-control" content="on">',
          '<link rel="preconnect" href="https://tracker.example">',
          '<link rel="dns-prefetch" href="//tracker.example">',
          '<link rel="stylesheet" href="https://tracker.example/s.css">',
          "</head><body>絵</body></html>",
        ].join("")
      );

      expect(parsed.querySelector("base, link")).toBeNull();
      expect(
        Array.from(parsed.querySelectorAll("meta[http-equiv]")).map((meta) =>
          meta.getAttribute("http-equiv")
        )
      ).toEqual(["Content-Security-Policy"]);
    });

    it("既定のプロンプトが指示する Google Fonts の読み込みと、中身の style は残すこと", () => {
      const { parsed } = renderAndParseSrcDoc(
        [
          '<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">',
          '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Zen+Maru+Gothic&display=swap">',
          `<style>${GOOGLE_FONTS_IMPORT} body { color: #334155; }</style>`,
          '</head><body><p style="color: #1e40af">会議を短くする</p></body></html>',
        ].join("")
      );

      expect(parsed.documentElement.getAttribute("lang")).toBe("ja");
      expect(parsed.querySelector("link")?.getAttribute("href")).toBe(
        "https://fonts.googleapis.com/css2?family=Zen+Maru+Gothic&display=swap"
      );
      expect(parsed.querySelector("style")?.textContent).toContain(
        GOOGLE_FONTS_IMPORT
      );
      expect(parsed.querySelector("p")?.getAttribute("style")).toBe(
        "color: #1e40af"
      );
    });

    it("doctype が小文字で html が大文字の HTML も、iframe で表示すること", () => {
      const { parsed } = renderAndParseSrcDoc(
        "<!doctype html><HTML><BODY>会議を短くする</BODY></HTML>"
      );

      expect(container.querySelector("img")).toBeNull();
      expect(parsed.body.textContent).toBe("会議を短くする");
    });

    it("doctype の無い HTML には、doctype を足さないこと（表示のモードを変えない）", () => {
      const { srcDoc } = renderAndParseSrcDoc(
        "<html><body>会議を短くする</body></html>"
      );

      expect(srcDoc.startsWith("<html><head><meta http-equiv=")).toBe(true);
    });
  });

  describe("HTML の形でない値", () => {
    it.each([
      ["外部の URL", "https://tracker.example/p.png?q=1"],
      ["scheme を省いた外部の URL", "//tracker.example/p.png"],
      ["/uploads/ の外を指すパス", "/uploads/../api/themes"],
      [
        "バックスラッシュで外部を指すパス",
        "/uploads/..\\..\\\\tracker.example/p.png",
      ],
      ["このサイトの、/uploads/ でないパス", "/api/themes"],
      ["画像でない data: の URL", "data:text/html,<p>x</p>"],
      ["文", "会議を短くする"],
    ])(
      "%s は、画像として読み込まず、表示できないと伝えること",
      (_label, value) => {
        act(() => {
          root.render(<IllustrationSummaryContent visualReport={value} />);
        });

        expect(container.querySelector("img")).toBeNull();
        expect(container.querySelector("iframe")).toBeNull();
        expect(container.textContent).toContain(
          "このイラスト要約は表示できません"
        );
      }
    );

    it.each([
      ["埋め込みの画像", "data:image/png;base64,iVBORw0KGgo="],
      ["このサイトの /uploads/ の下の画像", "/uploads/reports/visual.png"],
    ])("%s は、img で表示すること", (_label, value) => {
      act(() => {
        root.render(<IllustrationSummaryContent visualReport={value} />);
      });

      expect(container.querySelector("img")?.getAttribute("src")).toBe(value);
    });
  });

  it("値が無いときは、まだ生成されていないと伝えること", () => {
    act(() => {
      root.render(
        <IllustrationSummaryContent visualReport={null} questionDetail={{}} />
      );
    });

    expect(container.querySelector("iframe, img")).toBeNull();
    expect(container.textContent).toContain(
      "イラスト画像はまだ生成されていません"
    );
  });
});
