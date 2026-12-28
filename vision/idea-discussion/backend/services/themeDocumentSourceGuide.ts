/**
 * 参考資料のソースガイドの生成（issue #200, #273）
 *
 * 目的: テーマの参考資料ごとに、参加者向けの要約と主なトピック（ソースガイド）を LLM で生成して保存する。
 * 仕様: - モデルとプロンプトはテーマのパイプライン設定（source_guide ステージ）から解決し、
 *         管理者に外させない指示（SOURCE_GUIDE_INSTRUCTION）を常に加える
 *       - SOURCE_GUIDE_SINGLE_PASS_MAX_CHARS 以下の資料は、全文を1回で読ませる。
 *         それより長い資料は、見出しの位置で区切りに分けて区切りごとに要約させ（同時に
 *         SOURCE_GUIDE_MAX_CONCURRENCY 件まで）、区切りの要約を1つのソースガイドにまとめさせる
 *       - 出力の形を検証し、違えば生成の失敗として記録する（空や壊れたソースガイドを公開しない）
 *       - 保存は、生成を始めたときの版（sourceGuideRevision）のままの資料にだけ行う。生成中にテキストや
 *         ソースガイドが変更された場合（テキストが元に戻った場合も含む）は、結果も失敗も書き込まない
 *       - 費用の目安（estimateSourceGuideGeneration）は、日本語の1文字を1トークンと置いて数える
 * 注意: 生成には数秒〜数分かかるため、API は scheduleSourceGuideGeneration で起動して応答を待たない。
 *       失敗は資料の sourceGuideStatus（failed）とログで知らせる。
 *       生成は同じプロセスの中で走る。途中でサーバーが止まると、資料は生成中（generating）のまま残り、
 *       生成は再開されない。SOURCE_GUIDE_GENERATING_TTL_MS を過ぎた生成中は、失敗として扱う
 *       （constants/themeDocuments.ts の currentSourceGuideStatus）。
 */
import {
  SOURCE_GUIDE_INSTRUCTION,
  SOURCE_GUIDE_MERGE_INSTRUCTION,
  SOURCE_GUIDE_SECTION_INSTRUCTION,
} from "../constants/defaultPrompts.js";
import {
  SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS,
  SOURCE_GUIDE_MAX_CONCURRENCY,
  SOURCE_GUIDE_SECTION_MAX_CHARS,
  SOURCE_GUIDE_SECTION_MIN_CHARS,
  SOURCE_GUIDE_SINGLE_PASS_MAX_CHARS,
  countThemeDocumentChars,
  parseThemeDocumentSourceGuide,
} from "../constants/themeDocuments.js";
import ThemeDocument from "../models/ThemeDocument.js";
import type { ThemeDocumentSourceGuide } from "../types/index.js";
import { callLLM } from "./llmService.js";
import { resolveStageConfig } from "./pipelineConfigService.js";
import { detectHeadings, splitIntoParagraphs } from "./themeDocumentSearch.js";

/** ソースガイドを生成する資料 */
interface SourceGuideTarget {
  themeId: string;
  documentId: string;
  fileName: string;
  /** 生成に使うテキスト */
  text: string;
  /** 生成を始めたときの版。保存時に、資料の版がこれと同じであることを確かめる */
  sourceGuideRevision: number;
}

/**
 * 生成を始めたときの版のままの資料にだけ、更新を書き込む
 */
const updateIfCurrentRevision = (
  target: SourceGuideTarget,
  set: Record<string, unknown>
) =>
  ThemeDocument.findOneAndUpdate(
    {
      _id: target.documentId,
      themeId: target.themeId,
      sourceGuideRevision: target.sourceGuideRevision,
    },
    { $set: set }
  ).lean();

/** LLM の出力の形が、ソースガイドとして正しくないことを表す */
class SourceGuideOutputError extends Error {}

/**
 * 資料の本文を、ソースガイドの生成で一度に読ませる区切りに分ける
 *
 * 仕様: SOURCE_GUIDE_SINGLE_PASS_MAX_CHARS 以下の資料は分けずに返す。
 *       それより長い資料は段落（splitIntoParagraphs）を順に詰め、区切りが SOURCE_GUIDE_SECTION_MIN_CHARS に
 *       達した後の見出しの前、または SOURCE_GUIDE_SECTION_MAX_CHARS を超える前で区切る。
 *       区切りの中の段落は改行でつなぐ。
 *
 * @param text - 資料の本文
 * @returns 区切りの本文（資料の順）
 */
export const splitIntoSourceGuideSections = (text: string): string[] => {
  if (countThemeDocumentChars(text) <= SOURCE_GUIDE_SINGLE_PASS_MAX_CHARS) {
    return [text];
  }
  const paragraphs = splitIntoParagraphs(text);
  const headingIndexes = new Set(
    detectHeadings(paragraphs).map((heading) => heading.paragraphIndex)
  );

  const sections: string[][] = [];
  let current: string[] = [];
  // 区切りの文字数（段落をつなぐ改行を含む）
  let currentChars = 0;
  for (const paragraph of paragraphs) {
    const paragraphChars = countThemeDocumentChars(paragraph.text);
    const exceedsMax =
      currentChars + 1 + paragraphChars > SOURCE_GUIDE_SECTION_MAX_CHARS;
    const startsChapter =
      headingIndexes.has(paragraph.index) &&
      currentChars >= SOURCE_GUIDE_SECTION_MIN_CHARS;
    if (current.length > 0 && (exceedsMax || startsChapter)) {
      sections.push(current);
      current = [];
      currentChars = 0;
    }
    currentChars += (current.length > 0 ? 1 : 0) + paragraphChars;
    current.push(paragraph.text);
  }
  if (current.length > 0) {
    sections.push(current);
  }
  return sections.map((section) => section.join("\n"));
};

/** ソースガイドの生成にかかる LLM の呼び出しの見積もり */
export interface SourceGuideGenerationEstimate {
  /** LLM の呼び出し回数 */
  llmCalls: number;
  /** 入力のトークン数の目安（指示の分は含めない） */
  inputTokens: number;
  /** 出力のトークン数の目安 */
  outputTokens: number;
}

/**
 * 資料のソースガイドの生成にかかる LLM の呼び出しを見積もる（管理画面で費用の目安を示すため）
 *
 * 仕様: 日本語の1文字を1トークンと置く。区切りごとの出力とまとめる呼び出しの出力は、
 *       それぞれ SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS とする。
 *
 * @param text - 資料の本文
 */
export const estimateSourceGuideGeneration = (
  text: string
): SourceGuideGenerationEstimate => {
  const sections = splitIntoSourceGuideSections(text);
  const sectionChars = sections.reduce(
    (total, section) => total + countThemeDocumentChars(section),
    0
  );
  if (sections.length === 1) {
    return {
      llmCalls: 1,
      inputTokens: sectionChars,
      outputTokens: SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS,
    };
  }
  return {
    llmCalls: sections.length + 1,
    inputTokens:
      sectionChars + sections.length * SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS,
    outputTokens: (sections.length + 1) * SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS,
  };
};

/**
 * 配列の要素を、同時に limit 件まで非同期に処理する（結果は元の順）
 *
 * 注意: 1件でも失敗したら、まだ始めていない要素は処理せず、その失敗を送出する
 */
const mapWithConcurrency = async <T, R>(
  items: T[],
  limit: number,
  process: (item: T, index: number) => Promise<R>
): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = await process(items[index], index);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker)
  );
  return results;
};

/**
 * LLM にソースガイドの JSON を書かせ、形を検証して返す
 *
 * @param systemContent - システムメッセージ（テーマの指示と外させない指示を含む）
 * @param userContent - 要約させる材料
 * @throws 出力の形が違えば SourceGuideOutputError。LLM の呼び出しの失敗はそのまま送出する
 */
const requestSourceGuide = async (
  systemContent: string,
  userContent: string,
  model: string
): Promise<ThemeDocumentSourceGuide> => {
  const output = await callLLM(
    [
      { role: "system", content: systemContent },
      { role: "user", content: userContent },
    ],
    true,
    model,
    { purpose: "source_guide" }
  );
  const sourceGuide = parseThemeDocumentSourceGuide(output);
  if (sourceGuide === null) {
    throw new SourceGuideOutputError("出力の形が正しくありません");
  }
  return sourceGuide;
};

/**
 * 資料の本文から、ソースガイドを作る（長い資料は区切りごとに要約してからまとめる）
 */
const buildSourceGuide = async (
  target: SourceGuideTarget
): Promise<ThemeDocumentSourceGuide> => {
  const { model, prompt } = await resolveStageConfig(
    target.themeId,
    "source_guide"
  );
  const baseSystem = `${prompt}\n\n${SOURCE_GUIDE_INSTRUCTION}`;
  const sections = splitIntoSourceGuideSections(target.text);
  if (sections.length === 1) {
    return requestSourceGuide(
      baseSystem,
      `<参考資料 資料名="${target.fileName}">\n${target.text}\n</参考資料>`,
      model
    );
  }

  const sectionGuides = await mapWithConcurrency(
    sections,
    SOURCE_GUIDE_MAX_CONCURRENCY,
    (section, index) =>
      requestSourceGuide(
        `${baseSystem}\n\n${SOURCE_GUIDE_SECTION_INSTRUCTION}`,
        `<参考資料 資料名="${target.fileName}" 部分="${index + 1}/${sections.length}">\n${section}\n</参考資料>`,
        model
      )
  );
  const mergeInput = sectionGuides
    .map(
      (guide, index) =>
        `<区切りの要約 部分="${index + 1}/${sections.length}">\n要約: ${guide.summary}\n主なトピック: ${guide.topics.join(" / ")}\n</区切りの要約>`
    )
    .join("\n");
  return requestSourceGuide(
    `${baseSystem}\n\n${SOURCE_GUIDE_MERGE_INSTRUCTION}`,
    `<参考資料 資料名="${target.fileName}">\n${mergeInput}\n</参考資料>`,
    model
  );
};

/**
 * 資料のソースガイドを生成して保存する
 *
 * 失敗しても例外は送出せず、資料を生成の失敗（failed）として記録する。
 */
export const generateSourceGuide = async (
  target: SourceGuideTarget
): Promise<void> => {
  try {
    const sourceGuide = await buildSourceGuide(target);
    await updateIfCurrentRevision(target, {
      sourceGuide,
      sourceGuideStatus: "ready",
    });
  } catch (error) {
    if (error instanceof SourceGuideOutputError) {
      console.error(
        "[SourceGuide] 出力の形が正しくありません: themeId=%s documentId=%s",
        target.themeId,
        target.documentId
      );
    } else {
      console.error(
        "[SourceGuide] 生成に失敗しました: themeId=%s documentId=%s",
        target.themeId,
        target.documentId,
        error
      );
    }
    await updateIfCurrentRevision(target, { sourceGuideStatus: "failed" });
  }
};

/**
 * ソースガイドの生成を起動する（完了を待たない）
 *
 * 注意: 呼び出し元は、資料の sourceGuideStatus を generating にしてから呼ぶこと。
 */
export const scheduleSourceGuideGeneration = (
  target: SourceGuideTarget
): void => {
  setTimeout(() => {
    generateSourceGuide(target).catch((error) => {
      // 失敗の記録（failed への更新）自体に失敗した場合。資料は generating のまま残る。
      // SOURCE_GUIDE_GENERATING_TTL_MS を過ぎると失敗として扱うので、管理者が再生成できる
      console.error(
        "[SourceGuide] 生成の失敗を記録できませんでした: themeId=%s documentId=%s",
        target.themeId,
        target.documentId,
        error
      );
    });
  }, 0);
};
