/**
 * テーマの情報から、テーマ設定の下書きを作る（issue #201, #241）
 *
 * 目的: フォームに入力中のタイトル・説明・タグ、テーマに登録された参考資料の全文、
 *       管理者が書いた「参加者に聞きたいこと」から、タイトル・説明・タグの下書きを LLM で作る。
 * 仕様: - 材料は「今の設定」「参考資料」「参加者に聞きたいこと」の順に、区切りで囲んで渡す。空の材料は空と明示する
 *       - 資料は登録順に、資料名つきで渡す。ここでは切り詰めない。資料の合計が長いテーマでは、
 *         呼び出し元が全文の代わりにソースガイドを渡す（issue #273）
 *       - 出力の形が違うときは null を返す（壊れた下書きを返さない）
 * 注意: テーマは保存しない。下書きを確認して保存するのは管理者である。
 *       材料が1つもないかどうかの判定は、呼び出し元が行う。
 *       LLM の呼び出しの失敗は、呼び出し元へそのまま送出する。
 */
import {
  THEME_DRAFT_INSTRUCTION,
  THEME_DRAFT_MODEL,
  type ThemeDraft,
  parseThemeDraft,
} from "../constants/themeDraft.js";
import { resolveTierModel } from "./llmConnectionService.js";
import { callLLM } from "./llmService.js";

/** 下書きの材料にする参考資料 */
interface ThemeDraftSourceDocument {
  fileName: string;
  text: string;
}

/** 下書きの材料 */
interface ThemeDraftSources {
  /** テーマの参考資料（登録順）。なければ空の配列 */
  documents: ThemeDraftSourceDocument[];
  /** フォームに入力中の今の設定。仮のタイトルは呼び出し元で空にしておく */
  current: ThemeDraft;
  /** 管理者が書いた「参加者に聞きたいこと」。書かれていなければ空文字 */
  purpose: string;
}

/** 材料が空のときに、区切りの中に書く文 */
const EMPTY_SOURCE_TEXT = "（空です）";

/** 値が空白だけなら、空であることを示す文に置き換える */
const orEmpty = (value: string): string =>
  value.trim() === "" ? EMPTY_SOURCE_TEXT : value.trim();

/**
 * テーマの情報から、テーマ設定の下書きを作る
 *
 * @returns 正しい形の下書き。AI の出力の形が違えば null
 */
export const generateThemeDraft = async ({
  documents,
  current,
  purpose,
}: ThemeDraftSources): Promise<ThemeDraft | null> => {
  const currentContent = [
    "<今の設定>",
    `<タイトル>${orEmpty(current.title)}</タイトル>`,
    `<説明>${orEmpty(current.description)}</説明>`,
    `<タグ>${current.tags.length === 0 ? EMPTY_SOURCE_TEXT : current.tags.join("、")}</タグ>`,
    "</今の設定>",
  ].join("\n");
  const documentsContent =
    documents.length === 0
      ? `<参考資料>${EMPTY_SOURCE_TEXT}</参考資料>`
      : documents
          .map(
            (doc) =>
              `<参考資料 資料名="${doc.fileName}">\n${doc.text}\n</参考資料>`
          )
          .join("\n\n");
  const purposeContent = `<参加者に聞きたいこと>${orEmpty(purpose)}</参加者に聞きたいこと>`;

  const output = await callLLM(
    [
      { role: "system", content: THEME_DRAFT_INSTRUCTION },
      {
        role: "user",
        content: `${currentContent}\n\n${documentsContent}\n\n${purposeContent}`,
      },
    ],
    true,
    // 標準の段のモデル（OpenRouter で未登録なら THEME_DRAFT_MODEL。Issue #552）
    await resolveTierModel("standard", THEME_DRAFT_MODEL),
    { purpose: "theme_draft" }
  );
  return parseThemeDraft(output);
};
