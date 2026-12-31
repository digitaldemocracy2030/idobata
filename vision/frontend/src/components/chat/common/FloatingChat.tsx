import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { useMediaQuery } from "../../../hooks/useMediaQuery";
import { CHAT_PANEL_CLASSES } from "../../../lib/chatPanelConstants";
import type { MessageType, ReferenceCitation } from "../../../types";
import { FloatingChatButton } from "../mobile/FloatingChatButton";
import { ChatProvider, useChat } from "./ChatProvider";
import { ChatSheet } from "./ChatSheet";

interface FloatingChatProps {
  /** 参加者の発言を送る。送れず、同じ文を送り直してよいときだけ false を返す */
  onSendMessage?: (message: string) => Promise<boolean>;
  onClose?: () => void;
  onOpen?: () => void;
  disabled?: boolean;
  disabledMessage?: string;
  /** 会話の始め方の案内を出してよいか（issue #204）。詳しくは ChatSheet の showStarters */
  showStarters?: boolean;
  /** 抜き出した意見を、管理者が確かめてから載せるテーマか（Issue #512）。入力欄の下の案内を変える */
  isReviewedBeforePublication?: boolean;
}

export interface FloatingChatRef {
  /**
   * メッセージを追加する。detail は「system-message」（通知）でだけ使い、通知を開いたときに表示する
   * referenceCitations は「system」（AI の発言）でだけ使い、引用のラベルをボタンにする（issue #273）
   */
  addMessage: (
    content: string,
    type: MessageType,
    detail?: string,
    referenceCitations?: ReferenceCitation[]
  ) => void;
  startStreamingMessage: (content: string, type: MessageType) => string;
  updateStreamingMessage: (id: string, content: string) => void;
  endStreamingMessage: (id: string) => void;
  clearMessages: () => void;
  /**
   * チャットを開く（スマートフォン幅で閉じている場合）。デスクトップ幅では常に開いているため何もしない
   * 用途: 他の人の意見に反応して対話を始めたとき、始まった対話をすぐ見せる（issue #177）
   */
  open: () => void;
}

const FloatingChatInner = forwardRef<FloatingChatRef, FloatingChatProps>(
  (
    {
      onSendMessage,
      onClose,
      onOpen,
      disabled = false,
      disabledMessage = "このテーマではコメントが無効化されています",
      showStarters = false,
      isReviewedBeforePublication = false,
    },
    ref
  ) => {
    const [isOpen, setIsOpen] = useState(false);
    const [hasUnread, setHasUnread] = useState(false);
    const isDesktop = useMediaQuery("(min-width: 1280px)");

    const {
      addMessage,
      startStreamingMessage,
      updateStreamingMessage,
      endStreamingMessage,
      clearMessages,
    } = useChat();

    // On desktop, chat is always open
    useEffect(() => {
      if (isDesktop && !isOpen) {
        setIsOpen(true);
        onOpen?.();
      }
    }, [isDesktop, isOpen, onOpen]);

    const handleOpen = () => {
      setIsOpen(true);
      setHasUnread(false);
      onOpen?.();
    };

    const handleClose = () => {
      // Only allow closing on mobile
      if (!isDesktop) {
        setIsOpen(false);
        onClose?.();
      }
    };

    useImperativeHandle(ref, () => ({
      addMessage: (
        content: string,
        type: MessageType,
        detail?: string,
        referenceCitations?: ReferenceCitation[]
      ) => {
        addMessage(content, type, detail, referenceCitations);
        if (!isOpen) setHasUnread(true);
      },
      startStreamingMessage: (content: string, type: MessageType) => {
        const id = startStreamingMessage(content, type);
        if (!isOpen) setHasUnread(true);
        return id;
      },
      updateStreamingMessage,
      endStreamingMessage,
      clearMessages,
      open: () => {
        if (!isOpen) handleOpen();
      },
    }));

    return (
      <>
        {/* On mobile: Show floating button when chat is closed */}
        {!isDesktop && !isOpen && (
          <FloatingChatButton
            onClick={handleOpen}
            hasUnread={hasUnread}
            disabled={disabled}
          />
        )}

        {/* Chat view - desktop: fixed sidebar, mobile: bottom sheet */}
        <div className={isDesktop ? CHAT_PANEL_CLASSES : ""}>
          {(isDesktop || isOpen) && (
            <ChatSheet
              isOpen={isOpen}
              onClose={handleClose}
              onSendMessage={onSendMessage}
              isDesktop={isDesktop}
              disabled={disabled}
              disabledMessage={disabledMessage}
              showStarters={showStarters}
              isReviewedBeforePublication={isReviewedBeforePublication}
            />
          )}
        </div>
      </>
    );
  }
);

export const FloatingChat = forwardRef<FloatingChatRef, FloatingChatProps>(
  (props, ref) => {
    return (
      <ChatProvider>
        <FloatingChatInner {...props} ref={ref} />
      </ChatProvider>
    );
  }
);

FloatingChat.displayName = "FloatingChat";
