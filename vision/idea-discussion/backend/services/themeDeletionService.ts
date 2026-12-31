/**
 * テーマ削除サービス
 *
 * 目的: テーマと、そのテーマで集めた参加者のデータをまとめて削除する。
 *       企業研修では「終了後はデータを削除できる」と約束するため、テーマ本体だけが消えて
 *       会話や課題が DB に残る状態を防ぐ。
 * 削除対象: チャットスレッド・課題・解決策・インポート項目・重要論点、重要論点にひもづく
 *           リンク・政策ドラフト・ダイジェスト・討論分析・ビジュアルレポート・レポート例、
 *           課題・解決策・重要論点へのいいね、その他の意見（OtherOpinions）、
 *           テーマの参考資料（ThemeDocument。issue #200）、重要論点の散布図の記録（QuestionClusterMap。issue #301）、
 *           テーマ本体。
 * 削除しないもの: 設定変更の監査ログ（PipelineConfigChangeLog・ThemeDocumentChangeLog。参加者のデータではないため）、
 *                 python-service（ChromaDB）の埋め込みベクトル（本文を含まず、削除APIがないため）、
 *                 ユーザー（表示名。テーマをまたいで使われるため）。
 * 注意: 関連データを先に消してから、テーマ本体を消す。そこまでの途中で失敗した場合はテーマが残るため、
 *       管理者が削除を再実行すれば残りを削除しきれる（各削除は何度実行しても同じ結果になる）。
 *       削除の間にも、LLM の応答を待っていた処理が、このテーマのデータを保存することがある。
 *       テーマ本体を消すまでに保存されたものは、テーマ本体を消した後の 2 回目の削除で消す。
 *       2 回目の削除が失敗した場合は、テーマ本体がもう無いので、再実行では消せない
 *       （例外を送出するので、API は 500 を返す。残るのは、削除の間に保存されたデータだけ）。
 *       テーマ本体を消した後に保存されるものは、保存する側が、テーマが残っているかを確かめて消す。
 *       確かめているのは、抽出（workers/extractionWorker.ts の saveAndLinkItem）と、チャットの会話の保存
 *       （controllers/chatController.ts）。論点の生成・その他の意見・レポート類の生成は、確かめていない。
 */

import ChatThread from "../models/ChatThread.js";
import DebateAnalysis from "../models/DebateAnalysis.js";
import DigestDraft from "../models/DigestDraft.js";
import ImportedItem from "../models/ImportedItem.js";
import Like from "../models/Like.js";
import OtherOpinions from "../models/OtherOpinions.js";
import PolicyDraft from "../models/PolicyDraft.js";
import Problem from "../models/Problem.js";
import QuestionClusterMap from "../models/QuestionClusterMap.js";
import QuestionLink from "../models/QuestionLink.js";
import QuestionVisualReport from "../models/QuestionVisualReport.js";
import ReportExample from "../models/ReportExample.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import ThemeDocument from "../models/ThemeDocument.js";

/** テーマ単位でないデータ（論点にひもづくデータ・いいね）を探すのに使う ID を集める */
const collectRelatedIds = async (themeId: string) => {
  const [questionIds, problemIds, solutionIds] = await Promise.all([
    SharpQuestion.distinct("_id", { themeId }),
    Problem.distinct("_id", { themeId }),
    Solution.distinct("_id", { themeId }),
  ]);
  return { questionIds, problemIds, solutionIds };
};

type RelatedIds = Awaited<ReturnType<typeof collectRelatedIds>>;

/**
 * テーマの関連データ（テーマ本体以外）を削除する
 *
 * @param earlierIds 前の回の削除で集めた ID。その論点・課題・解決策はもう無いが、前の回の後に保存された、
 *                   論点にひもづくデータ（リンク・レポート類）やいいねを探すのに使う
 * @returns 今回までに集めた ID
 */
const deleteRelatedData = async (
  themeId: string,
  earlierIds?: RelatedIds
): Promise<RelatedIds> => {
  // 削除前に、テーマ単位でないデータを探すためのIDを集める
  const found = await collectRelatedIds(themeId);
  const ids: RelatedIds = {
    questionIds: [...(earlierIds?.questionIds ?? []), ...found.questionIds],
    problemIds: [...(earlierIds?.problemIds ?? []), ...found.problemIds],
    solutionIds: [...(earlierIds?.solutionIds ?? []), ...found.solutionIds],
  };

  const byQuestion = { questionId: { $in: ids.questionIds } };
  await Promise.all([
    QuestionLink.deleteMany(byQuestion),
    PolicyDraft.deleteMany(byQuestion),
    DigestDraft.deleteMany(byQuestion),
    DebateAnalysis.deleteMany(byQuestion),
    QuestionVisualReport.deleteMany(byQuestion),
    ReportExample.deleteMany(byQuestion),
    Like.deleteMany({
      targetId: {
        $in: [...ids.problemIds, ...ids.solutionIds, ...ids.questionIds],
      },
    }),
  ]);

  const byTheme = { themeId };
  await Promise.all([
    ChatThread.deleteMany(byTheme),
    Problem.deleteMany(byTheme),
    Solution.deleteMany(byTheme),
    ImportedItem.deleteMany(byTheme),
    SharpQuestion.deleteMany(byTheme),
    OtherOpinions.deleteMany(byTheme),
    ThemeDocument.deleteMany(byTheme),
    QuestionClusterMap.deleteMany(byTheme),
  ]);
  return ids;
};

/**
 * テーマと、そのテーマに属するすべての参加者データを削除する
 *
 * @param themeId 削除するテーマのID（呼び出し側で ObjectId 形式であることを検証済みであること）
 * @throws いずれかの削除に失敗した場合は、その例外をそのまま送出する
 *         （1 回目の関連データの削除で失敗した場合は、テーマ本体は残る）
 */
export const deleteThemeWithRelatedData = async (
  themeId: string
): Promise<void> => {
  const ids = await deleteRelatedData(themeId);

  await Theme.findByIdAndDelete(themeId);

  // 1 回目の削除からここまでの間に、LLM の応答を待っていた処理が保存したデータを消す
  await deleteRelatedData(themeId, ids);
};
