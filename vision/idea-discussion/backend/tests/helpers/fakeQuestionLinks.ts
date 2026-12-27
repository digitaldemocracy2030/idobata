/**
 * 重要論点の紐付け（QuestionLink）を、メモリ上で再現するテスト用ヘルパー
 *
 * 目的: QuestionLink のクエリの条件（filter）を、MongoDB と同じ規則でメモリ上の紐付けに当てはめる。
 *       コードがクエリに閾値の条件を付けたかどうかではなく、「どの紐付けが返るか」で検証できるようにする。
 * 対応する条件: 値の一致（ObjectId は文字列にして比べる）、$in、$nin、$gte。
 *       $gte は MongoDB と同じく、値が数値でない（undefined・null）紐付けには一致しない。
 * 注意: 未対応の演算子を見つけたら例外を投げる（黙って一致扱いにすると、テストが誤って通るため）。
 */

/** メモリ上の紐付け */
export interface FakeQuestionLink {
  questionId: string;
  linkedItemId: string;
  linkedItemType: "problem" | "solution";
  linkType: "prompts_question" | "answers_question";
  relevanceScore?: number;
}

/** 演算子つきの条件 */
interface OperatorCondition {
  $in?: unknown[];
  $nin?: unknown[];
  $gte?: number;
}

const isOperatorCondition = (value: unknown): value is OperatorCondition =>
  typeof value === "object" &&
  value !== null &&
  Object.keys(value).every((key) => key.startsWith("$"));

/** 1つのフィールドの値が、条件に一致するかを判定する */
const matchesCondition = (actual: unknown, condition: unknown): boolean => {
  if (!isOperatorCondition(condition)) {
    return String(actual) === String(condition);
  }
  for (const [operator, operand] of Object.entries(condition)) {
    switch (operator) {
      case "$in":
        if (!(operand as unknown[]).map(String).includes(String(actual))) {
          return false;
        }
        break;
      case "$nin":
        if ((operand as unknown[]).map(String).includes(String(actual))) {
          return false;
        }
        break;
      case "$gte":
        if (typeof actual !== "number" || actual < (operand as number)) {
          return false;
        }
        break;
      default:
        throw new Error(`テスト用ヘルパーが未対応の演算子です: ${operator}`);
    }
  }
  return true;
};

/** 紐付けが、クエリの条件（filter）のすべてに一致するかを判定する */
export const matchesLinkFilter = (
  link: FakeQuestionLink,
  filter: Record<string, unknown>
): boolean =>
  Object.entries(filter).every(([field, condition]) =>
    matchesCondition(link[field as keyof FakeQuestionLink], condition)
  );

/**
 * Mongoose のクエリの代わりに、結果をそのまま返す thenable を作る
 *
 * 注意: lean・select・sort・populate・limit はどれも同じ結果を返す（並べ替えは再現しない）。
 */
export const fakeQuery = <T>(results: T) => {
  const query = {
    lean: () => query,
    select: () => query,
    sort: () => query,
    populate: () => query,
    limit: () => query,
    // biome-ignore lint/suspicious/noThenProperty: Mongoose のクエリは thenable なので再現する
    then: (
      resolve: (value: T) => unknown,
      reject?: (reason: unknown) => unknown
    ) => Promise.resolve(results).then(resolve, reject),
  };
  return query;
};
