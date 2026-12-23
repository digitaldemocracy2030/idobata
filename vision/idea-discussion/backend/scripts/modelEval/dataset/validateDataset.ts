/**
 * 検証用データセットの整合性チェック
 *
 * 目的: 候補モデルの比較を始める前に、データセットの誤り（IDの重複、存在しない要素を指す
 *       正解の紐付け、話者が交互にならないチャットなど）を見つける。
 *       データの誤りを、モデルの性能の差と取り違えないようにするため。
 * 注意: 内容が架空であるかどうかは機械的に判定できないため、ここでは確かめない。
 */
import type { EvalDataset, StatementType } from "./types.js";

/**
 * 1つの重要論点に必要な正解の紐付けの最少件数
 *
 * レポート生成・論点分析・ビジュアルレポートは、論点に紐付いた課題・解決策を入力にする。
 * 入力が少なすぎると、モデルによる出力の差が見えにくくなるため、下限を設ける。
 */
export const MIN_GOLD_LINKS_PER_QUESTION = 3;

/** 課題・解決策の種類ごとの、正しい紐付けの種類（linkingWorker と同じ対応） */
const LINK_TYPE_BY_STATEMENT_TYPE = {
  problem: "prompts_question",
  solution: "answers_question",
} as const satisfies Record<StatementType, string>;

/**
 * データセットの整合性を確かめる
 *
 * @param dataset - 確かめるデータセット
 * @returns 見つかった誤りの説明の配列。誤りがなければ空配列
 */
export function validateDataset(dataset: EvalDataset): string[] {
  const errors: string[] = [];

  // ID はデータセット全体で一意にする（出力の集計で要素を取り違えないため）
  const seenIds = new Set<string>();
  const allIds = [
    ...dataset.chatThreads.map((t) => t.id),
    ...dataset.importedItems.map((i) => i.id),
    ...dataset.statements.map((s) => s.id),
    ...dataset.questions.map((q) => q.id),
  ];
  for (const id of allIds) {
    if (seenIds.has(id)) {
      errors.push(`ID が重複しています: ${id}`);
    }
    seenIds.add(id);
  }

  // チャットは参加者の発言から始まり、話者が交互に入れ替わる
  for (const thread of dataset.chatThreads) {
    if (thread.messages[0]?.role !== "user") {
      errors.push(
        `${thread.id}: チャットは参加者（user）の発言から始めてください`
      );
    }
    for (let i = 1; i < thread.messages.length; i++) {
      if (thread.messages[i].role === thread.messages[i - 1].role) {
        errors.push(
          `${thread.id}: ${i}番目と${i + 1}番目の発言の話者が同じです`
        );
      }
    }
  }

  // 空の文面は、比較の入力として意味を持たない
  const texts = [
    ...dataset.chatThreads.flatMap((t) =>
      t.messages.map((m) => ({ id: t.id, text: m.content }))
    ),
    ...dataset.importedItems.map((i) => ({ id: i.id, text: i.content })),
    ...dataset.statements.map((s) => ({ id: s.id, text: s.statement })),
    ...dataset.questions.map((q) => ({ id: q.id, text: q.questionText })),
  ];
  for (const { id, text } of texts) {
    if (text.trim() === "") {
      errors.push(`${id}: 文面が空です`);
    }
  }

  errors.push(...validateGoldLinks(dataset));
  return errors;
}

/**
 * 正解の紐付けの整合性を確かめる
 *
 * 参照先の存在、紐付けの種類、重複、論点ごとの件数を確かめる。
 */
function validateGoldLinks(dataset: EvalDataset): string[] {
  const errors: string[] = [];
  const questionIds = new Set(dataset.questions.map((q) => q.id));
  const statementsById = new Map(dataset.statements.map((s) => [s.id, s]));
  const seenPairs = new Set<string>();

  for (const link of dataset.goldLinks) {
    if (!questionIds.has(link.questionId)) {
      errors.push(`正解の紐付けの論点が存在しません: ${link.questionId}`);
    }
    const statement = statementsById.get(link.statementId);
    if (!statement) {
      errors.push(
        `正解の紐付けの課題・解決策が存在しません: ${link.statementId}`
      );
    } else if (link.linkType !== LINK_TYPE_BY_STATEMENT_TYPE[statement.type]) {
      errors.push(
        `${link.questionId} と ${link.statementId} の紐付けの種類が違います（${statement.type} には ${LINK_TYPE_BY_STATEMENT_TYPE[statement.type]} を使います）`
      );
    }

    const pairKey = `${link.questionId}\u0000${link.statementId}`;
    if (seenPairs.has(pairKey)) {
      errors.push(
        `正解の紐付けが重複しています: ${link.questionId} と ${link.statementId}`
      );
    }
    seenPairs.add(pairKey);
  }

  // レポート系ステージに課題と解決策の両方を渡せるよう、論点ごとに件数を確かめる
  for (const question of dataset.questions) {
    const links = dataset.goldLinks.filter(
      (link) => link.questionId === question.id
    );
    const linkedTypes = new Set(
      links.map((link) => statementsById.get(link.statementId)?.type)
    );
    if (!linkedTypes.has("problem")) {
      errors.push(`${question.id}: 課題の正解の紐付けがありません`);
    }
    if (!linkedTypes.has("solution")) {
      errors.push(`${question.id}: 解決策の正解の紐付けがありません`);
    }
    if (links.length < MIN_GOLD_LINKS_PER_QUESTION) {
      errors.push(
        `${question.id}: 正解の紐付けが ${MIN_GOLD_LINKS_PER_QUESTION} 件未満です（${links.length}件）`
      );
    }
  }

  return errors;
}
