import type { OpinionOrigin } from "../../lib/opinionReaction";
import { SystemMessage } from "../../types";
import { apiClient } from "../api/apiClient";
import {
  BaseChatManager,
  type BaseChatManagerOptions,
} from "./BaseChatManager";

export interface ThemeDetailChatManagerOptions extends BaseChatManagerOptions {
  themeName: string;
}

/** テーマ全体のチャット。会話は論点を指定しないスレッドに入る */
export class ThemeDetailChatManager extends BaseChatManager {
  constructor(options: ThemeDetailChatManagerOptions) {
    super(options, options.themeName, "ThemeDetailChatManager");
    this.startInitialHistoryLoad();
  }

  protected fetchHistory() {
    return apiClient.getThreadByUserAndTheme(this.userId, this.themeId);
  }

  protected postMessage(content: string) {
    return apiClient.sendMessage(
      this.userId,
      content,
      this.themeId,
      this.threadId
    );
  }

  protected postOpinionStart(origin: OpinionOrigin) {
    return apiClient.startThemeChatFromOpinion(
      this.userId,
      this.themeId,
      origin,
      this.threadId
    );
  }

  /** 論点チャットと違い、例外を投げ直さず、エラーとしてチャットに表示する */
  protected handleSendException(error: unknown): boolean {
    console.error("Error in sendMessageToBackend:", error);
    if (this.isDisposed) return true;
    this.showMessage(
      new SystemMessage("メッセージの送信中にエラーが発生しました。")
    );
    return false;
  }
}
