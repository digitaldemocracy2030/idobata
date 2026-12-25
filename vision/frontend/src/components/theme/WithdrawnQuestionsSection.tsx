/**
 * 管理者が取り下げた重要論点のセクション（issue #272）
 *
 * テーマ詳細ページの重要論点の下に、取り下げた論点を「論点の文・取り下げの理由・取り下げた日付」とともに並べる。
 * 公開中の論点を入れ替えると、取り下げた論点の数が増えるため（issue #293）、常に見せると
 * どれが今の論点か迷わせる。そこで最初は折りたたみ、件数を書いた見出しを押したときだけ開く。
 * 管理者が文を伏せた論点（Issue #596）は、文の代わりに伏せたことと理由を出す。取り下げの理由と日付は見せたままにする。
 * 取り下げた論点のページは読むだけで、新しい会話や「気になる」はできない。
 * 取り下げた論点が無いとき（テーマが見せない設定のときを含む）は何も表示しない。
 */
import { Ban, ChevronDown } from "lucide-react";
import { Link } from "../../contexts/MockContext";
import {
  REDACTED_QUESTION_TEXT,
  formatWithdrawalDate,
} from "../../lib/questionWithdrawal";
import type { WithdrawnQuestion } from "../../types";
import { Card, CardContent, CardTitle } from "../ui/card";

interface WithdrawnQuestionsSectionProps {
  themeId: string;
  /** 取り下げた論点（テーマ詳細の API の withdrawnQuestions） */
  questions: WithdrawnQuestion[];
}

const WithdrawnQuestionsSection = ({
  themeId,
  questions,
}: WithdrawnQuestionsSectionProps) => {
  if (questions.length === 0) {
    return null;
  }

  return (
    <details className="group mb-8">
      <summary className="inline-flex items-center gap-1 cursor-pointer select-none text-base text-muted-foreground hover:text-foreground">
        管理者が取り下げた論点（{questions.length}件）
        <ChevronDown
          className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <p className="text-base text-muted-foreground mt-3 mb-4">
        管理者が取り下げた論点です。これまでの内容は閲覧できますが、新しい会話や「気になる」はできません。
      </p>
      <ul className="space-y-4">
        {questions.map((question) => (
          <li key={question._id}>
            <Link
              to={`/themes/${themeId}/questions/${question._id}`}
              className="block"
            >
              <Card className="bg-muted/40 hover:shadow-md transition-all duration-200">
                <CardContent className="p-4">
                  <CardTitle className="font-semibold text-lg mb-2 text-muted-foreground">
                    {question.redaction
                      ? REDACTED_QUESTION_TEXT
                      : (question.tagLine ?? question.questionText)}
                  </CardTitle>
                  {question.redaction && (
                    <p className="text-base text-muted-foreground mb-3">
                      {formatWithdrawalDate(question.redaction.redactedAt)}
                      に伏せました。理由: {question.redaction.reason}
                    </p>
                  )}
                  {question.tagLine && (
                    <p className="text-base text-muted-foreground mb-3">
                      {question.questionText}
                    </p>
                  )}
                  <p className="flex items-start gap-1 text-base text-zinc-800">
                    <Ban
                      className="h-4 w-4 mt-1 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>
                      {formatWithdrawalDate(question.withdrawal.withdrawnAt)}
                      に取り下げ。理由: {question.withdrawal.reason}
                    </span>
                  </p>
                </CardContent>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
};

export default WithdrawnQuestionsSection;
