import {
  OPINION_REACTION_LABELS,
  type OpinionOrigin,
  formatOriginNotice,
} from "../../lib/opinionReaction";
import {
  Message,
  MessageType,
  SystemMessage,
  SystemNotification,
  UserMessage,
} from "../../types";
import type { ChatSendResponse, ChatThreadMessage } from "../api/apiClient";
import type { HttpResult } from "../api/httpClient";
import { socketClient } from "../socket/socketClient";
import type { NewExtractionEvent } from "../socket/socketClient";
import {
  getChatSendErrorMessage,
  isSafeToResend,
} from "./chatSendErrorMessage";
import { formatExtractionNotification } from "./formatExtractionNotification";

/** テーマ全体のチャットと論点チャットに共通の、作るときの指定 */
export interface BaseChatManagerOptions {
  themeId: string;
  userId: string;
  onNewMessage?: (message: Message) => void;
  onNewExtraction?: (extraction: NewExtractionEvent) => void;
  /**
   * 最初の履歴の読み込みが終わったときに呼ぶ。保存された会話は、これより前に onNewMessage で渡し終えている
   * 注意: 取得に失敗したときも呼ぶ（会話は始められるため）。cleanup の後は呼ばない
   */
  onHistoryLoaded?: () => void;
}

/** 保存された会話の取得結果のうち、チャットの表示に使う部分 */
export interface ChatHistory {
  /** スレッドが未作成（まだ一度も送信していない）なら null */
  threadId: string | null;
  themeId: string;
  messages: ChatThreadMessage[];
}

/**
 * 1つのスレッドの会話（履歴の読み込み・送信・抽出の通知）を扱う、チャットの共通部分
 *
 * 用途: テーマ全体のチャット（ThemeDetailChatManager）と論点チャット（QuestionChatManager）が継承し、
 *       API の呼び分けと、チャットの対象の名前を与える。
 * 注意: 継承したクラスは、自分のフィールドを設定し終えてからコンストラクタで startInitialHistoryLoad を呼ぶ。
 *       履歴の取得には論点の ID など継承側のフィールドが要り、super() の中ではまだ設定されていないため。
 */
export abstract class BaseChatManager {
  protected themeId: string;
  protected readonly userId: string;
  protected threadId?: string;
  /** cleanup 済みか。破棄後に届いた非同期処理の続きで、送信や購読をしないために使う */
  protected isDisposed = false;
  private onNewMessage?: (message: Message) => void;
  private onNewExtraction?: (extraction: NewExtractionEvent) => void;
  private onHistoryLoaded?: () => void;
  private unsubscribeNewExtraction?: () => void;
  private unsubscribeExtractionUpdate?: () => void;
  /** 最初の履歴の読み込み。読み込み前に始めた対話が、履歴より上に表示されないよう待つために使う */
  private initialHistoryLoad: Promise<void> = Promise.resolve();

  /**
   * @param targetName チャットの対象の名前（テーマ名または論点の文）。最初の通知に表示する
   * @param logName コンソールのログの先頭に付ける名前
   */
  protected constructor(
    options: BaseChatManagerOptions,
    private readonly targetName: string,
    private readonly logName: string
  ) {
    this.themeId = options.themeId;
    this.userId = options.userId;
    this.onNewMessage = options.onNewMessage;
    this.onNewExtraction = options.onNewExtraction;
    this.onHistoryLoaded = options.onHistoryLoaded;
  }

  /** 保存された会話を取得する */
  protected abstract fetchHistory(): Promise<HttpResult<ChatHistory>>;

  /** 参加者の発言を送信する */
  protected abstract postMessage(
    content: string
  ): Promise<HttpResult<ChatSendResponse>>;

  /** 意見を起点にした開始を送信する */
  protected abstract postOpinionStart(
    origin: OpinionOrigin
  ): Promise<HttpResult<ChatSendResponse>>;

  /** 最初の履歴の読み込みを始める。継承したクラスのコンストラクタの最後で1回だけ呼ぶ */
  protected startInitialHistoryLoad(): void {
    this.initialHistoryLoad = this.loadChatHistory();
    this.initialHistoryLoad.then(() => {
      if (this.isDisposed) return;
      if (this.threadId) {
        this.subscribeToExtraction();
      }
      this.onHistoryLoaded?.();
    });
  }

  /**
   * メッセージを追加する。参加者の発言（user）は、サーバーに送る
   * @returns 発言を送れず、同じ文を送り直してよいときだけ false
   */
  async addMessage(content: string, type: MessageType): Promise<boolean> {
    switch (type) {
      case "user":
        this.subscribeToExtraction();
        this.showMessage(new UserMessage(content));
        return await this.sendMessageToBackend(content);
      case "system-message":
        this.showMessage(new SystemNotification(content));
        return true;
      default:
        this.showMessage(new SystemMessage(content));
        return true;
    }
  }

  /**
   * 他の人の意見を起点に、このチャットのスレッドで対話を始める（issue #177）
   *
   * @param origin 起点にした意見（種類・ID）と反応の種類
   * @param opinionText 起点にした意見の文（チャットの通知に表示する）
   * 注意: 新しいスレッドは作らず、既存のスレッド（無ければ最初の送信で作られる）に続ける。
   *       履歴の読み込み中に呼ばれた場合は、読み込みが終わるまで待ってから始める。
   *       意見の文は通知として画面に出すだけで、参加者の発言としては送らない。
   */
  async startFromOpinion(
    origin: OpinionOrigin,
    opinionText: string
  ): Promise<void> {
    // 履歴を表示し終え、既存スレッドの threadId が分かってから始める
    await this.initialHistoryLoad;
    if (this.isDisposed) return;
    this.subscribeToExtraction();

    this.showMessage(
      new SystemNotification(formatOriginNotice(origin.type, opinionText))
    );
    this.showMessage(new UserMessage(OPINION_REACTION_LABELS[origin.reaction]));

    this.handleSendResult(await this.postOpinionStart(origin));
  }

  /** @returns 発言を送れず、同じ文を送り直してよいときだけ false */
  private async sendMessageToBackend(content: string): Promise<boolean> {
    try {
      const result = await this.postMessage(content);
      this.handleSendResult(result);
      // 待っている間にページを離れたら、戻す入力欄はもう無い
      return this.isDisposed || result.isOk() || !isSafeToResend(result.error);
    } catch (error) {
      return this.handleSendException(error);
    }
  }

  /**
   * 送信や表示の途中で投げられた例外を処理する。既定では、そのまま投げ直す
   * @returns 発言を送れず、同じ文を送り直してよいときだけ false
   */
  protected handleSendException(error: unknown): boolean {
    throw error;
  }

  /**
   * 送信結果を処理する。失敗ならエラーを表示し、成功なら threadId を保存して AI の応答を表示する
   */
  private handleSendResult(result: HttpResult<ChatSendResponse>): void {
    // 応答が届く前に破棄された場合は、表示もスレッドの購読もしない
    if (this.isDisposed) return;
    if (!result.isOk()) {
      this.showMessage(
        new SystemMessage(getChatSendErrorMessage(result.error))
      );
      console.error("Error sending message:", result.error);
      return;
    }

    const { response, threadId, referenceCitations } = result.value;

    if (threadId && !this.threadId) {
      this.setThreadId(threadId);
    }

    if (response) {
      this.showAssistantMessage(response, referenceCitations);
    }
  }

  /** メッセージを画面に渡す */
  protected showMessage(message: Message): void {
    this.onNewMessage?.(message);
  }

  /** AI の発言を表示する。資料を検索して答えた発言には、引用した箇所を開けるよう引用を付ける（issue #273） */
  private showAssistantMessage(
    content: string,
    referenceCitations: ChatThreadMessage["referenceCitations"]
  ): void {
    this.showMessage(
      new SystemMessage(
        content,
        new Date(),
        false,
        undefined,
        referenceCitations
      )
    );
  }

  /** 何についてのチャットかを通知する */
  private showTargetNotification(): void {
    this.showMessage(
      new SystemNotification(
        `「${this.targetName}」がチャット対象になりました。`
      )
    );
  }

  private log(message: string, ...details: unknown[]): void {
    console.log(`[${this.logName}] ${message}`, ...details);
  }

  private subscribeToExtraction(): void {
    this.log(`Subscribing to theme: ${this.themeId}`);
    socketClient.subscribeToTheme(this.themeId);
    if (this.threadId) {
      this.log(`Subscribing to thread: ${this.threadId}`);
      socketClient.subscribeToThread(this.threadId);
    }

    this.unsubscribeNewExtraction?.();
    this.unsubscribeExtractionUpdate?.();

    this.unsubscribeNewExtraction = socketClient.onNewExtraction(
      this.handleNewExtraction.bind(this)
    );
    this.unsubscribeExtractionUpdate = socketClient.onExtractionUpdate(
      this.handleExtractionUpdate.bind(this)
    );
  }

  private handleNewExtraction(event: NewExtractionEvent): void {
    this.log("handleNewExtraction called with event:", event);

    // チャットに通知するのは、自分の発言から抽出されたもの（スレッドのルームから届いたもの）だけ。
    // テーマのルームから届いたもの（他の参加者の発言からの抽出）は、ページの一覧の更新にだけ使う。
    if (event.room === "thread") {
      // 抽出された文章は長いため、チャットには短い1行だけを出し、全文は開いたときに読めるようにする
      const { summary, detail } = formatExtractionNotification(
        event.type,
        event.data.statement
      );
      this.showMessage(
        new SystemNotification(summary, new Date(), false, undefined, detail)
      );
    }

    this.onNewExtraction?.(event);
  }

  private handleExtractionUpdate(event: NewExtractionEvent): void {
    this.onNewExtraction?.(event);
  }

  private setThreadId(threadId: string): void {
    this.threadId = threadId;
    socketClient.subscribeToThread(threadId);
  }

  cleanup(): void {
    this.isDisposed = true;
    this.unsubscribeNewExtraction?.();
    this.unsubscribeExtractionUpdate?.();

    socketClient.unsubscribeFromTheme(this.themeId);
    if (this.threadId) {
      socketClient.unsubscribeFromThread(this.threadId);
    }
  }

  private async loadChatHistory(): Promise<void> {
    if (!this.userId) {
      console.log("No user ID available, cannot load chat history");
      return;
    }

    const result = await this.fetchHistory();
    // 読み込み中にページを離れた場合は、履歴の表示も購読もしない
    if (this.isDisposed) return;

    if (!result.isOk()) {
      console.error("Error loading chat history:", result.error);
      return;
    }

    this.applyHistory(result.value);
  }

  /** 取得した履歴のスレッドを覚え、保存された会話を表示する */
  protected applyHistory({ threadId, messages }: ChatHistory): void {
    // threadId が null のときはスレッド未作成。最初の送信後に保存して購読を始める
    this.threadId = threadId ?? undefined;

    this.showTargetNotification();

    for (const { role, content, referenceCitations } of messages ?? []) {
      if (role === "user") {
        this.showMessage(new UserMessage(content));
      } else if (role === "assistant") {
        this.showAssistantMessage(content, referenceCitations);
      }
    }
  }
}
