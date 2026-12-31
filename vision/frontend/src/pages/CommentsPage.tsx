import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import BreadcrumbView from "../components/common/BreadcrumbView";
import OpinionCard from "../components/question/OpinionCard";
import { Button } from "../components/ui/button";
import { useQuestionDetail } from "../hooks/useQuestionDetail";
import { useThemeDetail } from "../hooks/useThemeDetail";
import type {
  OpinionReaction,
  PendingOpinionStart,
} from "../lib/opinionReaction";
import { REDACTED_QUESTION_TEXT } from "../lib/questionWithdrawal";

const CommentsPage = () => {
  const { themeId, qId } = useParams<{ themeId: string; qId: string }>();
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

  const { questionDetail, isLoading, error } = useQuestionDetail(
    themeId || "",
    qId || ""
  );
  const { themeDetail } = useThemeDetail(themeId || "");
  // 終了したテーマでは対話を始められないため、反応ボタンを押せなくする（論点ページと同じ判定）
  const isCommentDisabled = themeDetail?.theme?.status === "closed";
  // 取り下げた論点では新しい会話を受け付けないため、反応ボタンを出さない（論点ページと同じ扱い。Issue #593）
  const isWithdrawn = questionDetail?.question?.status === "withdrawn";

  if (isLoading) {
    return (
      <div className="container mx-auto px-4 py-8">
        <div className="text-center py-8">
          <p>コメントを読み込み中...</p>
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
    const breadcrumbItems = [
      { label: "テーマ一覧", href: "/themes" },
      {
        label: themeDetail?.theme?.title || "テーマ",
        href: `/themes/${themeId}`,
      },
      {
        label: questionDetail.question.questionText ?? REDACTED_QUESTION_TEXT,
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

    const opinions = {
      issues: questionDetail.relatedProblems.map(mapProblemToOpinion),
      solutions: questionDetail.relatedSolutions.map(mapSolutionToOpinion),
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
