/**
 * 重要論点の詳細を取得するフック
 *
 * 目的: 重要論点（SharpQuestion）の詳細と、紐付いた課題・解決策を取得する。
 *       課題・解決策と重要論点の紐付けが終わった通知（Socket.IO の extraction-update）を受けたら、
 *       ページを更新しなくても新しい紐付けが見えるように、詳細を取り直す。
 *       管理者が意見を非公開にした・公開に戻した通知（opinions-changed。Issue #512）でも、同じく取り直す。
 *       取得には端末の参加者の ID を付け、参加者自身の意見に isMine を付けてもらう（自分の意見には「私もそう思う」等の代わりに「この意見を直す・足す」を出すため。issue #177, #186）。
 * 注意: 取り直しの間は isLoading を true にしない。読み込み中の表示に切り替わると、
 *       開いているチャットが消えてしまうため。
 *       抽出の通知（new-extraction）では取り直さない。抽出した直後はまだ紐付けが終わっておらず、
 *       どの重要論点に関係するかが決まっていないため。
 *       取得は通知のたびに並行して走りうるため、最後に始めた取得の応答だけを反映する
 *       （先に始めた取得の古い応答が、後から返って新しい詳細を上書きしないようにするため）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  OPINIONS_CHANGED_REFETCH_DELAY_MS,
  coalesceCalls,
} from "../lib/coalesceCalls";
import { apiClient } from "../services/api/apiClient";
import { socketClient } from "../services/socket/socketClient";
import type {
  Question,
  QuestionRedaction,
  RelatedProblem,
  RelatedSolution,
} from "../types";
import { userIdManager } from "../utils/userIdManager";

export interface QuestionDetailResponse {
  question: Omit<Question, "questionText"> & {
    /** 管理者が文を伏せた論点（redaction を持つ）では、tagLine・tags とともに API が返さない（Issue #596） */
    questionText?: string;
    redaction?: QuestionRedaction;
    voteCount: number;
  };
  debateData: {
    axes: {
      title: string;
      options: {
        label: string;
        description: string;
      }[];
    }[];
    agreementPoints: string[];
    disagreementPoints: string[];
    createdAt?: string;
  };
  relatedProblems: RelatedProblem[];
  relatedSolutions: RelatedSolution[];
  reportExample: {
    introduction: string;
    issues: {
      title: string;
      description: string;
    }[];
    createdAt?: string;
  };
  visualReport: string;
  /** イラスト要約を作った日時。無いとき・論点の文を伏せたときは null */
  visualReportCreatedAt?: string | null;
  /**
   * 非公開にした意見をもとに作られているため、作り直すまで API が返さない資料（Issue #512）。
   * true の資料は、対応する項目（debateData・reportExample・visualReport）が null になる
   */
  withheldOutputs?: { debate: boolean; report: boolean; visual: boolean };
  participantCount?: number;
  dialogueCount?: number;
}

/**
 * 重要論点の詳細を取得し、紐付けの完了通知を受けたら取り直す
 * @param themeId - テーマ ID
 * @param questionId - 重要論点 ID
 * @returns 詳細・初回読み込み中かどうか・初回取得のエラー
 */
export function useQuestionDetail(themeId: string, questionId: string) {
  const [questionDetail, setQuestionDetail] =
    useState<QuestionDetailResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 最後に始めた取得の連番。応答が返ったとき、これと一致しなければ古い応答として捨てる */
  const latestRequestIdRef = useRef(0);
  /** 詳細を1度でも表示できたか。取り直しの失敗をエラーにするかの判断に使う */
  const hasDetailRef = useRef(false);

  /**
   * 詳細を取得する
   * @param mode - "initial" は初回の取得（読み込み中にする）、"quiet" は通知による取り直し（読み込み中にしない）
   * 注意: 最後に始めた取得の応答だけを反映する。初回の取得が取り直しに追い越された場合は、
   *       取り直しの応答で読み込み中を終える。
   *       取り直しの失敗は、詳細を表示できていればエラーにしない。エラーにするとページ全体が
   *       エラー表示に切り替わり、表示中の詳細と開いているチャットが消えるため。失敗は記録し、
   *       表示中の詳細をそのまま残す。一時的な失敗は apiClient.getQuestionDetails が再試行しており、
   *       再試行しても失敗した場合も、次の紐付けの完了通知で再び取り直す。
   *       詳細をまだ表示できていない場合は、取り直しの失敗もエラーにする（読み込み中のまま止めないため）。
   */
  const loadDetail = useCallback(
    async (mode: "initial" | "quiet") => {
      latestRequestIdRef.current += 1;
      const requestId = latestRequestIdRef.current;
      if (mode === "initial") {
        hasDetailRef.current = false;
        setIsLoading(true);
        setError(null);
      }

      // 参加者の ID は、ユーザー情報の取得を待たずに使えるよう、端末に保存した値を直接読む
      const result = await apiClient.getQuestionDetails(
        questionId,
        themeId,
        userIdManager.getUserId()
      );
      if (requestId !== latestRequestIdRef.current) return;

      if (result.isOk()) {
        hasDetailRef.current = true;
        setQuestionDetail(result.value);
        setIsLoading(false);
        return;
      }

      console.error("Error fetching question detail:", result.error);
      if (mode === "initial" || !hasDetailRef.current) {
        setError(`質問の取得に失敗しました: ${result.error.message}`);
        setIsLoading(false);
      }
    },
    [themeId, questionId]
  );

  useEffect(() => {
    void loadDetail("initial");
  }, [loadDetail]);

  // 紐付けの完了通知か、意見の公開状態が変わった通知を受けたら、詳細を取り直す
  useEffect(() => {
    if (!themeId) return;

    socketClient.subscribeToTheme(themeId);
    const unsubscribeExtractionUpdate = socketClient.onExtractionUpdate(() => {
      void loadDetail("quiet");
    });
    const refetch = coalesceCalls(
      () => void loadDetail("quiet"),
      OPINIONS_CHANGED_REFETCH_DELAY_MS
    );
    const unsubscribeOpinionsChanged = socketClient.onOpinionsChanged(
      (event) => {
        if (event.themeId === themeId) refetch.call();
      }
    );

    return () => {
      refetch.cancel();
      unsubscribeOpinionsChanged();
      unsubscribeExtractionUpdate();
      socketClient.unsubscribeFromTheme(themeId);
    };
  }, [themeId, loadDetail]);

  return { questionDetail, isLoading, error };
}
