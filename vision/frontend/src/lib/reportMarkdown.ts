/**
 * 生成されたレポート（論点まとめ・意見まとめ）と、論点に紐付いた意見の一覧を Markdown にする（issue #217）
 *
 * 目的: 会の議事録や次の作業にそのまま使えるよう、レポートと意見の一覧をコピー・保存できる文字列にする。
 *       節の順番と「中身のない節は出さない」ことは、画面（DebatePointsContent・OpinionSummaryContent）にそろえる。
 * 注意: - 本文は LLM が作った文（意見も、対話から LLM が抽出した文）なので、Markdown の記号をエスケープする。
 *         見出しやリンク・画像として解釈されると、レポートの形が崩れたり、貼り付けた先で外部の画像が読み込まれたりするため
 *       - 取り下げた論点では、取り下げたことと理由を必ず入れる（画面と同じ。issue #272）
 *       - 意見の一覧には文だけを書く。自分の意見かどうか・関連度・画面の仮の名前（ユーザー1 など）は、
 *         配った先で誤解されるため入れない
 *       - イラスト要約は LLM が作った HTML なので、対象にしない
 */
import { formatWithdrawalDate } from "./questionWithdrawal";

/** レポートの冒頭に書く、どの論点のものかの情報 */
export interface ReportSource {
  themeTitle?: string;
  question: string;
  /** レポートを載せているページの URL */
  url: string;
  withdrawal?: { reason: string; withdrawnAt: string };
}

interface DebateData {
  axes?: {
    title: string;
    options?: { label: string; description: string }[];
  }[];
  agreementPoints?: string[];
  disagreementPoints?: string[];
}

interface ReportExample {
  introduction?: string;
  issues?: { title: string; description: string }[];
}

/**
 * 文を、Markdown の記号として解釈されない1行にする
 * 画面でも改行は空白として表示されるため、改行は空白にそろえる
 */
const toPlainLine = (text: string): string =>
  text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_[\]<>~|]/g, "\\$&")
    // 文字参照（&amp; や &#169; など）として、別の文字に置き換えられる &
    .replace(/&(?=#?[a-z0-9]+;)/gi, "\\&")
    // 行の先頭にあるときだけ、見出し・箇条書き・番号付きリストになる記号
    .replace(/^([#+-])/, "\\$1")
    .replace(/^(\d+)([.)])/, "$1\\$2");

const toList = (points: string[]): string =>
  points.map((point) => `- ${toPlainLine(point)}`).join("\n");

/** 空の部分を除き、空行で区切ってつなげる */
const joinBlocks = (blocks: (string | undefined)[]): string =>
  `${blocks.filter(Boolean).join("\n\n")}\n`;

const buildHeader = (source: ReportSource, reportName: string): string[] => [
  `# ${toPlainLine(source.question)}`,
  [
    source.themeTitle && `- テーマ: ${toPlainLine(source.themeTitle)}`,
    `- 元のページ: <${source.url}>`,
  ]
    .filter(Boolean)
    .join("\n"),
  source.withdrawal
    ? `> この論点は、${formatWithdrawalDate(source.withdrawal.withdrawnAt)}に管理者が取り下げました。理由: ${toPlainLine(source.withdrawal.reason)}`
    : "",
  `## ${reportName}`,
];

/** 論点まとめを Markdown にする */
export function buildDebateMarkdown(
  source: ReportSource,
  { axes = [], agreementPoints = [], disagreementPoints = [] }: DebateData
): string {
  return joinBlocks([
    ...buildHeader(source, "論点まとめ"),
    ...(agreementPoints.length > 0
      ? ["### 合意点", toList(agreementPoints)]
      : []),
    ...(axes.length > 0 ? ["### 主要な論点と対立軸"] : []),
    ...axes.flatMap(({ title, options = [] }) => [
      `#### ${toPlainLine(title)}`,
      options
        .map(
          ({ label, description }) =>
            `- **${toPlainLine(label)}**: ${toPlainLine(description)}`
        )
        .join("\n"),
    ]),
    ...(disagreementPoints.length > 0
      ? ["### そのほかの対立点", toList(disagreementPoints)]
      : []),
  ]);
}

/** 意見まとめを Markdown にする */
export function buildOpinionMarkdown(
  source: ReportSource,
  { introduction = "", issues = [] }: ReportExample
): string {
  return joinBlocks([
    ...buildHeader(source, "意見まとめ"),
    toPlainLine(introduction),
    ...issues.flatMap(({ title, description }) => [
      `### ${toPlainLine(title)}`,
      toPlainLine(description),
    ]),
  ]);
}

/** 論点に紐付いた意見の一覧を Markdown にする。意見の文は、画面と同じ順（関連度の高い順）で渡す */
export function buildOpinionListMarkdown(
  source: ReportSource,
  { problems, solutions }: { problems: string[]; solutions: string[] }
): string {
  return joinBlocks([
    ...buildHeader(source, "意見一覧"),
    ...(problems.length > 0
      ? [`### 課題（${problems.length}件）`, toList(problems)]
      : []),
    ...(solutions.length > 0
      ? [`### 対策（${solutions.length}件）`, toList(solutions)]
      : []),
  ]);
}
