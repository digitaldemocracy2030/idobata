/**
 * LLM の応答から、HTML の文書だけを取り出す
 *
 * 目的: 「以下がHTMLです」のような前置きや、コードブロックの囲み（```）が、イラストまとめの画面に出ないようにする。
 * 仕様: - <!DOCTYPE html> か <html から、最後の </html> までを取り出す
 *       - </html> が無いとき（途中で切れたなど）は、始まりから最後までを、閉じの囲みだけ除いて返す
 *       - 始まりが無いとき（<div> だけを返したなど）は、囲みがあればその中身を、無ければ応答全体を返す
 * 注意: 応答は長く、形も決まっていないので、正規表現で書かない（後戻りで処理が終わらなくなるおそれがある）。
 */
const FENCE = "```";
const HTML_END = "</html>";

/** コードブロックの囲みがあれば、その中身を返す。閉じていなければ最後までを返す */
const withoutFence = (text: string): string => {
  const opening = text.indexOf(FENCE);
  if (opening === -1) return text;
  const firstLineEnd = text.indexOf("\n", opening);
  if (firstLineEnd === -1) return text;
  const closing = text.indexOf(FENCE, firstLineEnd);
  return text.slice(firstLineEnd + 1, closing === -1 ? undefined : closing);
};

/** HTML の文書の始まりの位置。無ければ -1 */
const findDocumentStart = (lowerText: string): number => {
  const doctype = lowerText.indexOf("<!doctype html");
  return doctype === -1 ? lowerText.indexOf("<html") : doctype;
};

/**
 * @param completion - LLM の応答
 * @returns HTML の文書（前後の空白を除く）
 */
export function extractHtmlDocument(completion: string): string {
  const lowerText = completion.toLowerCase();
  const start = findDocumentStart(lowerText);
  if (start === -1) return withoutFence(completion).trim();

  const end = lowerText.lastIndexOf(HTML_END);
  if (end > start) return completion.slice(start, end + HTML_END.length);

  const rest = completion.slice(start).trimEnd();
  return rest.endsWith(FENCE) ? rest.slice(0, -FENCE.length).trimEnd() : rest;
}
