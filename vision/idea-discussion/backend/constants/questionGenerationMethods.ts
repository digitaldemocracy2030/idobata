/**
 * 重要論点の生成方法（issue #296）
 *
 * 目的: テーマごとに選べる重要論点の生成方法と、選んでいないテーマの既定値を1か所にまとめる。
 * 内容:
 *   - llm: 課題の全件を1回の LLM 呼び出しに渡して論点を作る（ステージ question_generation）
 *   - clustering: 課題をクラスタに分け、一定の規模以上のクラスタごとに論点を1つ作り、根拠の課題を記録する
 *     （ステージ question_generation_cluster。issue #277）
 * 注意: 生成方法を選んでいないテーマ（項目が無いテーマ）は DEFAULT_QUESTION_GENERATION_METHOD で生成する。
 *       DB に依存しない判定だけを置く（入力の検証とスキーマの両方から使うため）。
 */

/** テーマで選べる重要論点の生成方法 */
export const QUESTION_GENERATION_METHODS = ["llm", "clustering"] as const;

/** 重要論点の生成方法 */
export type QuestionGenerationMethod =
  (typeof QUESTION_GENERATION_METHODS)[number];

/** 生成方法を選んでいないテーマで使う方法 */
export const DEFAULT_QUESTION_GENERATION_METHOD: QuestionGenerationMethod =
  "llm";

/**
 * 値が重要論点の生成方法のいずれかかを判定する
 *
 * @param value - 判定する値（リクエストボディ等の未検証の値）
 */
export const isQuestionGenerationMethod = (
  value: unknown
): value is QuestionGenerationMethod =>
  typeof value === "string" &&
  (QUESTION_GENERATION_METHODS as readonly string[]).includes(value);
