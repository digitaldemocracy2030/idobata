import { Minus, Plus } from "lucide-react";
import { ReactNode, useState } from "react";
import { type PrintSection, printReport } from "../../lib/printReport";
import { DownloadButton } from "../ui";
import ReportCreatedAt from "./ReportCreatedAt";
import ReportMarkdownButtons from "./ReportMarkdownButtons";

interface ReportCardProps {
  title: string;
  downloadButtonText: string;
  /** このカードが表すレポート。ダウンロードボタンで、このレポートだけを印刷にかける */
  printSection: PrintSection;
  /** レポートの設問（重要論点の見出しなど）。保存するファイルの名前に使う */
  printSubject: string;
  /** レポートの Markdown。コピーと保存に使う。未生成のときは undefined */
  markdown: string | undefined;
  /** レポートを作った日時（ISO 8601 形式）。レポートが無いときは渡さない */
  createdAt?: string | null;
  children: ReactNode;
  className?: string;
  isEmpty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
}

const ReportCard = ({
  title,
  downloadButtonText,
  printSection,
  printSubject,
  markdown,
  createdAt,
  children,
  className = "",
  isEmpty = false,
  emptyTitle = "まだ生成されていません",
  emptyDescription = "多くの対話が集まると、論点をまとめたレポートが表示されるようになります。",
}: ReportCardProps) => {
  const [isExpanded, setIsExpanded] = useState(false);

  const toggleExpanded = () => {
    setIsExpanded(!isExpanded);
  };

  return (
    <div
      className={`bg-gray-100 rounded-xl p-4 md:p-6 mb-6 ${className}`}
      data-print-section={printSection}
      data-print-empty={isEmpty || undefined}
    >
      <div className="flex flex-col lg:flex-row lg:justify-between lg:items-center gap-4 mb-6">
        {/* grow は、横並びになる幅の用紙でも、印刷の見出しの下線を用紙の幅いっぱいに引くため */}
        <div className="shrink-0 grow">
          <h3 className="text-xl md:text-2xl font-bold text-gray-800">
            {title}
          </h3>
          <ReportCreatedAt createdAt={createdAt} />
        </div>
        <div
          data-print-hide
          className="flex flex-wrap items-center lg:justify-end gap-2"
        >
          <ReportMarkdownButtons
            markdown={markdown}
            subject={printSubject}
            reportName={title}
          />
          <DownloadButton
            onClick={() => printReport(printSection, printSubject)}
            disabled={isEmpty}
          >
            {downloadButtonText}
          </DownloadButton>
        </div>
      </div>

      <div className="bg-white rounded-2xl p-4 md:p-8 relative">
        {isEmpty ? (
          // Empty state
          <div className="flex flex-col items-center justify-center gap-4 py-8">
            <div className="flex flex-col gap-2 text-center">
              <h4 className="text-xl font-bold text-zinc-500 leading-10 tracking-wide">
                {emptyTitle}
              </h4>
              <p className="text-base text-zinc-500 leading-8 tracking-wide">
                {emptyDescription}
              </p>
            </div>
          </div>
        ) : (
          // Normal content
          <>
            <div
              data-print-expand
              className={`${isExpanded ? "" : "h-[200px] md:h-[280px]"} overflow-hidden`}
            >
              {children}
            </div>

            {/* グラデーションオーバーレイ（展開時は非表示） */}
            {!isExpanded && (
              <div
                data-print-hide
                className="absolute bottom-12 left-0 w-full h-[100px] bg-gradient-to-t from-white to-transparent pointer-events-none"
              />
            )}

            {/* すべて読む/閉じるボタン */}
            <div className="flex justify-center w-full mt-4" data-print-hide>
              <button
                type="button"
                className="flex justify-center items-center gap-1 cursor-pointer bg-transparent border-none p-0 relative z-10 group"
                onClick={toggleExpanded}
                aria-label={isExpanded ? "閉じる" : "すべて読む"}
              >
                {isExpanded ? (
                  <>
                    <Minus className="w-6 h-6 text-blue-500" />
                    <span className="text-blue-500 font-bold relative">
                      閉じる
                      <span className="absolute bottom-0 left-0 w-0 h-0.5 bg-blue-500 transition-all duration-200 group-hover:w-full" />
                    </span>
                  </>
                ) : (
                  <>
                    <Plus className="w-6 h-6 text-blue-500" />
                    <span className="text-blue-500 font-bold relative">
                      すべて読む
                      <span className="absolute bottom-0 left-0 w-0 h-0.5 bg-blue-500 transition-all duration-200 group-hover:w-full" />
                    </span>
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default ReportCard;
