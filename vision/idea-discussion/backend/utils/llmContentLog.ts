/**
 * LLM に送った内容と応答の本文を、ログに出すかどうか
 *
 * 目的: 本文には参加者の発言が入る。ログはデータベースより読める人や保存先が広がりやすいので、既定では出さない。
 *       プロンプトの不具合を調べるときだけ、環境変数 LLM_LOG_CONTENT=true で出せるようにする。
 * 注意: 本文を含みうる値をログに出すときは、必ず contentForLog を通すこと。
 */

/** 本文の代わりにログに出す文 */
const OMITTED = "（本文は省略。LLM_LOG_CONTENT=true で出ます）";

/** 本文をログに出す設定か。テストと、動かしたままの切り替えのため、呼ぶたびに読む */
export const isLlmContentLogEnabled = (): boolean =>
  process.env.LLM_LOG_CONTENT === "true";

/** 本文を含みうる値を、ログに出してよい形にする */
export const contentForLog = (content: unknown): unknown =>
  isLlmContentLogEnabled() ? content : OMITTED;
