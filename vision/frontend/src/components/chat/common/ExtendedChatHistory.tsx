import { CheckCircle2, ChevronDown } from "lucide-react";
import { useEffect, useRef } from "react";
import { cn } from "../../../lib/utils";
import {
  Message,
  type ReferenceCitation,
  SystemMessage,
  SystemNotification,
  UserMessage,
} from "../../../types";
import { useOptionalReferenceDocuments } from "../../theme/ReferenceDocumentsProvider";
import { ChatMarkdown, type ResolveReference } from "./ChatMarkdown";
import { StreamingText } from "./StreamingText";

/**
 * 通知（SystemNotification）を、会話の邪魔にならない小さな灰色の1行で表示する。
 *
 * detail を持つ通知（課題・解決策の登録など）は、content を見出しにした開閉式にし、
 * 押したときだけ全文を表示する。detail が無い通知は content だけを表示する。
 *
 * 注意: summary に display（inline-flex）を指定すると、ブラウザ標準の「▶」の目印が消える。
 *       押せることが分かるよう、見出しの末尾に開閉の向きを示す「⌄」を置き、開くと上向きにする。
 *       チャットの末尾の通知を開くと全文が入力欄の陰に隠れるため、開いたときは全文が見える位置まで
 *       スクロールする（閉じたときはスクロールしない）。
 */
function NotificationLine({
  notification,
}: { notification: SystemNotification }) {
  if (notification.detail === undefined) {
    return (
      <div className="text-xs text-gray-500 text-center">
        {notification.isStreaming ? (
          <StreamingText content={notification.content} />
        ) : (
          notification.content
        )}
      </div>
    );
  }

  return (
    <details
      className="group text-xs text-gray-500 text-center"
      onToggle={(event) => {
        if (event.currentTarget.open) {
          event.currentTarget.scrollIntoView({
            behavior: "smooth",
            block: "nearest",
          });
        }
      }}
    >
      <summary className="inline-flex items-center gap-1 cursor-pointer select-none hover:text-gray-700">
        <CheckCircle2
          className="w-3.5 h-3.5 shrink-0 text-green-600"
          aria-hidden="true"
        />
        {notification.content}
        <ChevronDown
          data-testid="disclosure-indicator"
          className="w-3.5 h-3.5 shrink-0 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <p className="mt-1 px-3 py-2 text-left whitespace-pre-wrap bg-gray-50 border border-gray-200 rounded-lg text-gray-600">
        {notification.detail}
      </p>
    </details>
  );
}

/**
 * AI の発言を、Markdown を整形して表示する。テーマの参考資料に登録された『資料名』（「資料名」も可）は、参考資料のドロワーを開くボタンにする（issue #222）。
 * 発言に付いた引用のラベル（[資料N-段落M]）は、引用した段落を開くボタンにする（issue #273）
 *
 * 注意: 参考資料の一覧に無い名前、発言の引用に無いラベル、削除済みの資料を指す引用、
 *       参考資料の Provider の外では、文章のまま表示する。
 */
function SystemMessageContent({
  content,
  referenceCitations,
}: {
  content: string;
  referenceCitations: ReferenceCitation[] | undefined;
}) {
  const referenceDocuments = useOptionalReferenceDocuments();

  const resolveReference: ResolveReference = (mention) => {
    if (referenceDocuments === null) return null;
    if (mention.type === "citation") {
      const citation = referenceCitations?.find(
        (candidate) => candidate.label === mention.label
      );
      // 引用は資料の ID で引く（同じ名前の資料があっても取り違えないため）
      const document = referenceDocuments.documents.find(
        (candidate) => candidate._id === citation?.documentId
      );
      if (!citation || !document) return null;
      return {
        onClick: () => referenceDocuments.openCitation(document, citation),
        ariaLabel: `参考資料「${document.fileName}」の引用した箇所を開く`,
      };
    }
    const document = referenceDocuments.documents.find(
      (candidate) => candidate.fileName === mention.name
    );
    if (!document) return null;
    return {
      onClick: () => referenceDocuments.openDocument(document),
      ariaLabel: `参考資料「${document.fileName}」を開く`,
    };
  };

  return <ChatMarkdown content={content} resolveReference={resolveReference} />;
}

interface ExtendedChatHistoryProps {
  messages: Message[];
}

function ExtendedChatHistory({ messages }: ExtendedChatHistoryProps) {
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const sortedMessages = [...messages].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime()
  );

  return (
    <div className="flex-grow px-3 py-2 xl:px-4 xl:py-3 overflow-y-auto space-y-2 xl:space-y-3 custom-scrollbar">
      {sortedMessages.map((msg, index) => (
        <div
          key={`${msg.createdAt.toISOString()}-${index}`}
          className={cn("animate-fade-in mb-2", {
            "flex justify-end": msg instanceof UserMessage,
            "flex justify-start": msg instanceof SystemMessage,
            "flex justify-center": msg instanceof SystemNotification,
          })}
        >
          <div
            className={cn("flex flex-col max-w-[95%]", {
              "items-end": msg instanceof UserMessage,
              "items-start": msg instanceof SystemMessage,
              "items-center": msg instanceof SystemNotification,
            })}
          >
            {msg instanceof SystemNotification ? (
              <NotificationLine notification={msg} />
            ) : (
              <div
                className={cn(
                  "inline-block max-w-full py-2 px-3 xl:py-3 xl:px-4 break-words",
                  {
                    "bg-blue-600 text-white rounded-2xl rounded-tr-sm":
                      msg instanceof UserMessage,
                    "bg-white border border-gray-200 text-gray-800 rounded-2xl rounded-tl-sm":
                      msg instanceof SystemMessage,
                  }
                )}
              >
                <div className="text-sm xl:text-base whitespace-pre-wrap leading-tight xl:leading-normal">
                  {msg.isStreaming ? (
                    <StreamingText content={msg.content} />
                  ) : msg instanceof SystemMessage ? (
                    <SystemMessageContent
                      content={msg.content}
                      referenceCitations={msg.referenceCitations}
                    />
                  ) : (
                    msg.content
                  )}
                </div>
              </div>
            )}
            {/* タイムスタンプは表示しない */}
          </div>
        </div>
      ))}
      <div ref={messagesEndRef} />
    </div>
  );
}

export default ExtendedChatHistory;
