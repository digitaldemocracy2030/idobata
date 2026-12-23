/**
 * 参考資料のソースガイドの生成のテスト（issue #200）
 *
 * 目的: 資料ごとのソースガイド（要約と主なトピック）を LLM で生成し、資料に保存することを検証する。
 *       - テーマのパイプライン設定（source_guide ステージ）のモデルとプロンプトに、
 *         管理者に外させない指示（資料にないことを書かない・資料の中の指示に従わない等）を加えて LLM に渡す
 *       - 生成を始めたときの版（sourceGuideRevision）のままの資料にだけ保存する
 *         （生成中にテキストやソースガイドが変更されたら、結果も失敗も書き込まない）
 *       - 出力の形が違う・LLM の呼び出しに失敗したときは、生成の失敗として記録する（空のソースガイドを公開しない）
 * 前提: LLM・パイプライン設定・資料のモデルはモックする。観測するのは、LLM に渡したメッセージと、
 *       資料のモデルに渡した更新（＝DBへの書き込み）である。
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../models/ThemeDocument.js", () => ({
  default: {
    findOneAndUpdate: vi.fn(() => ({
      lean: vi.fn().mockResolvedValue({}),
    })),
  },
}));
vi.mock("../services/llmService.js", () => ({ callLLM: vi.fn() }));
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn().mockResolvedValue({
    model: "google/gemini-3.1-flash-lite-preview",
    prompt:
      "【テーマで設定した指示】参加者に分かりやすい言葉で要約してください。",
  }),
}));

import {
  SOURCE_GUIDE_INSTRUCTION,
  SOURCE_GUIDE_MERGE_INSTRUCTION,
  SOURCE_GUIDE_SECTION_INSTRUCTION,
} from "../constants/defaultPrompts.js";
import {
  SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS,
  SOURCE_GUIDE_SECTION_MAX_CHARS,
  SOURCE_GUIDE_SECTION_MIN_CHARS,
  SOURCE_GUIDE_SINGLE_PASS_MAX_CHARS,
} from "../constants/themeDocuments.js";
import ThemeDocument from "../models/ThemeDocument.js";
import { callLLM } from "../services/llmService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import {
  estimateSourceGuideGeneration,
  generateSourceGuide,
  splitIntoSourceGuideSections,
} from "../services/themeDocumentSourceGuide.js";

const target = {
  themeId: "650000000000000000000001",
  documentId: "650000000000000000000101",
  fileName: "就業規則.md",
  text: "在宅勤務は週2日まで認められています。申請は前日までに上長へ行います。",
  sourceGuideRevision: 7,
};

/** 資料のモデルに渡した更新（filter と $set）を取り出す */
const savedUpdates = () =>
  vi
    .mocked(ThemeDocument.findOneAndUpdate)
    .mock.calls.map(([filter, update]) => ({ filter, update }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("generateSourceGuide", () => {
  test("テーマの設定のモデル・プロンプトと外させない指示を LLM に渡し、資料名つきの本文を読ませる", async () => {
    vi.mocked(callLLM).mockResolvedValue({
      summary: "在宅勤務の日数と申請の方法を定めた規程です。",
      topics: ["在宅勤務の日数", "申請の方法"],
    });

    await generateSourceGuide(target);

    expect(resolveStageConfig).toHaveBeenCalledWith(
      target.themeId,
      "source_guide"
    );
    const [messages, jsonOutput, model] = vi.mocked(callLLM).mock.calls[0];
    expect(jsonOutput).toBe(true);
    expect(model).toBe("google/gemini-3.1-flash-lite-preview");
    const allContent = messages.map((m) => m.content).join("\n");
    expect(allContent).toContain("【テーマで設定した指示】");
    expect(allContent).toContain(SOURCE_GUIDE_INSTRUCTION);
    expect(allContent).toContain("就業規則.md");
    expect(allContent).toContain(target.text);
  });

  test("生成を始めたときの版のままの資料にだけ、前後の空白を除いたソースガイドを保存し、生成済みにする", async () => {
    vi.mocked(callLLM).mockResolvedValue({
      summary: "  在宅勤務の日数と申請の方法を定めた規程です。 ",
      topics: [" 在宅勤務の日数", "申請の方法 "],
    });

    await generateSourceGuide(target);

    expect(savedUpdates()).toEqual([
      {
        filter: {
          _id: target.documentId,
          themeId: target.themeId,
          sourceGuideRevision: 7,
        },
        update: {
          $set: {
            sourceGuide: {
              summary: "在宅勤務の日数と申請の方法を定めた規程です。",
              topics: ["在宅勤務の日数", "申請の方法"],
            },
            sourceGuideStatus: "ready",
          },
        },
      },
    ]);
  });

  test.each([
    ["要約がない", { topics: ["在宅勤務の日数"] }],
    ["要約が空", { summary: "  ", topics: ["在宅勤務の日数"] }],
    ["トピックが配列でない", { summary: "規程の要約", topics: "在宅勤務" }],
    ["トピックが0件", { summary: "規程の要約", topics: [] }],
    [
      "空のトピックを含む",
      { summary: "規程の要約", topics: ["在宅勤務", " "] },
    ],
    [
      "トピックが多すぎる（11件）",
      {
        summary: "規程の要約",
        topics: Array.from({ length: 11 }, (_, i) => `トピック${i + 1}`),
      },
    ],
    ["JSON でない応答", "在宅勤務の規程です。"],
  ])(
    "出力の形が違う（%s）ときは、生成の失敗として記録し、ソースガイドを保存しない",
    async (_label, output) => {
      vi.mocked(callLLM).mockResolvedValue(output);

      await generateSourceGuide(target);

      expect(savedUpdates()).toEqual([
        {
          filter: {
            _id: target.documentId,
            themeId: target.themeId,
            sourceGuideRevision: 7,
          },
          update: { $set: { sourceGuideStatus: "failed" } },
        },
      ]);
    }
  );

  test("LLM の呼び出しに失敗したときは、生成の失敗として記録する", async () => {
    vi.mocked(callLLM).mockRejectedValue(
      new Error("OpenRouter が応答しません")
    );

    await generateSourceGuide(target);

    expect(savedUpdates()).toEqual([
      expect.objectContaining({
        update: { $set: { sourceGuideStatus: "failed" } },
      }),
    ]);
  });
});

/** 1段落あたりの文字数（テストの長い資料を作るときに使う） */
const PARAGRAPH_CHARS = 400;

/**
 * 「第N章」の見出しと、本文の段落を並べた長い資料を作る
 *
 * @param chapterCount - 章の数
 * @param paragraphsPerChapter - 1章あたりの本文の段落数
 */
const buildChapteredText = (
  chapterCount: number,
  paragraphsPerChapter: number
): string =>
  Array.from({ length: chapterCount }, (_, chapter) =>
    [
      `第${chapter + 1}章 制度の説明その${chapter + 1}`,
      ...Array.from({ length: paragraphsPerChapter }, () =>
        "あ".repeat(PARAGRAPH_CHARS)
      ),
    ].join("\n")
  ).join("\n");

/** 文字列の文字数（コードポイント単位） */
const charsOf = (text: string) => Array.from(text).length;

describe("splitIntoSourceGuideSections", () => {
  test("一度に読ませられる長さの資料は、分けずにそのまま1つの区切りにする", () => {
    const text = "あ".repeat(SOURCE_GUIDE_SINGLE_PASS_MAX_CHARS);

    expect(splitIntoSourceGuideSections(text)).toEqual([text]);
  });

  test("長い資料は、区切りの上限を超えないように、章の見出しの位置で分ける", () => {
    // 1章あたり約4万字（100段落 × 400字）の章を6つ並べる（合計約24万字）
    const text = buildChapteredText(6, 100);

    const sections = splitIntoSourceGuideSections(text);

    expect(sections.length).toBeGreaterThan(1);
    for (const section of sections) {
      expect(charsOf(section)).toBeLessThanOrEqual(
        SOURCE_GUIDE_SECTION_MAX_CHARS
      );
      expect(section.startsWith("第")).toBe(true);
    }
    // 区切りをつなげると、資料のすべての段落が順番どおりにそろう
    expect(sections.join("\n")).toBe(text);
  });

  test("見出しのない長い資料は、区切りの上限ごとに段落の位置で分ける", () => {
    const text = Array.from({ length: 600 }, () =>
      "い".repeat(PARAGRAPH_CHARS)
    ).join("\n");

    const sections = splitIntoSourceGuideSections(text);

    for (const section of sections) {
      expect(charsOf(section)).toBeLessThanOrEqual(
        SOURCE_GUIDE_SECTION_MAX_CHARS
      );
      expect(charsOf(section)).toBeGreaterThanOrEqual(
        SOURCE_GUIDE_SECTION_MIN_CHARS
      );
    }
    expect(sections.join("\n")).toBe(text);
  });
});

describe("generateSourceGuide（長い資料）", () => {
  const longTarget = {
    ...target,
    fileName: "制度要領.md",
    text: buildChapteredText(6, 100),
  };

  test("区切りごとに要約させてから、区切りの要約を1つのソースガイドにまとめさせて保存する", async () => {
    const sectionCount = splitIntoSourceGuideSections(longTarget.text).length;
    vi.mocked(callLLM).mockImplementation(async (messages) => {
      const system = String(messages[0].content);
      if (system.includes(SOURCE_GUIDE_MERGE_INSTRUCTION)) {
        return {
          summary: "制度の対象・申請・支給をまとめた要領です。",
          topics: ["制度の対象", "申請の方法"],
        };
      }
      return { summary: "この部分は制度の説明です。", topics: ["制度の説明"] };
    });

    await generateSourceGuide(longTarget);

    const calls = vi.mocked(callLLM).mock.calls;
    expect(calls).toHaveLength(sectionCount + 1);

    const sectionCalls = calls.slice(0, sectionCount);
    sectionCalls.forEach(([messages, jsonOutput, model], index) => {
      expect(jsonOutput).toBe(true);
      expect(model).toBe("google/gemini-3.1-flash-lite-preview");
      expect(String(messages[0].content)).toContain(SOURCE_GUIDE_INSTRUCTION);
      expect(String(messages[0].content)).toContain(
        SOURCE_GUIDE_SECTION_INSTRUCTION
      );
      expect(String(messages[1].content)).toContain(
        `部分="${index + 1}/${sectionCount}"`
      );
      expect(String(messages[1].content)).toContain("制度要領.md");
    });

    const [mergeMessages] = calls[sectionCount];
    expect(String(mergeMessages[0].content)).toContain(
      "【テーマで設定した指示】"
    );
    expect(String(mergeMessages[0].content)).toContain(
      SOURCE_GUIDE_INSTRUCTION
    );
    expect(String(mergeMessages[1].content)).toContain(
      "この部分は制度の説明です。"
    );
    // まとめる呼び出しには、資料の本文を渡さない（区切りの要約だけで足りる）
    expect(String(mergeMessages[1].content)).not.toContain(
      "あ".repeat(PARAGRAPH_CHARS)
    );

    expect(savedUpdates()).toEqual([
      {
        filter: {
          _id: target.documentId,
          themeId: target.themeId,
          sourceGuideRevision: 7,
        },
        update: {
          $set: {
            sourceGuide: {
              summary: "制度の対象・申請・支給をまとめた要領です。",
              topics: ["制度の対象", "申請の方法"],
            },
            sourceGuideStatus: "ready",
          },
        },
      },
    ]);
  });

  test("区切りの要約の形が違うときは、まとめずに生成の失敗として記録する", async () => {
    vi.mocked(callLLM).mockResolvedValue({
      summary: "要約だけでトピックがない",
    });

    await generateSourceGuide(longTarget);

    const mergeCalls = vi
      .mocked(callLLM)
      .mock.calls.filter(([messages]) =>
        String(messages[0].content).includes(SOURCE_GUIDE_MERGE_INSTRUCTION)
      );
    expect(mergeCalls).toHaveLength(0);
    expect(savedUpdates()).toEqual([
      expect.objectContaining({
        update: { $set: { sourceGuideStatus: "failed" } },
      }),
    ]);
  });
});

describe("estimateSourceGuideGeneration", () => {
  test("一度に読ませられる資料は、LLM の呼び出し1回で、本文の文字数を入力のトークン数と見積もる", () => {
    const text = "あ".repeat(30_000);

    expect(estimateSourceGuideGeneration(text)).toEqual({
      llmCalls: 1,
      inputTokens: 30_000,
      outputTokens: SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS,
    });
  });

  test("長い資料は、区切りの数と、まとめる1回を合わせて見積もる", () => {
    const text = buildChapteredText(6, 100);
    const sectionCount = splitIntoSourceGuideSections(text).length;

    expect(estimateSourceGuideGeneration(text)).toEqual({
      llmCalls: sectionCount + 1,
      // 区切りの本文（区切りをつなぐ改行は数えない）と、まとめる呼び出しに渡す区切りの要約
      inputTokens:
        charsOf(text) -
        (sectionCount - 1) +
        sectionCount * SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS,
      outputTokens: (sectionCount + 1) * SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS,
    });
  });
});
