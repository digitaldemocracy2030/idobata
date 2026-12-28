/**
 * 下書きの重要論点の削除（issue #272・#293）
 *
 * 目的: 論点のセットを作り直す・破棄するときに、下書きの論点を、ひもづくデータとともに物理削除する。
 *       呼び出し元は questionSetService.ts（作り直し・下書きのセットの破棄）だけで、1件ずつ削除する API は無い。
 *   削除対象: 論点にひもづくリンク（QuestionLink）・レポート例（ReportExample）・討論分析（DebateAnalysis）・
 *             ダイジェスト（DigestDraft）・政策ドラフト（PolicyDraft）・ビジュアルレポート（QuestionVisualReport）、
 *             論点への「気になる」（Like）、論点本体（SharpQuestion）。
 *             下書きではレポート類を生成できないため、通常は残っていないが、念のため消す。
 *   削除しないもの: 論点にひもづくチャットスレッド（下書きは参加者に見せないため、通常は存在しない。
 *                   存在しても参加者の会話であり、抽出した課題・解決策の出どころのため残す）、
 *                   python-service（ChromaDB）の埋め込みベクトル（本文を含まず、削除APIがないため）。
 * 注意: 公開中・取り下げた論点は、参加者が見た・会話した可能性があるため削除しない。
 *       削除では、まず論点に削除を始めた印（deletionStartedAt）を付けてから関連データを消し、論点本体は最後に消す。
 *       印の付いた論点はまとめての公開の対象から外れる。途中で失敗した場合は印の付いた論点が残るため、
 *       もう一度削除すれば残りを削除しきれる（テーマ削除 themeDeletionService.ts と同じ方針）。
 *       作り直しで同じ文の論点が生成されると、印が外れて下書きに戻る（workers/questionGenerator.ts）。
 */

import DebateAnalysis from "../models/DebateAnalysis.js";
import DigestDraft from "../models/DigestDraft.js";
import Like from "../models/Like.js";
import PolicyDraft from "../models/PolicyDraft.js";
import QuestionLink from "../models/QuestionLink.js";
import QuestionVisualReport from "../models/QuestionVisualReport.js";
import ReportExample from "../models/ReportExample.js";
import SharpQuestion from "../models/SharpQuestion.js";

/**
 * テーマに属する下書きの論点を、ひもづくデータとともに削除する
 *
 * 手順: 1. 下書きの論点に削除を始めた印を付ける（下書きでなければ印を付けられず、何も消さない）
 *       2. ひもづくデータを削除する
 *       3. 論点本体を、自分の付けた印が残っていれば削除する。操作の印（questionSetLockedAt）の期限が切れて、
 *          別の作り直しがこの論点を下書きに戻していたら、公開されている可能性もあるため消さない
 * @param themeId 論点が属するテーマのID
 * @param questionId 削除する論点のID
 * @returns 削除したら true。下書きでない（その間に公開された・作り直しで下書きに戻った等）・見つからない場合は false
 * @throws いずれかの削除に失敗した場合は、その例外をそのまま送出する（印の付いた論点本体は残る）
 */
export const deleteDraftQuestionWithRelatedData = async (
  themeId: string,
  questionId: string
): Promise<boolean> => {
  // 印がすでにあっても付け直す（途中で失敗した削除の再実行）
  const deletionStartedAt = new Date();
  const { matchedCount } = await SharpQuestion.updateOne(
    { _id: questionId, themeId, status: "draft" },
    { $set: { deletionStartedAt } }
  );
  if (matchedCount === 0) {
    return false;
  }

  const byQuestion = { questionId };
  await Promise.all([
    QuestionLink.deleteMany(byQuestion),
    ReportExample.deleteMany(byQuestion),
    DebateAnalysis.deleteMany(byQuestion),
    DigestDraft.deleteMany(byQuestion),
    PolicyDraft.deleteMany(byQuestion),
    QuestionVisualReport.deleteMany(byQuestion),
    Like.deleteMany({ targetType: "question", targetId: questionId }),
  ]);

  const { deletedCount } = await SharpQuestion.deleteOne({
    _id: questionId,
    themeId,
    deletionStartedAt,
  });
  return deletedCount > 0;
};
