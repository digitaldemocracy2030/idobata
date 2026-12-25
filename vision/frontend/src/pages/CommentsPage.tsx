import { useState } from "react";
import { useParams } from "react-router-dom";
import BreadcrumbView from "../components/common/BreadcrumbView";
import OpinionCard from "../components/question/OpinionCard";
import { Button } from "../components/ui/button";
import { useMock, useNavigate } from "../contexts/MockContext";
import { useQuestionDetail } from "../hooks/useQuestionDetail";
import { useThemeDetail } from "../hooks/useThemeDetail";
import type {
  OpinionReaction,
  PendingOpinionStart,
} from "../lib/opinionReaction";
import { REDACTED_QUESTION_TEXT } from "../lib/questionWithdrawal";

const CommentsPage = () => {
  const { themeId, qId } = useParams<{ themeId: string; qId: string }>();
  const { isMockMode } = useMock();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<"issues" | "solutions">("issues");

  /**
   * 意見への反応から、その意見を起点に論点ページのチャットで対話を始める（issue #177）
   * この画面にはチャットがないため、論点ページへ移動し、始める指示を遷移の状態で渡す
   */
  const startChatFromOpinion = (
    type: "problem" | "solution",
    id: string,
    opinionText: string,
    reaction: OpinionReaction
  ) => {
    const opinionStart: PendingOpinionStart = {
      origin: { type, id, reaction },
      opinionText,
    };
    navigate(`/themes/${themeId}/questions/${qId}`, {
      state: { opinionStart },
    });
  };

  const {
    questionDetail: fetchedQuestionDetail,
    isLoading,
    error,
  } = useQuestionDetail(themeId || "", qId || "");
  const { themeDetail: fetchedThemeDetail } = useThemeDetail(themeId || "");
  const questionDetail = isMockMode ? null : fetchedQuestionDetail;
  const themeDetail = isMockMode ? null : fetchedThemeDetail;
  // 終了したテーマでは対話を始められないため、反応ボタンを押せなくする（論点ページと同じ判定）
  const isCommentDisabled = themeDetail?.theme?.status === "closed";
  // 取り下げた論点では新しい会話を受け付けないため、反応ボタンを出さない（論点ページと同じ扱い。Issue #593）
  const isWithdrawn = questionDetail?.question?.status === "withdrawn";
  const mockQuestionData = {
    question: {
      _id: qId,
      questionText:
        "どうすれば若者が安心してキャリアを築ける社会を実現できるか？",
      themeId: themeId,
      voteCount: 42,
    },
    relatedProblems: [
      {
        _id: "p1",
        statement: "新卒一括採用の仕組みが、若者のキャリア選択の幅を狭めている",
        relevanceScore: 0.95,
      },
      {
        _id: "p2",
        statement: "大学教育と実社会で求められるスキルにギャップがある",
        relevanceScore: 0.87,
      },
      {
        _id: "p3",
        statement: "若者の非正規雇用が増加し、将来設計が立てにくい",
        relevanceScore: 0.82,
      },
      {
        _id: "p4",
        statement:
          "キャリア教育が不十分で、自分に合った仕事を見つけられない若者が多い",
        relevanceScore: 0.78,
      },
      {
        _id: "p5",
        statement: "地方の若者は都市部に比べて就職機会が限られている",
        relevanceScore: 0.75,
      },
    ],
    relatedSolutions: [
      {
        _id: "s1",
        statement: "インターンシップ制度の拡充と単位認定の推進",
        relevanceScore: 0.92,
      },
      {
        _id: "s2",
        statement: "職業体験プログラムを中高生から段階的に導入する",
        relevanceScore: 0.88,
      },
      {
        _id: "s3",
        statement: "若者向けのキャリアカウンセリングサービスの無料提供",
        relevanceScore: 0.84,
      },
      {
        _id: "s4",
        statement: "リモートワークの推進による地方在住若者の就業機会拡大",
        relevanceScore: 0.79,
      },
      {
        _id: "s5",
        statement: "若者の起業支援と失敗しても再チャレンジできる制度の整備",
        relevanceScore: 0.76,
      },
    ],
  };

  if (!isMockMode && isLoading) {
    return (
      <div className="container mx-auto px-4 py-8">
        <div className="text-center py-8">
          <p>コメントを読み込み中...</p>
        </div>
      </div>
    );
  }

  if (!isMockMode && error) {
    return (
      <div className="container mx-auto px-4 py-8">
        <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">
          <p>{error}</p>
        </div>
      </div>
    );
  }

  if (isMockMode || questionDetail) {
    const currentQuestionDetail = isMockMode
      ? mockQuestionData
      : questionDetail;
    const breadcrumbItems = [
      { label: "テーマ一覧", href: "/themes" },
      {
        label: themeDetail?.theme?.title || "テーマ",
        href: `/themes/${themeId}`,
      },
      {
        label:
          currentQuestionDetail.question.questionText ?? REDACTED_QUESTION_TEXT,
        href: `/themes/${themeId}/questions/${qId}`,
      },
      {
        label: "コメント一覧",
        href: `/themes/${themeId}/questions/${qId}/comments`,
      },
    ];

    // isMine は参加者自身の意見か。true の意見には「私もそう思う」等の代わりに「この意見を直す・足す」を出す（issue #177, #186）
    const mapProblemToOpinion = (p) => ({
      id: p._id,
      text: p.statement,
      relevance: Math.round(p.relevanceScore * 100) || 0,
      isMine: p.isMine === true,
    });

    const mapSolutionToOpinion = (s) => ({
      id: s._id,
      text: s.statement,
      relevance: Math.round(s.relevanceScore * 100) || 0,
      isMine: s.isMine === true,
    });

    const createRepeatedData = (items, mapFn) =>
      Array(3)
        .fill(null)
        .flatMap((_, repeatIndex) =>
          items.map((item) => ({
            ...mapFn(item),
            id: `${mapFn(item).id}_${repeatIndex}`, // Ensure unique IDs
          }))
        );

    const issuesData = isMockMode
      ? createRepeatedData(
          currentQuestionDetail.relatedProblems,
          mapProblemToOpinion
        )
      : currentQuestionDetail.relatedProblems.map(mapProblemToOpinion);

    const solutionsData = isMockMode
      ? createRepeatedData(
          currentQuestionDetail.relatedSolutions,
          mapSolutionToOpinion
        )
      : currentQuestionDetail.relatedSolutions.map(mapSolutionToOpinion);

    const opinions = {
      issues: issuesData,
      solutions: solutionsData,
    };

    return (
      <div className="container mx-auto px-4 py-8">
        <BreadcrumbView items={breadcrumbItems} />

        <div className="mb-8">
          <div className="flex justify-between items-center mb-4">
            <h1 className="text-2xl font-semibold">コメント一覧</h1>
            <Button
              variant="outline"
              size="sm"
              className="text-sm"
              onClick={() => navigate(-1)}
            >
              質問ページに戻る
            </Button>
          </div>

          <div className="flex border-b border-neutral-200 mb-4 sticky top-[66px] bg-white z-10 w-full">
            <button
              className={`flex-1 py-2 px-4 text-base font-bold ${activeTab === "issues" ? "border-b-4 border-primary-500 text-primary-700" : "text-neutral-700"}`}
              onClick={() => setActiveTab("issues")}
              type="button"
            >
              課題点 ({opinions.issues.length})
            </button>
            <button
              className={`flex-1 py-2 px-4 text-base font-bold ${activeTab === "solutions" ? "border-b-4 border-primary-500 text-primary-700" : "text-neutral-700"}`}
              onClick={() => setActiveTab("solutions")}
              type="button"
            >
              解決策 ({opinions.solutions.length})
            </button>
          </div>

          <div className="space-y-3">
            {activeTab === "issues"
              ? opinions.issues.map((issue) => (
                  <OpinionCard
                    key={issue.id}
                    text={issue.text}
                    type="課題点"
                    relevance={issue.relevance || 0}
                    reactionDisabled={isCommentDisabled}
                    onReact={
                      isWithdrawn
                        ? undefined
                        : (reaction) =>
                            startChatFromOpinion(
                              "problem",
                              issue.id,
                              issue.text,
                              reaction
                            )
                    }
                    isMine={issue.isMine}
                  />
                ))
              : opinions.solutions.map((solution) => (
                  <OpinionCard
                    key={solution.id}
                    text={solution.text}
                    type="解決策"
                    relevance={solution.relevance || 0}
                    reactionDisabled={isCommentDisabled}
                    onReact={
                      isWithdrawn
                        ? undefined
                        : (reaction) =>
                            startChatFromOpinion(
                              "solution",
                              solution.id,
                              solution.text,
                              reaction
                            )
                    }
                    isMine={solution.isMine}
                  />
                ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="text-center py-8">
        <p>コメントを表示できません。</p>
      </div>
    </div>
  );
};

export default CommentsPage;
