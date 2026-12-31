import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { type FloatingChatRef } from "../components/chat";
import ThemeDetailTemplate from "../components/theme/ThemeDetailTemplate";
import { useAuth } from "../contexts/AuthContext";
import { useMock } from "../contexts/MockContext";
import { useThemeDetail } from "../hooks/useThemeDetail";
import {
  OPINIONS_CHANGED_REFETCH_DELAY_MS,
  coalesceCalls,
} from "../lib/coalesceCalls";
import type { OpinionOrigin } from "../lib/opinionReaction";
import { ThemeDetailChatManager } from "../services/chatManagers/ThemeDetailChatManager";
import { socketClient } from "../services/socket/socketClient";
import type { NewExtractionEvent } from "../services/socket/socketClient";
import type { Message } from "../types";
import { SystemMessage, SystemNotification } from "../types";

/**
 * 「寄せられた意見」に表示する課題・解決策
 * isMine は参加者自身の意見か。true の意見には「私もそう思う」等の代わりに「この意見を直す・足す」を出す（issue #177, #186）
 */
type OpinionItem = { id: string; text: string; isMine: boolean };

const ThemeDetail = () => {
  const { themeId } = useParams<{ themeId: string }>();
  const { isMockMode } = useMock();
  const { user } = useAuth();
  const floatingChatRef = useRef<FloatingChatRef>(null);
  const [chatManager, setChatManager] = useState<ThemeDetailChatManager | null>(
    null
  );
  /** 今のチャットの、保存された会話の読み込みが終わったか。終わるまで会話の始め方の案内を出さない（issue #204） */
  const [isHistoryLoaded, setIsHistoryLoaded] = useState(false);

  const {
    themeDetail: apiThemeDetail,
    isLoading: apiIsLoading,
    error: apiError,
    refetch: refetchThemeDetail,
  } = useThemeDetail(themeId || "");

  const themeDetail = isMockMode ? null : apiThemeDetail;

  const [opinions, setOpinions] = useState<{
    issues: OpinionItem[];
    solutions: OpinionItem[];
  }>({ issues: [], solutions: [] });
  /**
   * Socket.IO で先に受け取り、取得した詳細にまだ含まれていないかもしれない意見の ID。
   * 詳細を取り直したとき、これに無い意見は残さない（管理者が非公開にした意見を消すため。Issue #512）
   */
  const receivedOpinionIdsRef = useRef(new Set<string>());
  const isLoading = isMockMode ? false : apiIsLoading;
  const error = isMockMode ? null : apiError;

  const isCommentDisabled = isMockMode
    ? false
    : themeDetail?.theme?.status === "closed";

  const mockThemeData: {
    _id: string;
    title: string;
    description: string;
    tags: string[];
  } = {
    _id: themeId || "",
    title: "若者の雇用とキャリア支援",
    description:
      "若者の雇用不安や将来への不安を解消し、安心してキャリアを築ける社会の実現について議論します。新卒一括採用や終身雇用の変化、フリーランスの増加など、働き方の多様化に対応した支援策を考えます。",
    tags: [],
  };

  const mockKeyQuestions = [
    {
      id: 1,
      question:
        "どうすれば若者が安心して多様な働き方を選択できる社会になるか？",
      tagLine: "多様な働き方の選択肢",
      tags: ["雇用", "キャリア", "選択"],
      voteCount: 42,
      issueCount: 15,
      solutionCount: 23,
    },
    {
      id: 2,
      question: "新卒一括採用に代わる、若者の能力を活かせる採用の仕組みとは？",
      tagLine: "能力重視の採用へ",
      tags: ["採用", "新卒", "能力"],
      voteCount: 38,
      issueCount: 12,
      solutionCount: 18,
    },
    {
      id: 3,
      question: "若者のキャリア教育はどのように改善すべきか？",
      tagLine: "キャリア教育の改革",
      tags: ["教育", "キャリア"],
      voteCount: 35,
      issueCount: 10,
      solutionCount: 16,
    },
  ].sort((a, b) => b.voteCount - a.voteCount);

  const mockIssues = [
    {
      id: 1,
      text: "新卒一括採用の仕組みが、若者のキャリア選択の幅を狭めている",
    },
    { id: 2, text: "大学教育と実社会で求められるスキルにギャップがある" },
    { id: 3, text: "若者の非正規雇用が増加し、将来設計が立てにくい" },
    {
      id: 4,
      text: "キャリア教育が不十分で、自分に合った仕事を見つけられない若者が多い",
    },
    { id: 5, text: "地方の若者は都市部に比べて就職機会が限られている" },
  ];

  const mockSolutions = [
    { id: 1, text: "インターンシップ制度の拡充と単位認定の推進" },
    { id: 2, text: "職業体験プログラムを中高生から段階的に導入する" },
    { id: 3, text: "若者向けのキャリアカウンセリングサービスの無料提供" },
    { id: 4, text: "リモートワークの推進による地方在住若者の就業機会拡大" },
    { id: 5, text: "若者の起業支援と失敗しても再チャレンジできる制度の整備" },
  ];

  const handleNewMessage = (message: Message) => {
    if (floatingChatRef.current) {
      const messageType =
        message instanceof SystemNotification
          ? "system-message"
          : message instanceof SystemMessage
            ? "system"
            : "user";

      // 通知の全文（detail）も渡し、チャットで開いて読めるようにする
      const detail =
        message instanceof SystemNotification ? message.detail : undefined;
      // AI の発言の引用も渡し、引用のラベルをボタンにできるようにする（issue #273）
      const referenceCitations =
        message instanceof SystemMessage
          ? message.referenceCitations
          : undefined;
      floatingChatRef.current.addMessage(
        message.content,
        messageType,
        detail,
        referenceCitations
      );
    }
  };

  // レンダーをまたいで安定した参照を維持するためuseCallbackで定義する
  const handleNewExtraction = useCallback((extraction: NewExtractionEvent) => {
    // 管理者の確認を待つ意見（Issue #512）は、本人にもまだ一覧に出さない。載ったと取り違えないようにするため
    if (extraction.awaitingReview) return;
    const { type, data, room } = extraction;
    receivedOpinionIdsRef.current.add(data._id);
    // スレッドのルームは持ち主だけが購読できるため、そこから届いた抽出は自分の発言から抽出されたもの
    const item: OpinionItem = {
      id: data._id,
      text: data.statement,
      isMine: room === "thread",
    };

    if (type === "problem") {
      setOpinions((prev) => {
        const exists = prev.issues.some((issue) => issue.id === data._id);
        if (exists) return prev;
        return {
          ...prev,
          issues: [item, ...prev.issues],
        };
      });
    } else if (type === "solution") {
      setOpinions((prev) => {
        const exists = prev.solutions.some(
          (solution) => solution.id === data._id
        );
        if (exists) return prev;
        return {
          ...prev,
          solutions: [item, ...prev.solutions],
        };
      });
    }
  }, []);

  useEffect(() => {
    if (!themeId) return;

    const themeName = isMockMode
      ? mockThemeData.title
      : (themeDetail?.theme?.title ?? "");

    if (themeName && user.id) {
      const manager = new ThemeDetailChatManager({
        themeId,
        themeName,
        userId: user.id,
        onNewMessage: handleNewMessage,
        onNewExtraction: handleNewExtraction,
        onHistoryLoaded: () => setIsHistoryLoaded(true),
      });

      setChatManager(manager);

      return () => {
        manager.cleanup();
        setIsHistoryLoaded(false);
      };
    }
  }, [
    themeId,
    isMockMode,
    themeDetail?.theme?.title,
    user?.id,
    handleNewExtraction,
  ]);

  // テーマ切り替え時にopinionsをリセットする
  useEffect(() => {
    receivedOpinionIdsRef.current.clear();
    setOpinions({ issues: [], solutions: [] });
  }, [themeId]);

  // themeDetailの取得データをopinionsにupsertする（id一致時は上書き、未存在時は追加）
  useEffect(() => {
    if (!themeDetail) return;
    const receivedOpinionIds = new Set(receivedOpinionIdsRef.current);

    setOpinions((prev) => {
      // APIデータ（createdAt降順）を先にMapに登録してソート順を維持する
      const issueMap = new Map<string, OpinionItem>();
      for (const issue of themeDetail.issues ?? []) {
        // _idが欠損している不正なデータはスキップする
        if (!issue._id) continue;
        issueMap.set(issue._id, {
          id: issue._id,
          text: issue.statement ?? "",
          isMine: issue.isMine === true,
        });
      }

      const solutionMap = new Map<string, OpinionItem>();
      for (const solution of themeDetail.solutions ?? []) {
        // _idが欠損している不正なデータはスキップする
        if (!solution._id) continue;
        solutionMap.set(solution._id, {
          id: solution._id,
          text: solution.statement ?? "",
          isMine: solution.isMine === true,
        });
      }

      // WebSocketで先受けしたアイテム（APIにまだ含まれていないもの）は先頭に追加する
      const prevOnlyIssues = prev.issues.filter(
        (issue) => receivedOpinionIds.has(issue.id) && !issueMap.has(issue.id)
      );
      const prevOnlySolutions = prev.solutions.filter(
        (solution) =>
          receivedOpinionIds.has(solution.id) && !solutionMap.has(solution.id)
      );

      return {
        issues: [...prevOnlyIssues, ...Array.from(issueMap.values())],
        solutions: [...prevOnlySolutions, ...Array.from(solutionMap.values())],
      };
    });
  }, [themeDetail]);

  // ページレベルでWebSocket購読を設定し、新しい抽出データをopinions stateに反映する
  useEffect(() => {
    if (!themeId || isMockMode) return;

    socketClient.subscribeToTheme(themeId);
    const unsubscribeNewExtraction =
      socketClient.onNewExtraction(handleNewExtraction);
    // 管理者が意見を非公開にした・公開に戻したら、詳細を取り直す（Issue #512）
    const refetch = coalesceCalls(
      refetchThemeDetail,
      OPINIONS_CHANGED_REFETCH_DELAY_MS
    );
    const unsubscribeOpinionsChanged = socketClient.onOpinionsChanged(
      (event) => {
        if (event.themeId !== themeId) return;
        // ここまでに届いた意見は保存済みなので、公開中なら取り直した詳細に含まれる
        receivedOpinionIdsRef.current.clear();
        refetch.call();
      }
    );

    return () => {
      refetch.cancel();
      unsubscribeOpinionsChanged();
      unsubscribeNewExtraction();
      socketClient.unsubscribeFromTheme(themeId);
    };
  }, [themeId, isMockMode, handleNewExtraction, refetchThemeDetail]);

  /**
   * 「寄せられた意見」への反応から、その意見を起点にテーマ全体のチャットで対話を始める（issue #177）
   */
  const handleReactToOpinion = (origin: OpinionOrigin, opinionText: string) => {
    if (!chatManager) return;
    void chatManager.startFromOpinion(origin, opinionText);
  };

  const handleSendMessage = async (message: string): Promise<boolean> =>
    chatManager ? chatManager.addMessage(message, "user") : false;

  if (!isMockMode && isLoading) {
    return (
      <div className="container mx-auto px-4 py-8 xl:max-w-none">
        <div className="text-center py-8">
          <p>テーマの詳細を読み込み中...</p>
        </div>
      </div>
    );
  }

  if (!isMockMode && error) {
    return (
      <div className="container mx-auto px-4 py-8 xl:max-w-none">
        <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">
          <p>{error}</p>
        </div>
      </div>
    );
  }

  if (isMockMode || themeDetail) {
    const templateProps = isMockMode
      ? {
          theme: mockThemeData,
          keyQuestions: mockKeyQuestions,
          issues: mockIssues,
          solutions: mockSolutions,
        }
      : {
          theme: {
            _id: themeDetail?.theme?._id ?? "",
            title: themeDetail?.theme?.title ?? "",
            description: themeDetail?.theme?.description ?? "",
            tags: themeDetail?.theme?.tags ?? [],
            status: themeDetail?.theme?.status,
            resultUsage: themeDetail?.theme?.resultUsage,
            resultUsageUpdatedAt: themeDetail?.theme?.resultUsageUpdatedAt,
            hostReply: themeDetail?.theme?.hostReply,
            hostReplyUpdatedAt: themeDetail?.theme?.hostReplyUpdatedAt,
          },
          isReviewedBeforePublication:
            themeDetail?.theme?.opinionPublicationMode === "after_review",
          otherOpinionGroups:
            themeDetail?.otherOpinions?.groups.map((group) => ({
              id: group._id,
              summary: group.summary,
            })) ?? [],
          keyQuestions:
            themeDetail?.keyQuestions?.map((q) => ({
              id: q._id ?? "",
              question: q.questionText ?? "",
              tagLine: q.tagLine ?? "",
              tags: q.tags ?? [],
              voteCount: q.voteCount ?? 0,
              issueCount: q.issueCount ?? 0,
              solutionCount: q.solutionCount ?? 0,
            })) ?? [],
          issues: opinions.issues,
          solutions: opinions.solutions,
          // 管理者が取り下げた論点（issue #272）。テーマが見せない設定なら空配列が届く
          withdrawnQuestions: themeDetail?.withdrawnQuestions ?? [],
          hiddenOpinions: themeDetail?.hiddenOpinions,
        };

    return (
      <ThemeDetailTemplate
        {...templateProps}
        onSendMessage={handleSendMessage}
        onReactToOpinion={handleReactToOpinion}
        disabled={isCommentDisabled}
        showClosedBanner={isCommentDisabled}
        showStarters={isHistoryLoaded}
        ref={floatingChatRef}
      />
    );
  }

  return (
    <div className="container mx-auto px-4 py-8 xl:max-w-none">
      <div className="text-center py-8">
        <p>テーマの詳細を表示できません。</p>
      </div>
    </div>
  );
};

export default ThemeDetail;
