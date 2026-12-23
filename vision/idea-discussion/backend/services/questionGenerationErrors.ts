/**
 * 重要論点の生成のエラー定義（issue #296）
 *
 * 目的: 重要論点を作れなかった理由のうち、管理者が対処できるもの（課題が少ない、条件を満たすクラスタが無い、
 *       クラスタリングのサービスに接続できない、など）を、そうでない失敗と見分けられるようにする。
 *       API はこのエラーのメッセージだけを管理画面に返し、管理者が生成方法を切り替えるなどの判断に使う。
 * 注意: メッセージはそのまま管理者に見せるため、管理者に伝わる日本語で書き、内部の情報（接続先・スタックなど）を含めない。
 *       workers/questionGenerator.ts をモックするテストでも参照できるよう、別のモジュールに置く。
 */

/**
 * 管理者が対処できる理由で、重要論点を作れなかったことを表すエラー
 */
export class QuestionGenerationError extends Error {
  /**
   * @param message - 管理者に見せる理由（日本語）
   * @param options - 元になったエラー（cause）。ログ用で、管理者には見せない
   */
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "QuestionGenerationError";
  }
}
