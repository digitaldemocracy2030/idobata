/**
 * 課題・解決策の内部用の項目の非公開化
 *
 * 目的: 課題・解決策を外部（API レスポンス・ソケット送信）へ出すときに、参加者に見せない項目を取り除く規則を
 *       1か所で定義する。
 * 理由: - sourceOriginId（抽出元のスレッドID）が公開されると、同じ参加者の発言をまとめて文体から書き手を推定したり、
 *         スレッドIDを手がかりに会話へアクセスを試みたりできてしまう
 *       - visibility・hiding・outputsStaleBefore は、管理者が非公開にした記録（日時・管理者を含む。Issue #512）。
 *         元に戻した意見や、書き手本人に返す意見から、記録が見えないようにする
 *       - sourceMetadata は、取り込んだデータの出所の URL などを持ち、投稿者が分かることがある。
 *         originalSnippets は、元の発言の断片を入れる項目。どちらも画面では使っていない
 *       - originOpinion は、非公開にした意見の ID を指していることがある（Issue #512）。画面では使っていない
 * 注意: サーバー内部（抽出処理・エクスポート）はドキュメントのプロパティを直接読むため影響しない。
 *       .lean() で取得したプレーンオブジェクトは toJSON を通らないため、omitInternalOpinionFields を直接使うこと。
 */

/** 取り除く項目 */
interface InternalOpinionFields {
  sourceOriginId?: unknown;
  visibility?: unknown;
  hiding?: unknown;
  outputsStaleBefore?: unknown;
  originOpinion?: unknown;
  originalSnippets?: unknown;
  sourceMetadata?: unknown;
}

/**
 * オブジェクトから内部用の項目を取り除いたコピーを返す
 *
 * @param item 課題・解決策のプレーンオブジェクト
 * @returns 内部用の項目を含まないコピー（元のオブジェクトは変更しない）
 */
export const omitInternalOpinionFields = <T extends InternalOpinionFields>(
  item: T
): Omit<T, keyof InternalOpinionFields> => {
  const {
    sourceOriginId: _sourceOriginId,
    visibility: _visibility,
    hiding: _hiding,
    outputsStaleBefore: _outputsStaleBefore,
    originOpinion: _originOpinion,
    originalSnippets: _originalSnippets,
    sourceMetadata: _sourceMetadata,
    ...rest
  } = item;
  return rest;
};

/**
 * スキーマの toJSON オプション。JSON 化の結果から内部用の項目を取り除く
 */
export const hideInternalOpinionFieldsInJson = {
  transform: (_doc: unknown, ret: InternalOpinionFields) =>
    omitInternalOpinionFields(ret),
};
