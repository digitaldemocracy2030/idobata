/**
 * レポートの Markdown（issue #217）のテスト
 *
 * 目的: 画面と同じ順番と内容で Markdown になること、本文の記号や改行で形が崩れないこと、
 *       取り下げた論点では取り下げの理由が必ず入ることを検証する。
 */
import { describe, expect, it } from "vitest";
import {
  buildDebateMarkdown,
  buildOpinionListMarkdown,
  buildOpinionMarkdown,
} from "./reportMarkdown";

const source = {
  themeTitle: "働き方を見直す",
  question: "どうすれば会議の時間を短くできるだろうか？",
  url: "https://idobata.example.org/themes/t1/questions/q1",
};

describe("論点まとめの Markdown", () => {
  it("画面と同じ順番で、設問・テーマ・URL とともに書くこと", () => {
    expect(
      buildDebateMarkdown(source, {
        axes: [
          {
            title: "会議の長さ",
            options: [
              { label: "30分に区切る", description: "集中して話せる" },
              {
                label: "時間を決めない",
                description: "結論が出るまで話せる",
              },
            ],
          },
        ],
        agreementPoints: ["議題を前日までに共有する", "資料は先に読む"],
        disagreementPoints: ["録画を残すか"],
      })
    ).toBe(`# どうすれば会議の時間を短くできるだろうか？

- テーマ: 働き方を見直す
- 元のページ: <https://idobata.example.org/themes/t1/questions/q1>

## 論点まとめ

### 合意点

- 議題を前日までに共有する
- 資料は先に読む

### 主要な論点と対立軸

#### 会議の長さ

- **30分に区切る**: 集中して話せる
- **時間を決めない**: 結論が出るまで話せる

### そのほかの対立点

- 録画を残すか
`);
  });

  it("中身のない節は、見出しも書かないこと", () => {
    const markdown = buildDebateMarkdown(source, {
      axes: [],
      agreementPoints: ["議題を共有する"],
    });

    expect(markdown).toContain("### 合意点");
    expect(markdown).not.toContain("対立");
  });

  it("選択肢のない対立軸でも、見出しを書くこと", () => {
    expect(
      buildDebateMarkdown(source, { axes: [{ title: "会議の長さ" }] })
    ).toMatch(/#### 会議の長さ\n$/);
  });
});

describe("意見まとめの Markdown", () => {
  it("導入文の後に、課題ごとの見出しと説明を書くこと", () => {
    const markdown = buildOpinionMarkdown(source, {
      introduction: "会議が長いという声が集まりました。",
      issues: [{ title: "準備の不足", description: "議題が当日まで不明。" }],
    });

    expect(markdown).toContain(
      "## 意見まとめ\n\n会議が長いという声が集まりました。\n\n### 準備の不足\n\n議題が当日まで不明。\n"
    );
  });
});

describe("意見一覧の Markdown", () => {
  it("設問・テーマ・URL の後に、課題と対策を件数とともに渡した順で書くこと", () => {
    expect(
      buildOpinionListMarkdown(source, {
        problems: ["会議が長引く", "# 資料が\n[当日](https://example.com)配布"],
        solutions: ["議題を前日までに配る"],
      })
    ).toBe(`# どうすれば会議の時間を短くできるだろうか？

- テーマ: 働き方を見直す
- 元のページ: <https://idobata.example.org/themes/t1/questions/q1>

## 意見一覧

### 課題（2件）

- 会議が長引く
- \\# 資料が \\[当日\\](https://example.com)配布

### 対策（1件）

- 議題を前日までに配る
`);
  });

  it("意見のない種類は、見出しも書かないこと", () => {
    expect(
      buildOpinionListMarkdown(source, { problems: ["長い"], solutions: [] })
    ).not.toContain("対策");
    expect(
      buildOpinionListMarkdown(source, { problems: [], solutions: ["短く"] })
    ).not.toContain("課題");
  });
});

describe("本文の記号と改行", () => {
  /** 導入文だけを入れた Markdown の、導入文の部分を返す */
  const convert = (introduction: string) =>
    buildOpinionMarkdown(source, { introduction }).split(
      "## 意見まとめ\n\n"
    )[1];

  it.each([
    ["# 見出し", "\\# 見出し\n"],
    ["- 箇条書き", "\\- 箇条書き\n"],
    ["2026. 番号", "2026\\. 番号\n"],
    ["*強調* と `code`", "\\*強調\\* と \\`code\\`\n"],
    ["1行目\n\n## 2行目", "1行目 ## 2行目\n"],
    ["C# と 3.5 - 4 は そのまま", "C# と 3.5 - 4 は そのまま\n"],
    ["A &amp; B と &#169;", "A \\&amp; B と \\&#169;\n"],
    ["A & B と R&D; は", "A & B と R\\&D; は\n"],
  ])("%j が、書式として解釈されないこと", (text, expected) => {
    expect(convert(text)).toBe(expected);
  });

  it("本文の中の画像・リンク・HTML が、有効にならないこと", () => {
    const markdown = convert(
      "![x](https://example.com/a.png) <img src=x> [押す](https://example.com)"
    );

    expect(markdown).not.toMatch(/(?<!\\)[[\]<>]/);
  });
});

describe("取り下げた論点", () => {
  const withdrawn = {
    ...source,
    withdrawal: {
      reason: "重複していたため",
      withdrawnAt: "2026-12-24T16:00:00.000Z",
    },
  };
  const notice =
    "> この論点は、2026年12月25日に管理者が取り下げました。理由: 重複していたため";

  it("どのレポートにも、取り下げの日付と理由が入ること", () => {
    expect(buildDebateMarkdown(withdrawn, {})).toContain(notice);
    expect(buildOpinionMarkdown(withdrawn, {})).toContain(notice);
    expect(
      buildOpinionListMarkdown(withdrawn, { problems: [], solutions: [] })
    ).toContain(notice);
  });
});
