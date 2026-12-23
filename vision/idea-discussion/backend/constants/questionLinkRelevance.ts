/**
 * 重要論点の紐付け（QuestionLink）を「関連あり」として使う基準
 *
 * 目的: 課題・解決策と重要論点の紐付けを使う箇所（生成処理・論点詳細ページ・件数表示・
 *       チャットの参考意見・寄与人数の判定など）が、同じ関連度の基準を使うようにする（issue #263）。
 * 仕様:
 *   - 関連度（relevanceScore）が MIN_QUESTION_LINK_RELEVANCE_SCORE 以上の紐付けだけを使う
 *   - 関連度が記録されていない紐付けは、関連が確かめられないため使わない
 * 注意: linkingWorker は関連度に関係なく紐付けを保存する。閾値は保存時ではなく読む側でかけるため、
 *       閾値を変えても既存の紐付けをやり直す（再リンキング）必要はない。
 *       テーマ単位でリンキングのプロンプトを上書きできるため、プロンプトの指示だけには頼らない。
 */

/** 「関連あり」として使う紐付けの関連度の下限 */
export const MIN_QUESTION_LINK_RELEVANCE_SCORE = 0.8;

/**
 * QuestionLink のクエリに加える、関連度の条件
 *
 * 使い方: `QuestionLink.find({ questionId, ...relevantQuestionLinkCondition })`
 * 注意: MongoDB の $gte は、値が数値でない（未設定・null）ドキュメントに一致しないため、
 *       関連度が記録されていない紐付けも除かれる。
 */
export const relevantQuestionLinkCondition = {
  relevanceScore: { $gte: MIN_QUESTION_LINK_RELEVANCE_SCORE },
};

/**
 * 取得済みの紐付けが、関連度の基準を満たすかを判定する
 *
 * クエリに条件を加えられない場合（取得した紐付けを別の目的にも使う場合など）に使う。
 */
export const isRelevantQuestionLink = (link: {
  relevanceScore?: number | null;
}): boolean =>
  typeof link.relevanceScore === "number" &&
  link.relevanceScore >= MIN_QUESTION_LINK_RELEVANCE_SCORE;
