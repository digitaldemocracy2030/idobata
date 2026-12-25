/**
 * レポートを Markdown でコピー・保存するボタン（issue #217）
 *
 * コピーの結果はボタンの下に数秒だけ出す。失敗したときは、代わりに保存を勧める。
 */
import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { copyText, saveMarkdownFile, toSafeFileName } from "../../lib/saveText";
import { DownloadButton } from "../ui";

/** コピーの結果を出しておく時間（ミリ秒） */
const RESULT_DURATION_MS = 4000;

const RESULT_MESSAGES = {
  copied: "コピーしました",
  failed: "コピーできませんでした。「Markdownで保存」を使ってください",
} as const;

interface ReportMarkdownButtonsProps {
  /** レポートの Markdown。未生成のときは undefined で、ボタンを押せなくする */
  markdown: string | undefined;
  /** レポートの設問（重要論点の見出しなど）。ファイル名「設問_レポート名.md」に使う */
  subject: string;
  /** レポートの名前（論点まとめ など） */
  reportName: string;
}

const ReportMarkdownButtons = ({
  markdown,
  subject,
  reportName,
}: ReportMarkdownButtonsProps) => {
  // 続けて押しても表示時間を数え直せるよう、押すたびに新しいオブジェクトにする
  const [result, setResult] = useState<{
    type: keyof typeof RESULT_MESSAGES;
  } | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), RESULT_DURATION_MS);
    return () => clearTimeout(timer);
  }, [result]);

  const handleCopy = async () => {
    if (markdown === undefined) return;
    setResult({ type: (await copyText(markdown)) ? "copied" : "failed" });
  };

  const handleSave = () => {
    if (markdown === undefined) return;
    saveMarkdownFile(`${toSafeFileName(subject)}_${reportName}`, markdown);
  };

  return (
    <>
      <DownloadButton
        onClick={handleCopy}
        disabled={markdown === undefined}
        icon={Copy}
      >
        Markdownをコピー
      </DownloadButton>
      <DownloadButton onClick={handleSave} disabled={markdown === undefined}>
        Markdownで保存
      </DownloadButton>
      <output
        data-print-hide
        className={
          result
            ? "order-last w-full text-sm text-gray-700 lg:text-right"
            : "sr-only"
        }
      >
        {result && RESULT_MESSAGES[result.type]}
      </output>
    </>
  );
};

export default ReportMarkdownButtons;
