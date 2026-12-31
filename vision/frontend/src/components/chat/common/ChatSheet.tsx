import { Bot, Loader2 } from "lucide-react";
import type React from "react";
import { useEffect, useId, useRef, useState } from "react";
import { useDraggable } from "../../../hooks/useDraggable";
import { MAX_CHAT_MESSAGE_LENGTH } from "../../../lib/chatMessageLength";
import { isImeKeyDown } from "../../../lib/ime";
import { UserMessage } from "../../../types";
import { Button } from "../../ui/button";
import {
  ChatSheet as BaseChatSheet,
  ChatSheetContent,
  ChatSheetTitle,
} from "../../ui/chat/chat-sheet";
import { useChat } from "./ChatProvider";
import { ChatStarters } from "./ChatStarters";
import ExtendedChatHistory from "./ExtendedChatHistory";

interface ChatSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * 参加者の発言を送る。送れず、同じ文を送り直してよいときだけ false を返す
   * （その文を入力欄に戻し、打ち直さずに送れるようにする）
   */
  onSendMessage?: (message: string) => Promise<boolean>;
  isDesktop?: boolean;
  disabled?: boolean;
  disabledMessage?: string;
  /**
   * 会話の始め方の案内（issue #204）を出してよいか。保存された会話の読み込みが終わったら true にする。
   * true でも、参加者の発言があるときと、コメントを受け付けないときは出さない
   */
  showStarters?: boolean;
  /** 抜き出した意見を、管理者が確かめてから載せるテーマか（Issue #512）。公開の範囲の案内を変える */
  isReviewedBeforePublication?: boolean;
}

export const ChatSheet: React.FC<ChatSheetProps> = ({
  isOpen,
  onClose,
  onSendMessage,
  isDesktop = false,
  disabled = false,
  disabledMessage = "このテーマではコメントが無効化されています",
  showStarters = false,
  isReviewedBeforePublication = false,
}) => {
  const { messages, addMessage } = useChat();
  const [inputValue, setInputValue] = useState("");
  const [isSending, setIsSending] = useState(false);
  const { height } = useDraggable({
    minHeight: 400,
    maxHeight: window.innerHeight * 0.9,
    initialHeight: window.innerHeight * 0.75,
  });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const noticeId = useId();
  const lengthNoticeId = useId();
  const isTooLong = inputValue.length > MAX_CHAT_MESSAGE_LENGTH;

  useEffect(() => {
    if (!isSending && isOpen && inputRef.current && !disabled) {
      inputRef.current.focus();
    }
  }, [isSending, isOpen, disabled]);

  /** 入力欄の高さを、中の文に合わせる */
  const resizeInput = () => {
    const textarea = inputRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 128)}px`;
  };

  /** 送れなかった文を入力欄に戻す。待っている間に次の文を打ち始めていたら、そちらを残す */
  const restoreInput = (message: string) => {
    if (inputRef.current?.value) return;
    setInputValue(message);
    requestAnimationFrame(resizeInput);
  };

  const sendMessage = async (message: string) => {
    setIsSending(true);
    // AI の返事を待つ間も、次の文を打てるようにする
    setTimeout(() => {
      setIsSending(false);
    }, 1000);

    if (!onSendMessage) {
      addMessage(message, "user");
      return;
    }
    try {
      const isSent = await onSendMessage(message);
      if (!isSent) restoreInput(message);
    } catch (error) {
      console.error("Error sending message:", error);
      restoreInput(message);
    }
  };

  const handleSendMessage = () => {
    if (inputValue.trim() && !isTooLong && !isSending) {
      const message = inputValue;
      setInputValue("");

      // Reset textarea height
      if (inputRef.current) {
        inputRef.current.style.height = "48px";
      }

      sendMessage(message);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputValue(e.target.value);
    resizeInput();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // IME の変換を確定する Enter では送信しない（Mac の Safari では isComposing が false になる）
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !isSending &&
      !isImeKeyDown(e.nativeEvent)
    ) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // 長すぎる文は、切り詰めずに残して知らせる（貼り付けた文の後ろが、気づかないうちに消えないように。issue #653）
  // 文が出たときに読み上げられるよう、外側の要素（output。role は status）はいつも置いておく
  const renderLengthNotice = () => (
    <output id={lengthNoticeId} className="block">
      {isTooLong && (
        <p className="px-4 pb-2 text-sm text-red-600">
          1回に送れるのは{MAX_CHAT_MESSAGE_LENGTH.toLocaleString("ja-JP")}
          字までです。短くするか、分けて送ってください。
          {/* 1 文字ごとに読み上げられないよう、いまの文字数は読み上げの対象から外す */}
          <span aria-hidden="true">
            （いま{inputValue.length.toLocaleString("ja-JP")}字）
          </span>
        </p>
      )}
    </output>
  );

  const renderDisabledState = () => (
    <div className="p-4 bg-gray-100 text-gray-500 text-center border-t">
      <p>{disabledMessage}</p>
    </div>
  );

  // 参加者がまだ発言していないときだけ、会話の始め方の案内を出す（issue #204）
  const renderStarters = () =>
    showStarters &&
    !disabled &&
    !messages.some((message) => message instanceof UserMessage) && (
      <ChatStarters onSelect={sendMessage} disabled={isSending} />
    );

  // 書く前に、抜き出された意見がほかの人にも見えることを知らせる（Issue #512）
  // 会話そのものはほかの参加者に見えないので、「内容が公開される」とは書かない
  const renderPublicationNotice = () => (
    <p id={noticeId} className="mt-2 px-1 text-xs text-gray-600">
      {isReviewedBeforePublication
        ? "AIが抜き出した短い意見は、管理者が確かめてから、このサイトを見る人に表示されます。"
        : "AIが抜き出した短い意見は、このサイトを見る人に表示されます。"}
      名前や連絡先は書かないでください。
    </p>
  );

  // For desktop view, we don't use the sheet component
  if (isDesktop) {
    return (
      <div className="flex flex-col h-full bg-gradient-to-br from-[#E1EAFB] to-[#E5F5F7]">
        {/* AI Chat Header - Fixed at top */}
        <div className="flex items-center gap-2 p-3 bg-white border-b border-gray-200 flex-shrink-0">
          <div className="flex items-center justify-center">
            <Bot className="w-6 h-6 text-blue-500" />
          </div>
          <h2 className="text-base font-semibold text-gray-800">
            AIチャット対話
          </h2>
        </div>

        {/* Chat Messages Area - Scrollable middle section */}
        <div className="flex-1 overflow-auto px-3 py-2 space-y-2">
          <ExtendedChatHistory messages={messages} />
          {renderStarters()}
        </div>

        {/* Input Area - Fixed at bottom */}
        <div className="flex-shrink-0 bg-gradient-to-br from-[#E1EAFB] to-[#E5F5F7] border-t border-gray-200">
          {disabled ? (
            renderDisabledState()
          ) : (
            <div className="px-4 pb-4 pt-2">
              <div className="bg-white rounded-2xl border border-gray-400 pb-3 focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500">
                <textarea
                  value={inputValue}
                  onChange={handleInputChange}
                  onKeyDown={handleKeyDown}
                  placeholder="ここに入力"
                  aria-label="AIへのメッセージ"
                  aria-invalid={isTooLong}
                  aria-describedby={
                    isTooLong ? `${lengthNoticeId} ${noticeId}` : noticeId
                  }
                  className="w-full px-4 py-3 bg-white border-0 rounded-2xl focus:outline-none text-base resize-none min-h-12 max-h-32 text-gray-700 placeholder-gray-400"
                  disabled={isSending}
                  rows={1}
                  style={{ height: "48px", overflow: "hidden" }}
                  ref={inputRef}
                />
                {renderLengthNotice()}
                <div className="flex justify-between items-end px-3">
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-gray-600 border-gray-300 hover:bg-gray-50 rounded-full px-3 py-1 text-sm h-8 font-medium"
                      onClick={() => onSendMessage?.("テーマを変える")}
                    >
                      テーマを変える
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-gray-600 border-gray-300 hover:bg-gray-50 rounded-full px-3 py-1 text-sm h-8 font-medium"
                      onClick={() => onSendMessage?.("対話を終わる")}
                    >
                      対話を終わる
                    </Button>
                  </div>
                  <Button
                    onClick={handleSendMessage}
                    className="bg-blue-500 hover:bg-blue-600 text-white rounded-lg w-10 h-10 flex items-center justify-center text-xl font-bold shadow-sm flex-shrink-0"
                    disabled={!inputValue.trim() || isTooLong || isSending}
                    aria-label="送信"
                  >
                    {isSending ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      "↑"
                    )}
                  </Button>
                </div>
              </div>
              {renderPublicationNotice()}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Mobile view uses the sheet component
  return (
    <BaseChatSheet open={isOpen} onOpenChange={onClose}>
      <ChatSheetContent
        className="p-0 h-auto rounded-t-xl overflow-hidden bg-gradient-to-br from-[#E1EAFB] to-[#E5F5F7] flex flex-col"
        style={{ height: `${height}px` }}
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          if (!disabled) inputRef.current?.focus();
        }}
      >
        {/* AI Chat Header - Fixed at top */}
        <div className="flex items-center gap-2 p-3 bg-white border-b border-gray-200 flex-shrink-0">
          <div className="flex items-center justify-center">
            <Bot className="w-6 h-6 text-blue-500" />
          </div>
          <ChatSheetTitle className="text-base font-semibold text-gray-800">
            AIチャット対話
          </ChatSheetTitle>
        </div>

        {/* Chat Messages Area - Scrollable middle section */}
        <div className="flex-1 overflow-auto px-3 py-2 space-y-2">
          <ExtendedChatHistory messages={messages} />
          {renderStarters()}
        </div>

        {/* Input Area - Fixed at bottom */}
        <div className="flex-shrink-0 bg-gradient-to-br from-[#E1EAFB] to-[#E5F5F7] border-t border-gray-200">
          {disabled ? (
            renderDisabledState()
          ) : (
            <div className="px-4 pb-4 pt-2">
              <div className="bg-white rounded-2xl border border-gray-400 pb-3 focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500">
                <textarea
                  value={inputValue}
                  onChange={handleInputChange}
                  onKeyDown={handleKeyDown}
                  placeholder="ここに入力"
                  aria-label="AIへのメッセージ"
                  aria-invalid={isTooLong}
                  aria-describedby={
                    isTooLong ? `${lengthNoticeId} ${noticeId}` : noticeId
                  }
                  className="w-full px-4 py-3 bg-white border-0 rounded-2xl focus:outline-none text-base resize-none min-h-12 max-h-32 text-gray-700 placeholder-gray-400"
                  disabled={isSending}
                  rows={1}
                  style={{ height: "48px", overflow: "hidden" }}
                  ref={inputRef}
                />
                {renderLengthNotice()}
                <div className="flex justify-between items-end px-3">
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-gray-600 border-gray-300 hover:bg-gray-50 rounded-full px-3 py-1 text-sm h-7 font-medium"
                      onClick={() => onSendMessage?.("テーマを変える")}
                    >
                      テーマを変える
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-gray-600 border-gray-300 hover:bg-gray-50 rounded-full px-3 py-1 text-sm h-7 font-medium"
                      onClick={() => onSendMessage?.("対話を終わる")}
                    >
                      対話を終わる
                    </Button>
                  </div>
                  <Button
                    onClick={handleSendMessage}
                    className="bg-blue-500 hover:bg-blue-600 text-white rounded-lg w-10 h-10 flex items-center justify-center text-xl font-bold shadow-sm flex-shrink-0"
                    disabled={!inputValue.trim() || isTooLong || isSending}
                    aria-label="送信"
                  >
                    {isSending ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      "↑"
                    )}
                  </Button>
                </div>
              </div>
              {renderPublicationNotice()}
            </div>
          )}
        </div>
      </ChatSheetContent>
    </BaseChatSheet>
  );
};
