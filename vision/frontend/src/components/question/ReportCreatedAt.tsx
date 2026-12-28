interface ReportCreatedAtProps {
  /** レポートを作った日時（ISO 8601 形式）。無いときや日時として読めないときは、何も出さない */
  createdAt?: string | null;
}

/**
 * レポートのカードの見出しの下に出す、レポートを作った日時（issue #215）
 * 注意: 取り下げの日付（questionWithdrawal.ts）と同じく、端末のタイムゾーンによらず日本時間で表示する。
 */
const ReportCreatedAt = ({ createdAt }: ReportCreatedAtProps) => {
  if (!createdAt) return null;
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;

  const text = date.toLocaleString("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Tokyo",
  });
  return (
    <time
      dateTime={createdAt}
      className="block mt-1 text-sm text-gray-600 print:mb-4"
    >
      {text} に作成
    </time>
  );
};

export default ReportCreatedAt;
