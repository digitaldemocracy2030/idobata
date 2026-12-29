import { Lightbulb, SquareChartGantt } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { FloatingChat, type FloatingChatRef } from "../components/chat";
import BreadcrumbView from "../components/common/BreadcrumbView";
import DebatePointsContent from "../components/question/DebatePointsContent";
import IllustrationReportCard from "../components/question/IllustrationReportCard";
import IllustrationSummaryContent from "../components/question/IllustrationSummaryContent";
import OpinionSummaryContent from "../components/question/OpinionSummaryContent";
import OtherOpinionCard from "../components/question/OtherOpinionCard";
import ReportCard from "../components/question/ReportCard";
import ReportMarkdownButtons from "../components/question/ReportMarkdownButtons";
import ThemePromptSection from "../components/question/ThemePromptSection";
import HostMessagesSection from "../components/theme/HostMessagesSection";
import ReferenceDocumentsProvider from "../components/theme/ReferenceDocumentsProvider";
import { DownloadButton } from "../components/ui";
import { Alert, AlertDescription } from "../components/ui/alert";
import { useAuth } from "../contexts/AuthContext";
import { useQuestionDetail } from "../hooks/useQuestionDetail";
import { useThemeDetail } from "../hooks/useThemeDetail";
import {
  OPINIONS_CHANGED_REFETCH_DELAY_MS,
  coalesceCalls,
} from "../lib/coalesceCalls";
import {
  type OpinionOrigin,
  type OpinionReaction,
  readPendingOpinionStart,
} from "../lib/opinionReaction";
import { printReport } from "../lib/printReport";
import {
  REDACTED_QUESTION_TEXT,
  formatWithdrawalDate,
} from "../lib/questionWithdrawal";
import {
  type ReportSource,
  buildDebateMarkdown,
  buildOpinionListMarkdown,
  buildOpinionMarkdown,
} from "../lib/reportMarkdown";
import { QuestionChatManager } from "../services/chatManagers/QuestionChatManager";
import { socketClient } from "../services/socket/socketClient";
import { type MessageType, SystemMessage, SystemNotification } from "../types";

/** 「ほかの人の意見」のアイコンの色。表示している順に繰り返す */
const OPINION_ICON_COLORS = ["red", "blue", "yellow", "green"] as const;

const QuestionDetail = () => {
  const { themeId, qId } = useParams<{ themeId: string; qId: string }>();
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const chatRef = useRef<FloatingChatRef>(null);
  const [isOpinionsExpanded, setIsOpinionsExpanded] = useState(false);
  const [chatManager, setChatManager] = useState<QuestionChatManager | null>(
    null
  );
  /** 今のチャットの、保存された会話の読み込みが終わったか。終わるまで会話の始め方の案内を出さない（issue #204） */
  const [isHistoryLoaded, setIsHistoryLoaded] = useState(false);

  const { questionDetail, isLoading, error } = useQuestionDetail(
    themeId || "",
    qId || ""
  );
  const {
    themeDetail: themeInfo,
    isLoading: isThemeLoading,
    refetch: refetchThemeInfo,
  } = useThemeDetail(themeId || "");

  // 管理者が意見の公開のしかたを変えたら、入力欄の下の案内も変える（Issue #512）
  useEffect(() => {
    if (!themeId) return;
    const refetch = coalesceCalls(
      refetchThemeInfo,
      OPINIONS_CHANGED_REFETCH_DELAY_MS
    );
    const unsubscribe = socketClient.onOpinionsChanged((event) => {
      if (event.themeId === themeId) refetch.call();
    });
    return () => {
      refetch.cancel();
      unsubscribe();
    };
  }, [themeId, refetchThemeInfo]);

  // 管理者が取り下げた論点（issue #272）のページは読むだけにする。
  // 取り下げの理由と日付を出し、チャット・「気になる」・反応のボタンを出さない
  const withdrawal =
    questionDetail?.question?.status === "withdrawn"
      ? questionDetail.question.withdrawal
      : undefined;
  const isWithdrawn = questionDetail?.question?.status === "withdrawn";
  // 管理者が文を伏せた論点（Issue #596）では、API が文・見出し・タグとレポートを返さない
  const redaction = questionDetail?.question?.redaction;
  const isCommentDisabled =
    themeInfo?.theme?.status === "closed" || isWithdrawn;

  // Chat manager effect - separate from page updates
  // 取り下げた論点では新しい会話を受け付けないため、チャットを用意しない
  useEffect(() => {
    if (
      themeId &&
      qId &&
      user?.id &&
      questionDetail?.question?.questionText &&
      !isWithdrawn
    ) {
      console.log("Creating new ChatManager");
      const questionText = questionDetail?.question?.questionText || "";

      const manager = new QuestionChatManager({
        themeId,
        questionId: qId,
        questionText,
        userId: user.id,
        onNewMessage: (message) => {
          let messageType: MessageType = "system";
          if (message.constructor.name === "UserMessage") {
            messageType = "user";
          } else if (message.constructor.name === "SystemNotification") {
            messageType = "system-message";
          }
          // 通知の全文（detail）も渡し、チャットで開いて読めるようにする
          const detail =
            message instanceof SystemNotification ? message.detail : undefined;
          // AI の発言の引用も渡し、引用のラベルをボタンにできるようにする（issue #273）
          const referenceCitations =
            message instanceof SystemMessage
              ? message.referenceCitations
              : undefined;
          chatRef.current?.addMessage(
            message.content,
            messageType,
            detail,
            referenceCitations
          );
        },
        onNewExtraction: () => {
          // Chat manager handles notifications only
          // Page updates are handled separately
        },
        onHistoryLoaded: () => setIsHistoryLoaded(true),
      });

      setChatManager(manager);

      return () => {
        console.log("Cleaning up ChatManager");
        manager.cleanup();
        setIsHistoryLoaded(false);
      };
    }
  }, [
    themeId,
    qId,
    questionDetail?.question?.questionText,
    user?.id,
    isWithdrawn,
  ]);

  // 「ほかの人の意見」は、重要論点に紐付いた課題・解決策から作る。
  // 紐付けが終わると useQuestionDetail が詳細を取り直すため、ページを更新しなくても反映される。
  // 抽出の通知（new-extraction）は使わない。抽出した直後は、まだこの重要論点に紐付いていないため。
  const opinions = {
    issues:
      questionDetail?.relatedProblems?.map((p) => ({
        id: p._id,
        text: p.statement,
        relevance: Math.round(p.relevanceScore * 100) || 0,
        originType: "problem" as const,
        isMine: p.isMine === true,
      })) ?? [],
    solutions:
      questionDetail?.relatedSolutions?.map((s) => ({
        id: s._id,
        text: s.statement,
        relevance: Math.round(s.relevanceScore * 100) || 0,
        originType: "solution" as const,
        isMine: s.isMine === true,
      })) ?? [],
  };

  /**
   * 他の人の意見を起点に、この論点のチャットで対話を始める（issue #177）
   * スマートフォン幅ではチャットが閉じているため、開いてから始める
   */
  const startChatFromOpinion = (origin: OpinionOrigin, opinionText: string) => {
    if (!chatManager) return;
    chatRef.current?.open();
    void chatManager.startFromOpinion(origin, opinionText);
  };

  // コメント画面で反応して移動してきた場合は、チャットとテーマ情報の準備ができてから対話を始める。
  // 再読み込みや「戻る」で同じ対話をもう一度始めないよう、始めたら遷移の状態を消す
  useEffect(() => {
    const pending = readPendingOpinionStart(location.state);
    if (!pending || !chatManager || !themeInfo || isCommentDisabled) return;
    chatRef.current?.open();
    void chatManager.startFromOpinion(pending.origin, pending.opinionText);
    navigate(location.pathname, { replace: true, state: null });
  }, [
    chatManager,
    themeInfo,
    isCommentDisabled,
    location.state,
    location.pathname,
    navigate,
  ]);

  // 募集を終えたテーマか、意見を起点に始める対話があるかが分かるまで、
  // 会話の始め方の案内を出さない（一瞬だけ出て消えるのを防ぐ。issue #204）
  const showStarters =
    isHistoryLoaded &&
    !isThemeLoading &&
    !readPendingOpinionStart(location.state);

  const handleSendMessage = async (message: string): Promise<boolean> =>
    chatManager ? chatManager.addMessage(message, "user") : false;

  if (isLoading) {
    return (
      <div className="container mx-auto px-4 py-8">
        <div className="text-center py-8">
          <p>質問の詳細を読み込み中...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="container mx-auto px-4 py-8">
        <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">
          <p>{error}</p>
        </div>
      </div>
    );
  }

  if (questionDetail) {
    const questionData = {
      id: questionDetail?.question?._id ?? "",
      question:
        questionDetail?.question?.questionText ??
        (redaction ? REDACTED_QUESTION_TEXT : ""),
      tagLine: questionDetail?.question?.tagLine ?? "",
      tags: questionDetail?.question?.tags ?? [],
      voteCount: questionDetail?.question?.voteCount ?? 0,
    };

    const questionTitle = questionData.tagLine || questionData.question || "";

    const themeData = {
      id: themeId || "",
      title: questionTitle || themeInfo?.theme?.title || "テーマ",
    };

    // 伏せた論点では「まだ生成されていません」の代わりに出す
    const redactedReportTexts = redaction && {
      emptyTitle: "管理者が伏せました",
      emptyDescription:
        "論点の文とともに、論点から作ったレポートも伏せています。",
    };

    // 非公開にした意見をもとに作った資料は、API が作り直すまで返さない（Issue #512）
    const withheldOutputs = questionDetail.withheldOutputs;
    const withheldReportTexts = {
      emptyTitle: "表示を止めています",
      emptyDescription:
        "管理者が一部の意見を非公開にしたため、作り直すまで表示しません。",
    };

    // This is now handled by the separate useEffect above

    // 生成されたレポートが未生成（空の状態）かどうか。空のレポートはダウンロードできない
    const debateData = questionDetail.debateData;
    const isDebateEmpty =
      !debateData?.axes?.length &&
      !debateData?.agreementPoints?.length &&
      !debateData?.disagreementPoints?.length;
    // 作ったが、合意点も対立点も見つからなかったとき（意見が少ない、食い違いが無いなど）
    const foundNoDebateTexts = debateData &&
      isDebateEmpty && {
        emptyTitle: "合意点や対立点は見つかっていません",
        emptyDescription:
          "AI が集まった意見を読みましたが、同じことを述べた意見や、食い違う意見は見つかりませんでした。",
      };
    const isOpinionEmpty =
      !questionDetail.reportExample ||
      questionDetail.reportExample.issues?.length === 0;
    const isIllustrationEmpty = !questionDetail.visualReport;

    const reportSource: ReportSource = {
      themeTitle: themeInfo?.theme?.title,
      question: questionData.question,
      url: `${window.location.origin}${location.pathname}`,
      withdrawal,
    };

    /** 意見の文を、画面のカードと同じ関連度の高い順に並べる */
    const toOpinionTexts = (items: { text: string; relevance: number }[]) =>
      [...items]
        .sort((a, b) => b.relevance - a.relevance)
        .map(({ text }) => text);
    const hasOpinions =
      opinions.issues.length > 0 || opinions.solutions.length > 0;

    const breadcrumbItems = [
      { label: "テーマ一覧", href: "/themes" },
      {
        label: themeInfo?.theme?.title || "テーマ",
        href: `/themes/${themeId}`,
      },
      {
        label: questionTitle,
        href: `/themes/${themeId}/questions/${qId}`,
      },
    ];

    return (
      <ReferenceDocumentsProvider themeId={themeData.id}>
        <div>
          <div className="px-6">
            <BreadcrumbView items={breadcrumbItems} />
          </div>
          {withdrawal && (
            <div className="px-6 pt-4">
              <Alert variant="warning">
                <AlertDescription>
                  この論点は、{formatWithdrawalDate(withdrawal.withdrawnAt)}
                  に管理者が取り下げました。理由: {withdrawal.reason}。
                  {redaction ? "関連する意見" : "これまでの内容"}
                  は閲覧できますが、新しい会話や「気になる」はできません。
                </AlertDescription>
              </Alert>
            </div>
          )}
          <div className="px-6 py-8">
            <ThemePromptSection
              themeTitle={themeData.title}
              themeDescription={
                redaction
                  ? `${formatWithdrawalDate(redaction.redactedAt)}に伏せました。理由: ${redaction.reason}`
                  : questionData.question
              }
              themeTags={questionData.tags}
              participantCount={questionDetail?.participantCount || 0}
              dialogueCount={questionDetail?.dialogueCount || 0}
              // 取り下げた論点では「気になる」と反応のボタンを出さない（issue #272）
              questionId={isWithdrawn ? undefined : qId}
              // 重要論点の文に反応して、その論点のスレッドで対話を始める（issue #177）
              onReact={
                isWithdrawn
                  ? undefined
                  : (reaction: OpinionReaction) =>
                      startChatFromOpinion(
                        { type: "question", id: questionData.id, reaction },
                        questionData.question
                      )
              }
              reactionDisabled={isCommentDisabled || !chatManager}
              likeDisabled={isCommentDisabled}
            />
          </div>

          {/* 主催者の約束と返事（Issue #638）。トップページから論点に直接来る参加者も、意見を書く前に読めるようにする */}
          {themeInfo?.theme && (
            <div className="px-6">
              <HostMessagesSection theme={themeInfo.theme} />
            </div>
          )}

          {/* ほかの人の意見セクション */}
          <div className="mb-8 px-6">
            <div className="mb-6">
              <div className="flex flex-col md:flex-row md:justify-between md:items-end gap-2 md:gap-0">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 bg-orange-100 rounded-full flex items-center justify-center">
                    <Lightbulb className="w-8 h-8 text-orange-400 stroke-2" />
                  </div>
                  <h2 className="text-2xl md:text-3xl font-bold text-gray-800 tracking-wide">
                    ほかの人の意見
                  </h2>
                </div>
                <div className="flex justify-end md:justify-start items-center gap-4 flex-wrap">
                  <div className="flex items-center justify-center gap-1 px-0 py-0">
                    <span className="text-sm text-red-500 font-normal leading-8 tracking-wide">
                      課題
                    </span>
                    <span className="text-xl font-bold text-gray-800 leading-8 tracking-wide">
                      {opinions.issues.length}
                    </span>
                  </div>
                  <div className="flex items-center justify-center gap-1 px-0 py-0">
                    <span className="text-sm text-green-500 font-normal leading-8 tracking-wide">
                      対策
                    </span>
                    <span className="text-xl font-bold text-gray-800 leading-8 tracking-wide">
                      {opinions.solutions.length}
                    </span>
                  </div>
                </div>
              </div>
              {/* 画面で折りたたんでいる意見も含めて、すべての意見をコピー・保存する（issue #217） */}
              <div className="mt-4 flex flex-wrap items-center lg:justify-end gap-2">
                <ReportMarkdownButtons
                  markdown={
                    hasOpinions
                      ? buildOpinionListMarkdown(reportSource, {
                          problems: toOpinionTexts(opinions.issues),
                          solutions: toOpinionTexts(opinions.solutions),
                        })
                      : undefined
                  }
                  subject={questionTitle}
                  reportName="意見一覧"
                />
              </div>
            </div>

            {(() => {
              // 課題と対策を統合して新しい順に並べる
              const allOpinions = [
                ...opinions.issues.map((issue) => ({
                  id: issue.id,
                  text: issue.text,
                  originType: issue.originType,
                  isMine: issue.isMine,
                  type: "課題" as const,
                  relevance: issue.relevance,
                })),
                ...opinions.solutions.map((solution) => ({
                  id: solution.id,
                  text: solution.text,
                  originType: solution.originType,
                  isMine: solution.isMine,
                  type: "対策" as const,
                  relevance: solution.relevance,
                })),
              ];

              // 関連度の高い順にソートして表示数を決定
              const displayedOpinions = allOpinions
                .sort((a, b) => b.relevance - a.relevance)
                .slice(0, isOpinionsExpanded ? allOpinions.length : 4);

              return (
                <>
                  <div
                    className={`bg-gray-100 rounded-xl p-3 relative ${isOpinionsExpanded ? "" : "max-h-[200px] overflow-hidden"}`}
                  >
                    <div className="flex flex-col md:flex-row md:flex-wrap gap-4 pt-3">
                      {displayedOpinions.map((opinion, index) => (
                        <OtherOpinionCard
                          key={opinion.id}
                          text={opinion.text}
                          // 表示している順の、意見の番号。人の番号ではない
                          label={`意見${index + 1}`}
                          type={opinion.type}
                          iconColor={
                            OPINION_ICON_COLORS[
                              index % OPINION_ICON_COLORS.length
                            ]
                          }
                          onReact={
                            isWithdrawn
                              ? undefined
                              : (reaction: OpinionReaction) =>
                                  startChatFromOpinion(
                                    {
                                      type: opinion.originType,
                                      id: opinion.id,
                                      reaction,
                                    },
                                    opinion.text
                                  )
                          }
                          // 自分の意見には「私もそう思う」等の代わりに「この意見を直す・足す」を出す（issue #186）
                          isMine={opinion.isMine === true}
                          reactionDisabled={isCommentDisabled || !chatManager}
                        />
                      ))}
                    </div>

                    {/* グラデーションオーバーレイ - 展開時は非表示 */}
                    {!isOpinionsExpanded && allOpinions.length > 4 && (
                      <div className="absolute bottom-0 left-0 w-full h-[100px] bg-gradient-to-t from-gray-50 to-transparent pointer-events-none" />
                    )}

                    {/* スクロールバー - 展開時は非表示 */}
                    {!isOpinionsExpanded && allOpinions.length > 4 && (
                      <div className="absolute top-1 right-0 w-2.5 h-[106px] bg-black/16 rounded-full" />
                    )}
                  </div>

                  {/* 展開/折りたたみボタン - コンテナの外に配置 */}
                  {allOpinions.length > 4 && (
                    <div className="flex justify-center mt-4">
                      <button
                        type="button"
                        onClick={() =>
                          setIsOpinionsExpanded(!isOpinionsExpanded)
                        }
                        className="px-6 py-3 text-base font-semibold text-gray-700 hover:text-gray-900 hover:bg-gray-50 rounded-lg transition-colors duration-200"
                      >
                        {isOpinionsExpanded
                          ? "折りたたむ"
                          : `もっと見る (${allOpinions.length - 4}件)`}
                      </button>
                    </div>
                  )}
                </>
              );
            })()}
          </div>

          {/* 生成されたレポートセクション */}
          <div className="mb-8 px-6">
            {/* ヘッダー */}
            <div className="mb-6">
              <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 md:gap-0">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 bg-blue-100 rounded-full flex items-center justify-center">
                    <SquareChartGantt className="w-8 h-8 text-blue-400 stroke-2" />
                  </div>
                  <h2 className="text-2xl md:text-3xl font-bold text-gray-800 tracking-wide">
                    生成されたレポート
                  </h2>
                </div>
                <DownloadButton
                  onClick={() => printReport("all", questionTitle)}
                  disabled={
                    isDebateEmpty && isOpinionEmpty && isIllustrationEmpty
                  }
                >
                  すべてダウンロード
                </DownloadButton>
              </div>
            </div>

            {/* 印刷した資料の冒頭に載せる見出し。画面には出さず、印刷するときだけ表示する（src/index.css の @media print） */}
            <div data-print-header className="hidden">
              <p data-print-header-theme>{themeInfo?.theme?.title}</p>
              <h1 data-print-header-question>{questionData.question}</h1>
            </div>

            {/* 論点まとめカード */}
            <ReportCard
              title="論点まとめ"
              downloadButtonText="PDFダウンロード"
              printSection="debate"
              printSubject={questionTitle}
              markdown={
                isDebateEmpty
                  ? undefined
                  : buildDebateMarkdown(reportSource, debateData)
              }
              // 作ったが何も見つからなかったときも、作った日時は出す
              createdAt={debateData?.createdAt}
              isEmpty={isDebateEmpty}
              emptyDescription="多くの対話が集まると、論点をまとめたレポートが表示されるようになります。"
              {...foundNoDebateTexts}
              {...(withheldOutputs?.debate && withheldReportTexts)}
              {...redactedReportTexts}
            >
              <DebatePointsContent debateData={questionDetail?.debateData} />
            </ReportCard>

            {/* 意見まとめカード */}
            <ReportCard
              title="意見まとめ"
              downloadButtonText="PDFダウンロード"
              printSection="opinion"
              printSubject={questionTitle}
              markdown={
                isOpinionEmpty
                  ? undefined
                  : buildOpinionMarkdown(
                      reportSource,
                      questionDetail.reportExample
                    )
              }
              createdAt={
                isOpinionEmpty
                  ? undefined
                  : questionDetail.reportExample.createdAt
              }
              isEmpty={isOpinionEmpty}
              emptyDescription="多くの対話が集まると、意見をまとめたレポートが表示されるようになります。"
              {...(withheldOutputs?.report && withheldReportTexts)}
              {...redactedReportTexts}
            >
              <OpinionSummaryContent
                reportExample={
                  questionDetail?.reportExample ?? {
                    introduction:
                      "レポート例はまだ作成されていません。より多くの意見が集まるとレポート例が表示されるようになります。",
                    issues: [],
                  }
                }
              />
            </ReportCard>

            {/* イラスト要約カード */}
            <IllustrationReportCard
              title="イラスト要約"
              downloadButtonText="PDFダウンロード"
              printSection="illustration"
              printSubject={questionTitle}
              createdAt={questionDetail.visualReportCreatedAt}
              isEmpty={isIllustrationEmpty}
              emptyDescription="多くの対話が集まると、意見をまとめたイラストが表示されるようになります。"
              {...(withheldOutputs?.visual && withheldReportTexts)}
              {...redactedReportTexts}
            >
              <IllustrationSummaryContent
                visualReport={questionDetail?.visualReport}
                questionDetail={questionDetail}
              />
            </IllustrationReportCard>
          </div>
        </div>
        {!isWithdrawn && (
          <FloatingChat
            ref={chatRef}
            onSendMessage={handleSendMessage}
            disabled={isCommentDisabled}
            showStarters={showStarters}
            isReviewedBeforePublication={
              themeInfo?.theme?.opinionPublicationMode === "after_review"
            }
          />
        )}
      </ReferenceDocumentsProvider>
    );
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="text-center py-8">
        <p>質問の詳細を表示できません。</p>
      </div>
    </div>
  );
};

export default QuestionDetail;
