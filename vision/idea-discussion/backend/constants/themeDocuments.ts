/**
 * テーマの参考資料に関する定数（issue #200）
 *
 * 目的: 管理者がテーマに添付する参考資料の、対応形式と上限を一か所で定義する。
 * 注意: 参考資料の全文を、チャットの毎ターンでシステムプロンプトの直後に渡す。
 *       合計文字数の上限は、LLM のコンテキスト長と1ターンあたりのコストを抑えるためのもの。
 */

/** 対応している参考資料の形式（拡張子から判定する） */
export const THEME_DOCUMENT_FILE_TYPES = ["pdf", "docx", "txt", "md"] as const;

/** 参考資料の形式 */
export type ThemeDocumentFileType = (typeof THEME_DOCUMENT_FILE_TYPES)[number];

/** ソースガイドの生成の状態（意味は types/index.ts の ThemeDocumentSourceGuideStatus を参照） */
export const THEME_DOCUMENT_SOURCE_GUIDE_STATUSES = [
  "none",
  "generating",
  "ready",
  "failed",
  "stale",
] as const;

/** ソースガイドの生成の状態 */
type ThemeDocumentSourceGuideStatus =
  (typeof THEME_DOCUMENT_SOURCE_GUIDE_STATUSES)[number];

/**
 * ソースガイドが生成中のまま止まったとみなすまでの時間（ミリ秒）
 *
 * 生成は API のプロセスの中で走る（services/themeDocumentSourceGuide.ts）。途中でサーバーが止まると、
 * 資料は生成中のまま残り、生成は再開されない。
 * 注意: 実際の生成にかかる時間より十分長くする。この時間を過ぎてもまだ動いている生成があった場合でも、
 *       再生成は資料の版（sourceGuideRevision）を進めるので、古い生成の結果は保存されない。
 */
export const SOURCE_GUIDE_GENERATING_TTL_MS = 15 * 60 * 1000;

/**
 * 資料のソースガイドの、今の状態を返す
 *
 * 生成中のまま SOURCE_GUIDE_GENERATING_TTL_MS を過ぎた資料は、生成の失敗（failed）として返す。
 * 管理者が、失敗した資料と同じように、再生成や一括作成でやり直せるようにするため。
 * 注意: updatedAt を、生成を始めた時刻として使う。生成中の資料を書き換えるのは、生成の結果の保存と、
 *       変更履歴の保存に失敗したときの取り消しだけで、取り消しでずれても、やり直せるようになる時刻が
 *       前後するだけで済む（やり直しは資料の版を進めるので、結果が 2 重に保存されることは無い）。
 */
export const currentSourceGuideStatus = (doc: {
  sourceGuideStatus?: ThemeDocumentSourceGuideStatus | null;
  updatedAt?: Date | string | null;
}): ThemeDocumentSourceGuideStatus => {
  const status = doc.sourceGuideStatus ?? "none";
  if (status !== "generating") return status;
  if (!doc.updatedAt) return status;
  const elapsedMs = Date.now() - new Date(doc.updatedAt).getTime();
  return elapsedMs > SOURCE_GUIDE_GENERATING_TTL_MS ? "failed" : status;
};

/**
 * 意見募集中のテーマで記録する、参考資料の変更の種類
 *
 * 注意: 変更履歴のスキーマの許可リストと型は、この一覧から作る（手で同期すると漏れるため）
 */
export const THEME_DOCUMENT_CHANGE_ACTIONS = [
  "add",
  "update",
  "delete",
  "update_source_guide",
] as const;

/** ソースガイドの主なトピックの最大件数 */
export const MAX_SOURCE_GUIDE_TOPICS = 10;

/** アップロードできる1ファイルの最大サイズ（5MB） */
export const MAX_THEME_DOCUMENT_FILE_SIZE = 5 * 1024 * 1024;

/**
 * 1テーマに登録できる参考資料のテキストの合計文字数
 *
 * 注意: 合計が FULL_TEXT_MAX_TOTAL_CHARS を超えるテーマは、チャットで全文を渡さず検索方式にする（issue #273）
 */
export const MAX_THEME_DOCUMENT_TOTAL_CHARS = 1_000_000;

/**
 * ソースガイドの生成で、資料の全文を一度に LLM へ渡す資料の最大文字数（issue #273）
 *
 * 注意: これより長い資料は区切りに分けて要約させ、区切りの要約をまとめてソースガイドにする
 */
export const SOURCE_GUIDE_SINGLE_PASS_MAX_CHARS = 100_000;

/** ソースガイドの生成で、長い資料を分けるときの1区切りの最大文字数（issue #273） */
export const SOURCE_GUIDE_SECTION_MAX_CHARS = 50_000;

/**
 * ソースガイドの生成で、長い資料を見出しの位置で分け始める文字数（issue #273）
 *
 * 注意: 区切りがこの文字数に達したら、次の見出しの前で区切る。見出しがなければ上限の手前で区切る
 */
export const SOURCE_GUIDE_SECTION_MIN_CHARS = 25_000;

/** ソースガイドの生成で、長い資料の区切りを同時に要約させる最大数（issue #273） */
export const SOURCE_GUIDE_MAX_CONCURRENCY = 4;

/**
 * ソースガイドの費用の目安で、LLM の呼び出し1回あたりの出力のトークン数（issue #273）
 *
 * 注意: 要約200字程度とトピック3〜6件の JSON を、多めに見積もった値（実測ではない）
 */
export const SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS = 1000;

/**
 * 参考資料の1段落の最大文字数（issue #273）
 *
 * 注意: 段落は、検索結果・読み取り・引用で箇所を指す単位になる。
 *       改行のない長い資料でも箇所を細かく指せるよう、これより長い行は分ける
 */
export const MAX_PARAGRAPH_CHARS = 500;

/** 目次に載せる見出しの最大文字数。これより長い見出しは末尾を省く（issue #273） */
export const MAX_HEADING_CHARS = 24;

/** 資料の検索で、一度に受け付けるキーワードの最大件数（issue #273） */
export const MAX_SEARCH_KEYWORDS = 5;

/** 資料の検索で、1つのキーワードの最大文字数（issue #273） */
export const MAX_SEARCH_KEYWORD_CHARS = 50;

/** 資料の検索で、既定で返す一致の最大件数（issue #273） */
export const DEFAULT_MAX_SEARCH_HITS = 8;

/**
 * 参考資料の全文をチャットに渡すテーマの、資料の合計文字数の上限（issue #273）
 *
 * 注意: これ以下のテーマは全文を毎ターン渡す（全文方式）。超えるテーマは、概要と目次だけを渡し、
 *       本文は AI にツールで検索・読み取りさせる（検索方式）。
 *       登録できる合計の上限（MAX_THEME_DOCUMENT_TOTAL_CHARS）とは別の値である
 */
export const FULL_TEXT_MAX_TOTAL_CHARS = 100_000;

/** 検索方式で AI に渡す目次の、資料ごとの最大件数（issue #273） */
export const MAX_TABLE_OF_CONTENTS_ENTRIES = 100;

/** 検索方式で、AI が1回の読み取りで読める本文の最大文字数（issue #273） */
export const MAX_READ_CHARS = 3000;

/** 検索方式で、1ターンに AI がツールを使える往復の最大回数（issue #273） */
export const MAX_REFERENCE_TOOL_ROUNDS = 2;

/**
 * 型ガード: 値が対応している参考資料の形式かを判定する
 */
export const isThemeDocumentFileType = (
  value: unknown
): value is ThemeDocumentFileType =>
  typeof value === "string" &&
  (THEME_DOCUMENT_FILE_TYPES as readonly string[]).includes(value);

/** 値が空白だけでない文字列かを判定する */
const isNonBlankString = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/**
 * 値をソースガイド（要約と主なトピック）として検証し、前後の空白を除いた形に整える
 *
 * 注意: LLM の出力・管理者の入力・エクスポートファイルの3つの境界で、同じ規則で検証するために使う。
 *       要約は空でない文字列、トピックは空でない文字列の配列（1〜MAX_SOURCE_GUIDE_TOPICS件）。
 *
 * @returns 正しい形ならソースガイド、違えば null
 */
export const parseThemeDocumentSourceGuide = (
  value: unknown
): { summary: string; topics: string[] } | null => {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { summary, topics } = value as Record<string, unknown>;
  if (
    !isNonBlankString(summary) ||
    !Array.isArray(topics) ||
    topics.length === 0 ||
    topics.length > MAX_SOURCE_GUIDE_TOPICS ||
    !topics.every(isNonBlankString)
  ) {
    return null;
  }
  return {
    summary: summary.trim(),
    topics: topics.map((topic) => topic.trim()),
  };
};

/**
 * 参考資料のテキストの文字数を数える
 *
 * 注意: 上限（MAX_THEME_DOCUMENT_TOTAL_CHARS）の判定と表示に使う。
 *       絵文字などのサロゲートペアを2文字と数えないよう、コードポイント単位で数える
 */
export const countThemeDocumentChars = (text: string): number =>
  Array.from(text).length;
