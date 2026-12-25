/**
 * 文字列のコピーと、ファイルとしての保存
 *
 * 注意: navigator.clipboard は、HTTPS か localhost のページでしか使えない。組織の中で HTTP のまま動かしている
 *       環境でもコピーできるよう、使えないときは選択範囲をコピーする古い方法に切り替える。
 */

/** ファイル名の、拡張子を除いた長さの上限（文字数）。長い設問でも、多くの OS の上限（255 バイト）に収める */
const MAX_FILE_NAME_LENGTH = 70;

/** 保存用の URL を破棄するまでの時間（ミリ秒）。すぐに破棄すると、保存が始まらないブラウザがあるため */
const REVOKE_DELAY_MS = 10_000;

const copyBySelection = (text: string): boolean => {
  const previousFocus = document.activeElement;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus();
  }
};

/** クリップボードにコピーする。コピーできたら true を返す */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 許可されていないときなど。下の方法を試す
    }
  }
  return copyBySelection(text);
}

/** ファイル名に使えない文字を置き換え、長すぎる名前を切り詰める */
export const toSafeFileName = (name: string): string =>
  Array.from(name.replace(/[\\/:*?"<>|\p{Cc}]/gu, "_").trim())
    .slice(0, MAX_FILE_NAME_LENGTH)
    .join("");

/** Markdown のファイルとして保存する */
export function saveMarkdownFile(baseName: string, markdown: string): void {
  const url = URL.createObjectURL(
    new Blob([markdown], { type: "text/markdown;charset=utf-8" })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${baseName}.md`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
