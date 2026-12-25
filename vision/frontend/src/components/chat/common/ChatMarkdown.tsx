import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * AI の発言の中で、参考資料のボタンにする表記に一致する正規表現
 * - 1・2番目のグループ: 参考資料名を囲む括弧付きの表記（『資料名』または「資料名」）。AI は両方の括弧を使うため
 * - 3番目のグループ: 引用のラベル（[資料N-段落M] の角括弧の中。issue #273）
 */
const REFERENCE_MENTION = /『([^』]+)』|「([^」]+)」|\[(資料\d+-段落\d+)\]/g;

/** 発言の中の、参考資料を指す表記。資料名か引用のラベルのどちらか */
export type ReferenceMention =
  | { type: "document"; name: string }
  | { type: "citation"; label: string };

/** 参考資料を指す表記を押したときの操作と、ボタンの説明 */
export interface ReferenceLink {
  onClick: () => void;
  ariaLabel: string;
}

/** 表記からリンクを引く。リンクにしない表記（一覧に無い資料名など）は null */
export type ResolveReference = (
  mention: ReferenceMention
) => ReferenceLink | null;

/** Markdown の構文木のうち、ここで使う部分 */
interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  data?: { hName: string; hProperties: Record<string, string> };
}

/** 文字の並びを、改行と、参考資料のボタンにする表記で区切る */
function splitText(
  value: string,
  resolveReference: ResolveReference
): MarkdownNode[] {
  const nodes: MarkdownNode[] = [];
  const pushText = (text: string) => {
    text.split("\n").forEach((line, index) => {
      if (index > 0) nodes.push({ type: "break" });
      if (line) nodes.push({ type: "text", value: line });
    });
  };

  let lastIndex = 0;
  // 正規表現の検索位置（lastIndex）を呼び出しごとに独立させるため、毎回作り直す
  const pattern = new RegExp(REFERENCE_MENTION.source, "g");
  for (
    let match = pattern.exec(value);
    match !== null;
    match = pattern.exec(value)
  ) {
    const label = match[3];
    const name = match[1] ?? match[2];
    const isLink =
      resolveReference(
        label !== undefined
          ? { type: "citation", label }
          : { type: "document", name }
      ) !== null;
    if (!isLink) {
      // 資料名ではない「」『』の中にある引用のラベルを見落とさないよう、括弧の直後から探し直す
      if (label === undefined) pattern.lastIndex = match.index + 1;
      continue;
    }
    pushText(value.slice(lastIndex, match.index));
    nodes.push({
      type: "referenceMention",
      data: {
        hName: "button",
        hProperties:
          label !== undefined
            ? { "data-citation": label }
            : { "data-document": name },
      },
      children: [{ type: "text", value: match[0] }],
    });
    lastIndex = match.index + match[0].length;
  }
  pushText(value.slice(lastIndex));
  return nodes;
}

/**
 * チャットの発言に合わせて Markdown の読み方を変える remark のプラグイン
 *
 * 目的: Markdown のつもりで書かれていない文が、消えたり別の見た目になったりするのを防ぐ。
 * 内容: - 1つだけの改行も改行として表示する（Markdown では空白になる）
 *       - 参考資料を指す表記をボタンに置き換える
 *       - 次の構文を使わない: リンクの定義（「[資料1-段落2]: 」で始まる行が消える）、HTML、
 *         行頭の空白4つによるコード、文の次の行の「---」による見出し
 */
function remarkChatMessage(
  this: { data: () => object },
  { resolveReference }: { resolveReference: ResolveReference }
) {
  const data = this.data() as { micromarkExtensions?: object[] };
  data.micromarkExtensions = [
    ...(data.micromarkExtensions ?? []),
    {
      disable: {
        null: [
          "definition",
          "htmlFlow",
          "htmlText",
          "codeIndented",
          "setextUnderline",
        ],
      },
    },
  ];

  const transform = (node: MarkdownNode) => {
    node.children = node.children?.flatMap((child) => {
      if (child.type === "text") {
        return splitText(child.value ?? "", resolveReference);
      }
      transform(child);
      return [child];
    });
  };
  return transform;
}

/** 見出しは、ページの見出しの構造に混ざらないよう、太字の段落として出す */
const ChatHeading: Components["p"] = ({ children }) => (
  <p className="font-bold">{children}</p>
);

/**
 * AI が書いた URL は、押せるリンクにも画像にもせず、文字で出す
 *
 * AI には他の参加者の意見や参考資料も渡るため、そこに書かれた文に誘導されて URL を書くことがある。
 * 画像は、表示しただけで外部のサーバーに通信してしまう。
 */
const UrlText = ({
  label,
  url,
}: { label: React.ReactNode; url: string | undefined }) => (
  <>
    {label}
    {url && url !== label && ` (${url})`}
  </>
);

const COMPONENTS: Components = {
  h1: ChatHeading,
  h2: ChatHeading,
  h3: ChatHeading,
  h4: ChatHeading,
  h5: ChatHeading,
  h6: ChatHeading,
  a: ({ children, href }) => <UrlText label={children} url={href} />,
  img: ({ alt, src }) => (
    <UrlText label={alt} url={typeof src === "string" ? src : undefined} />
  ),
  ul: ({ children }) => (
    <ul className="list-disc pl-5 space-y-1">{children}</ul>
  ),
  ol: ({ children, start }) => (
    <ol className="list-decimal pl-5 space-y-1" start={start}>
      {children}
    </ol>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-4 border-gray-300 pl-3 space-y-2">
      {children}
    </blockquote>
  ),
  code: ({ children }) => (
    <code className="bg-gray-100 px-1 rounded">{children}</code>
  ),
  pre: ({ children }) => (
    <pre className="bg-gray-100 p-2 rounded overflow-x-auto">{children}</pre>
  ),
  // 列の多い表は、吹き出しの中で横にスクロールさせる
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table className="border-collapse">{children}</table>
    </div>
  ),
  th: ({ children, style }) => (
    <th
      className="border border-gray-300 bg-gray-100 px-2 py-1 min-w-20 text-left"
      style={style}
    >
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td
      className="border border-gray-300 px-2 py-1 min-w-20 align-top"
      style={style}
    >
      {children}
    </td>
  ),
};

interface ChatMarkdownProps {
  content: string;
  resolveReference: ResolveReference;
}

/** AI の発言を、Markdown を整形して表示する（issue #203） */
export function ChatMarkdown({ content, resolveReference }: ChatMarkdownProps) {
  const remarkPlugins = [
    // 「10~20人、5~6月」のような範囲の「~」を、取り消し線にしない
    [remarkGfm, { singleTilde: false }],
    [remarkChatMessage, { resolveReference }],
  ] as Options["remarkPlugins"];

  return (
    <div className="space-y-2 whitespace-normal">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        components={{
          ...COMPONENTS,
          button: ({ children, ...props }) => {
            const { "data-citation": label, "data-document": name } =
              props as Record<string, unknown>;
            const link = resolveReference(
              typeof label === "string"
                ? { type: "citation", label }
                : { type: "document", name: String(name) }
            );
            if (!link) return <>{children}</>;
            return (
              <button
                type="button"
                onClick={link.onClick}
                aria-label={link.ariaLabel}
                className="text-blue-600 underline underline-offset-2 hover:text-blue-800"
              >
                {children}
              </button>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
