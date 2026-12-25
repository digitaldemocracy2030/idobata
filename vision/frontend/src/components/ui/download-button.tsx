/**
 * レポートのダウンロードボタン（Markdown のコピーにも使う）
 *
 * 押せない状態（disabled）では薄く表示し、押しても何も起きない。
 * 印刷したレポートにボタン自身が写らないよう、印刷用CSSが隠す目印（data-print-hide）を付ける。
 */
import { Download, type LucideIcon } from "lucide-react";
import type React from "react";

interface DownloadButtonProps {
  children: React.ReactNode;
  onClick?: () => void;
  /** true のときは押せない（ダウンロードするレポートがない場合など） */
  disabled?: boolean;
  icon?: LucideIcon;
  className?: string;
}

export const DownloadButton: React.FC<DownloadButtonProps> = ({
  children,
  onClick,
  disabled = false,
  icon: Icon = Download,
  className = "",
}) => {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-print-hide
      className={`flex items-center gap-2 px-4 py-2 bg-white border border-blue-500 text-blue-500 rounded-lg hover:bg-blue-50 transition-colors font-bold text-sm md:text-base disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-white ${className}`}
    >
      <Icon className="w-5 h-5 md:w-6 md:h-6" />
      {children}
    </button>
  );
};
