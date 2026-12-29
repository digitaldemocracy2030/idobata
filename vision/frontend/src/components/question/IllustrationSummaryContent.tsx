import { ReactNode, useMemo } from "react";
import {
  buildVisualReportSrcDoc,
  isDisplayableImageSource,
  isHtmlDocument,
} from "../../lib/visualReportDocument";

interface IllustrationSummaryContentProps {
  visualReport?: string | null;
  questionDetail?: {
    visualReport?: string | null;
  } | null;
}

const IllustrationSummaryContent = ({
  visualReport,
  questionDetail,
}: IllustrationSummaryContentProps): ReactNode => {
  // イラスト要約の中身は信頼できない（LLM の返事、または取り込んだファイルの値）。
  // 外部への読み込みとリンクを止めた文書に直してから、iframe に入れる
  const srcDoc = useMemo(
    () =>
      typeof visualReport === "string" && isHtmlDocument(visualReport)
        ? buildVisualReportSrcDoc(visualReport)
        : null,
    [visualReport]
  );

  if (visualReport && typeof visualReport === "string") {
    // HTMLコンテンツの場合
    if (srcDoc !== null) {
      return (
        // 印刷時は高さの固定を外す（iframe の高さは printReport が中身に合わせる）
        <div className="w-full h-[600px] md:h-[800px]" data-print-expand>
          <iframe
            srcDoc={srcDoc}
            className="w-full h-full border-0 rounded-2xl"
            title="イラスト要約"
            sandbox="allow-same-origin"
            referrerPolicy="no-referrer"
          />
        </div>
      );
    }
    // 画像の場合（埋め込みの画像と、このサイトに置いた画像だけ）
    if (isDisplayableImageSource(visualReport)) {
      return (
        <img
          src={visualReport}
          alt="イラスト要約"
          className="max-w-full max-h-full object-contain rounded-2xl"
        />
      );
    }
    // 外部の URL などは、読み込まずに断る
    return (
      <div className="w-full max-w-md md:max-w-2xl h-[300px] md:h-[500px] bg-gray-300 rounded-2xl flex items-center justify-center mx-auto">
        <div className="text-center p-4">
          <span className="text-gray-600 text-sm md:text-lg block">
            このイラスト要約は表示できません
          </span>
        </div>
      </div>
    );
  }

  // 画像がない場合のプレースホルダー
  return (
    <div className="w-full max-w-md md:max-w-2xl h-[300px] md:h-[500px] bg-gray-300 rounded-2xl flex items-center justify-center mx-auto">
      <div className="text-center p-4">
        <span className="text-gray-600 text-sm md:text-lg block mb-2">
          {questionDetail === null
            ? "イラスト画像を読み込み中..."
            : visualReport === null
              ? "イラスト画像はまだ生成されていません"
              : "イラスト画像はまだ生成されていません"}
        </span>
        {questionDetail && visualReport === null && (
          <span className="text-gray-500 text-sm block mt-1">
            より多くの意見が集まるとイラスト要約が生成されます
          </span>
        )}
      </div>
    </div>
  );
};

export default IllustrationSummaryContent;
