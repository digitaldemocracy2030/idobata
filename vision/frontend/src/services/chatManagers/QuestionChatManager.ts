import type { OpinionOrigin } from "../../lib/opinionReaction";
import { apiClient } from "../api/apiClient";
import {
  BaseChatManager,
  type BaseChatManagerOptions,
  type ChatHistory,
} from "./BaseChatManager";

export interface QuestionChatManagerOptions extends BaseChatManagerOptions {
  questionId: string;
  questionText: string;
}

/** 論点チャット。会話は論点ごとのスレッドに入る */
export class QuestionChatManager extends BaseChatManager {
  private readonly questionId: string;

  constructor(options: QuestionChatManagerOptions) {
    super(options, options.questionText, "QuestionChatManager");
    this.questionId = options.questionId;
    this.startInitialHistoryLoad();
  }

  protected fetchHistory() {
    return apiClient.getThreadByUserAndQuestion(
      this.userId,
      this.themeId,
      this.questionId
    );
  }

  protected postMessage(content: string) {
    return apiClient.sendQuestionMessage(
      this.userId,
      content,
      this.themeId,
      this.questionId,
      this.threadId
    );
  }

  protected postOpinionStart(origin: OpinionOrigin) {
    return apiClient.startQuestionChatFromOpinion(
      this.userId,
      this.themeId,
      this.questionId,
      origin,
      this.threadId
    );
  }

  protected applyHistory(history: ChatHistory): void {
    this.themeId = history.themeId; // themeIdを更新
    super.applyHistory(history);
  }
}
