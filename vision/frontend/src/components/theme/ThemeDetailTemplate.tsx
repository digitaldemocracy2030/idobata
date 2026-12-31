import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { OpinionOrigin, OpinionReaction } from "../../lib/opinionReaction";
import { apiClient } from "../../services/api/apiClient";
import { isSafeToResend } from "../../services/chatManagers/chatSendErrorMessage";
import {
  type HiddenOpinions,
  MessageType,
  type ReferenceCitation,
  type WithdrawnQuestion,
} from "../../types";
import { userIdManager } from "../../utils/userIdManager";
import { FloatingChat, type FloatingChatRef } from "../chat";
import BreadcrumbView from "../common/BreadcrumbView";
import SectionHeading from "../common/SectionHeading";
import { PipelineTransparency } from "../transparency/PipelineTransparency";
import { Alert, AlertDescription } from "../ui/alert";
import CommentCard from "./CommentCard";
import HiddenOpinionsNote from "./HiddenOpinionsNote";
import HostMessagesSection, {
  type HostMessagesSectionProps,
} from "./HostMessagesSection";
import KeyQuestionCard from "./KeyQuestionCard";
import OtherOpinionsSection, {
  type OtherOpinionGroup,
} from "./OtherOpinionsSection";
import ReferenceDocumentsProvider from "./ReferenceDocumentsProvider";
import ReferenceDocumentsSection from "./ReferenceDocumentsSection";
import ThemeCard from "./ThemeCard";
import WithdrawnQuestionsSection from "./WithdrawnQuestionsSection";

interface ThemeDetailTemplateProps {
  theme: {
    _id: string;
    title: string;
    description: string;
    tags?: string[];
  } & HostMessagesSectionProps["theme"];
  /** 重要論点に拾われなかった意見の要約のグループ（issue #147）。0件のときはセクションを表示しない */
  otherOpinionGroups?: OtherOpinionGroup[];
  keyQuestions: {
    id: number | string;
    question: string;
    tagLine?: string;
    tags?: string[];
    voteCount: number;
    issueCount: number;
    solutionCount: number;
  }[];
  /** isMine が true の意見は参加者自身の意見で、「私もそう思う」等の代わりに「この意見を直す・足す」を出す（issue #177, #186） */
  issues: {
    id: number | string;
    text: string;
    isMine?: boolean;
  }[];
  solutions: {
    id: number | string;
    text: string;
    isMine?: boolean;
  }[];
  /** 管理者が取り下げた重要論点（issue #272）。0件のときはセクションを表示しない */
  withdrawnQuestions?: WithdrawnQuestion[];
  /** 管理者が非公開にした意見の件数（Issue #512）。0件のときは表示しない */
  hiddenOpinions?: HiddenOpinions;
  /** 抜き出した意見を、管理者が確かめてから載せるテーマか（Issue #512） */
  isReviewedBeforePublication?: boolean;
  disabled?: boolean;
  showClosedBanner?: boolean;
  /** チャットに、会話の始め方の案内を出してよいか（issue #204） */
  showStarters?: boolean;
  /** 参加者の発言を送る。送れず、同じ文を送り直してよいときだけ false を返す */
  onSendMessage?: (message: string) => Promise<boolean>;
  /**
   * 「寄せられた意見」で反応が押されたときに、起点にした意見と意見の文を受け取る（issue #177）。
   * 渡さなければ反応ボタンを出さない
   */
  onReactToOpinion?: (origin: OpinionOrigin, opinionText: string) => void;
}

const ThemeDetailTemplate = forwardRef<
  FloatingChatRef,
  ThemeDetailTemplateProps
>(
  (
    {
      theme,
      otherOpinionGroups = [],
      withdrawnQuestions = [],
      hiddenOpinions,
      keyQuestions,
      issues,
      solutions,
      isReviewedBeforePublication = false,
      disabled = false,
      showClosedBanner = false,
      showStarters = false,
      onSendMessage,
      onReactToOpinion,
    },
    ref
  ) => {
    const [activeTab, setActiveTab] = useState<"issues" | "solutions">(
      "issues"
    );
    const chatRef = useRef<FloatingChatRef>(null);
    const [threadId, setThreadId] = useState<string | null>(null);
    const [userId, setUserId] = useState<string>(() =>
      userIdManager.getUserId()
    );

    useImperativeHandle(ref, () => ({
      addMessage: (
        content: string,
        type: MessageType,
        detail?: string,
        referenceCitations?: ReferenceCitation[]
      ) => {
        chatRef.current?.addMessage(content, type, detail, referenceCitations);
      },
      startStreamingMessage: (content: string, type: MessageType) => {
        return chatRef.current?.startStreamingMessage(content, type) || "";
      },
      updateStreamingMessage: (id: string, content: string) => {
        chatRef.current?.updateStreamingMessage(id, content);
      },
      endStreamingMessage: (id: string) => {
        chatRef.current?.endStreamingMessage(id);
      },
      clearMessages: () => {
        chatRef.current?.clearMessages();
      },
      open: () => {
        chatRef.current?.open();
      },
    }));

    /**
     * 意見カード・「その他の意見」の要約への反応を受け取り、チャットを開いてからページへ渡す（issue #177）
     * スマートフォン幅ではチャットが閉じているため、始まった対話を見せるために開く
     */
    const createReactHandler = onReactToOpinion
      ? (type: OpinionOrigin["type"], id: number | string, text: string) =>
          (reaction: OpinionReaction) => {
            chatRef.current?.open();
            onReactToOpinion({ type, id: String(id), reaction }, text);
          }
      : undefined;

    const handleSendMessageInternal = async (
      message: string
    ): Promise<boolean> => {
      console.log("Message sent:", message);

      if (onSendMessage) {
        return onSendMessage(message);
      }

      chatRef.current?.addMessage(message, "user");

      const result = await apiClient.sendMessage(
        userId,
        message,
        theme._id,
        threadId || undefined
      );

      if (result.isErr()) {
        console.error("Failed to send message:", result.error);
        chatRef.current?.addMessage(
          `メッセージ送信エラー: ${result.error.message}`,
          "system"
        );
        return !isSafeToResend(result.error);
      }

      const responseData = result.value;

      chatRef.current?.addMessage(responseData.response, "system");

      if (responseData.threadId) {
        setThreadId(responseData.threadId);
      }

      if (responseData.userId && responseData.userId !== userId) {
        setUserId(responseData.userId);
        userIdManager.setUserId(responseData.userId);
      }
      return true;
    };

    const breadcrumbItems = [
      { label: "テーマ一覧", href: "/themes" },
      { label: theme.title, href: `/themes/${theme._id}` },
    ];

    useEffect(() => {
      if (!userIdManager.getUserId()) {
        userIdManager.setUserId(userId);
      }
    }, [userId]);

    return (
      // 参考資料の一覧とドロワーは、セクションとチャット（資料名のリンク）で共有する（issue #222）
      <ReferenceDocumentsProvider themeId={theme._id}>
        <div className="container mx-auto px-6 py-8">
          <div>
            <BreadcrumbView items={breadcrumbItems} />
          </div>

          {/* 募集終了バナー */}
          {showClosedBanner && (
            <Alert variant="warning" className="mb-6">
              <AlertDescription>
                このテーマの意見募集は終了しています。過去の内容は引き続き閲覧できます。
              </AlertDescription>
            </Alert>
          )}

          {/* 上部のテキストセクション */}
          <div className="mb-8 space-y-2">
            <h2 className="text-2xl-bold text-zinc-800">
              次のテーマについてAIと対話しましょう
            </h2>
            <p className="text-md text-zinc-800">
              対話内容はAIによって自動要約されテーマごとのレポートにまとめられます。
            </p>
          </div>

          {/* テーマカードセクション */}
          <div className="mb-8">
            <ThemeCard
              title={theme.title}
              description={theme.description}
              tags={theme.tags}
            />
          </div>

          {/* 主催者の約束と返事（Issue #638）。意見を書く前に読めるよう、テーマの説明の直後に置く */}
          <HostMessagesSection theme={theme} />

          {/* テーマの参考資料（issue #200）。テーマの前提なので、テーマの説明の直後に置く */}
          <ReferenceDocumentsSection />

          <div className="mb-8">
            <SectionHeading title={`重要論点（${keyQuestions.length}件）`} />
            <div className="space-y-4">
              {keyQuestions.map((question) => (
                <KeyQuestionCard
                  key={question.id}
                  question={question.question}
                  tagLine={question.tagLine}
                  tags={question.tags}
                  voteCount={question.voteCount}
                  issueCount={question.issueCount}
                  solutionCount={question.solutionCount}
                  themeId={theme._id}
                  qid={question.id.toString()}
                />
              ))}
            </div>
          </div>

          <WithdrawnQuestionsSection
            themeId={theme._id}
            questions={withdrawnQuestions}
          />

          <OtherOpinionsSection
            groups={otherOpinionGroups}
            onReact={
              createReactHandler
                ? (group, reaction) =>
                    createReactHandler(
                      "otherOpinion",
                      group.id,
                      group.summary
                    )(reaction)
                : undefined
            }
            reactionDisabled={disabled}
          />

          <div className="mb-12">
            <SectionHeading title="寄せられた意見" />
            {isReviewedBeforePublication && (
              <p className="text-sm text-muted-foreground mb-4">
                このテーマでは、AIが抜き出した意見を、管理者が確かめてから載せます。
              </p>
            )}
            <HiddenOpinionsNote hiddenOpinions={hiddenOpinions} />

            <div className="flex border-b border-border mb-4">
              <button
                className={`flex-1 py-2 px-4 text-base font-bold ${
                  activeTab === "issues"
                    ? "border-b-4 border-primary-700 text-primary"
                    : "text-neutral-700"
                }`}
                onClick={() => setActiveTab("issues")}
                aria-pressed={activeTab === "issues"}
                type="button"
              >
                課題点 ({issues.length})
              </button>
              <button
                className={`flex-1 py-2 px-4 text-base font-bold ${
                  activeTab === "solutions"
                    ? "border-b-4 border-primary-700 text-primary"
                    : "text-neutral-700"
                }`}
                onClick={() => setActiveTab("solutions")}
                aria-pressed={activeTab === "solutions"}
                type="button"
              >
                解決策 ({solutions.length})
              </button>
            </div>

            <div className="space-y-3">
              {activeTab === "issues"
                ? issues.map((issue) => (
                    <CommentCard
                      key={issue.id}
                      text={issue.text}
                      type="issue"
                      onReact={createReactHandler?.(
                        "problem",
                        issue.id,
                        issue.text
                      )}
                      isMine={issue.isMine}
                      reactionDisabled={disabled}
                    />
                  ))
                : solutions.map((solution) => (
                    <CommentCard
                      key={solution.id}
                      text={solution.text}
                      type="solution"
                      onReact={createReactHandler?.(
                        "solution",
                        solution.id,
                        solution.text
                      )}
                      isMine={solution.isMine}
                      reactionDisabled={disabled}
                    />
                  ))}
            </div>
          </div>

          <PipelineTransparency themeId={theme._id} />

          <FloatingChat
            ref={chatRef}
            onSendMessage={handleSendMessageInternal}
            disabled={disabled}
            isReviewedBeforePublication={isReviewedBeforePublication}
            showStarters={showStarters}
          />
        </div>
      </ReferenceDocumentsProvider>
    );
  }
);

export default ThemeDetailTemplate;
