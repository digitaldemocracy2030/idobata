/**
 * モデル性能検証用データセットの型定義
 *
 * 目的: AIパイプラインの既定モデルを見直すため（issue #268）、候補モデルに同じ入力を与えて
 *       出力を比べる検証用データセットの形を定める。
 * 構成: データセットは2層に分かれる。
 *   - 抽出ステージ用の元データ（chatThreads / importedItems）と、取りこぼしの確認に使う正解の要点
 *   - 後段ステージ用の固定データ（statements / questions / goldLinks）。
 *     前段のモデルの出力差が後段の比較に混ざらないよう、後段には常に同じ入力を与える。
 * 注意: 内容はすべて架空である。実在の参加者の発言や、本番環境のデータを使ってはならない。
 */

/** 課題（problem）か解決策（solution）か */
export type StatementType = "problem" | "solution";

/**
 * 元データから抽出されるべき要点（正解）
 *
 * 抽出ステージの取りこぼしを確かめるために使う。文面の一致ではなく、
 * 抽出結果がこの要点を含んでいるかを評価者（人またはLLM）が判定する。
 */
interface ExpectedPoint {
  type: StatementType;
  /** 要点の要約（1文） */
  gist: string;
}

/** チャットの1発言 */
interface EvalChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** チャット対話（extraction_chat と chat ステージの入力） */
interface EvalChatThread {
  id: string;
  messages: EvalChatMessage[];
  expectedPoints: ExpectedPoint[];
}

/** インポートされたテキスト（extraction_import ステージの入力） */
interface EvalImportedItem {
  id: string;
  /** ImportedItem.sourceType に入れる値 */
  sourceType: "tweet" | "other_import";
  content: string;
  /** 課題も解決策も含まないテキストでは空配列にする（誤抽出の確認用） */
  expectedPoints: ExpectedPoint[];
}

/** 後段ステージに与える固定の課題・解決策 */
interface EvalStatement {
  id: string;
  type: StatementType;
  statement: string;
}

/** 後段ステージに与える固定の重要論点 */
interface EvalQuestion {
  id: string;
  questionText: string;
  tagLine: string;
  tags: string[];
}

/**
 * 重要論点と課題・解決策の正しい紐付け
 *
 * ここに挙げない組み合わせは「関連なし」を正解とする。
 * linkType は linkingWorker と同じく、課題なら prompts_question、解決策なら answers_question とする。
 */
interface EvalGoldLink {
  questionId: string;
  statementId: string;
  linkType: "prompts_question" | "answers_question";
}

/** 検証用データセット（1テーマ分） */
export interface EvalDataset {
  /** データセットの識別子（出力ファイル名などに使う） */
  id: string;
  theme: {
    title: string;
    description: string;
  };
  chatThreads: EvalChatThread[];
  importedItems: EvalImportedItem[];
  statements: EvalStatement[];
  questions: EvalQuestion[];
  goldLinks: EvalGoldLink[];
}
