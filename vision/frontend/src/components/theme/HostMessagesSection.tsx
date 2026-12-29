/**
 * 主催者からの返事と、結果の使い道のセクション（Issue #638）
 *
 * 目的: 参加者が、自分たちの意見を誰が受け止め、何に使い、その後どうなったかを読めるようにする。
 * 仕様: - 書かれた欄だけを、更新日と一緒に出す。返事があれば、使い道より先に出す
 *       - 使い道だけが書かれた「終了」のテーマには、返事が出る場所を知らせる。「まだありません」と書かないのは、
 *         使い道を正直に書いた会だけが、約束を守っていないように見えるのを避けるため。何も決めない会や、
 *         論点を作る間だけ「終了」にした会でも、間違いにならない文にする
 *       - どちらも書かれていなければ、何も表示しない
 */
import { formatWithdrawalDate } from "../../lib/questionWithdrawal";
import type { Theme } from "../../types";
import SectionHeading from "../common/SectionHeading";

/** 使い道だけが書かれた「終了」のテーマに出す案内 */
const REPLY_NOTE = "主催者からの返事が書かれると、このページに表示されます。";

export interface HostMessagesSectionProps {
  theme: Pick<
    Theme,
    | "status"
    | "resultUsage"
    | "resultUsageUpdatedAt"
    | "hostReply"
    | "hostReplyUpdatedAt"
  >;
}

const HostMessage = ({
  title,
  text,
  updatedAt,
  note,
}: {
  title: string;
  text: string;
  updatedAt?: string | null;
  /** 文の下に添える案内（省略可） */
  note?: string;
}) => (
  <div className="mb-8">
    <SectionHeading title={title} />
    <div className="rounded-lg border border-zinc-200 bg-white p-4">
      <p className="whitespace-pre-line break-words text-base leading-8 text-zinc-800">
        {text}
      </p>
      {updatedAt && (
        <p className="mt-2 text-sm text-zinc-500">
          更新日: {formatWithdrawalDate(updatedAt)}
        </p>
      )}
      {note && <p className="mt-2 text-sm text-zinc-600">{note}</p>}
    </div>
  </div>
);

const HostMessagesSection = ({ theme }: HostMessagesSectionProps) => (
  <>
    {theme.hostReply && (
      <HostMessage
        title="主催者からの返事"
        text={theme.hostReply}
        updatedAt={theme.hostReplyUpdatedAt}
      />
    )}
    {theme.resultUsage && (
      <HostMessage
        title="結果の使い道"
        text={theme.resultUsage}
        updatedAt={theme.resultUsageUpdatedAt}
        note={
          theme.status === "closed" && !theme.hostReply ? REPLY_NOTE : undefined
        }
      />
    )}
  </>
);

export default HostMessagesSection;
