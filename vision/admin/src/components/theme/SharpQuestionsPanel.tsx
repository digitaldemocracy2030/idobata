/**
 * テーマの重要論点パネル
 *
 * テーマ編集ページの「重要論点」タブに表示する。重要論点の生成と一覧表示、
 * 論点ごとのイラストまとめ・論点まとめ・市民意見レポートの生成を行う。
 * 一覧には論点ごとの「気になる」の数（issue #178）も表示する。
 * 論点は1件ずつではなく、ひとそろいのセットとして扱う（issue #293）。管理者が都合のよい論点だけを
 * 選べないよう、1件ずつ公開・削除・取り下げる操作は置かない。
 * - 生成した論点は下書きのセットになり、参加者には表示されない（issue #272）。論点がある状態で生成すると
 *   「作り直し」になり、前の下書きのセットは新しい論点に置き換わる
 * - 下書きのセットは、まとめて公開するか、まとめて破棄する。公開すると、公開中のセットは同じ理由で
 *   まとめて取り下げられる。取り下げた論点と記録は残り、テーマの設定に従って参加者に理由とともに表示される
 * - 下書き・取り下げた論点では、イラストまとめ・論点まとめ・市民意見レポートを生成できない
 * - 生成方法（LLM 方式・クラスタリング方式）を生成ボタンのそばで選び、テーマに保存する（issue #296）。
 *   保存が終わるまでは生成ボタンを押させない（前の方式で作り直さないため）
 * - クラスタリング方式で作ったときの意見の散布図を表示する（issue #301）。散布図は下書きを公開するかを
 *   判断する材料のため、下書きがあるときは「下書きの確認」の中に、まとまりの一覧と並べて置く（issue #277）。
 *   下書きが無いときは、論点の一覧の下に閉じた形で置く。論点一覧を読み直すたびに、散布図も読み直す
 *
 * 注意: ここでの操作は API をすぐに呼び出す。テーマ設定のフォームの保存とは関係しない。
 */
import React, { useEffect, useRef, useState } from "react";
import type { FC } from "react";
import { apiClient } from "../../services/api/apiClient";
import type {
  Question,
  QuestionGenerationMethod,
} from "../../services/api/types";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import QuestionClusterMapSection from "./QuestionClusterMapSection";
import ResolvedModelText, {
  RESOLVED_MODEL_LOAD_ERROR,
} from "./ResolvedModelText";
import { useThemeModelSettings } from "./useThemeModelSettings";

interface SharpQuestionsPanelProps {
  /** 重要論点を扱うテーマの ID */
  themeId: string;
  /** テーマに保存した重要論点の生成方法（issue #296）。未設定なら LLM 方式 */
  questionGenerationMethod?: QuestionGenerationMethod;
  /** 変えると、使われるモデルを読み直す（AIパイプラインを保存したとき） */
  modelSettingsVersion?: number;
}

/** 生成方法を選んでいないテーマで使う方法（バックエンドの既定と同じ） */
const DEFAULT_QUESTION_GENERATION_METHOD: QuestionGenerationMethod = "llm";

/** 生成方法ごとの表示名と、管理者が方式を選ぶための向き・不向きの説明 */
const QUESTION_GENERATION_METHOD_OPTIONS: readonly {
  value: QuestionGenerationMethod;
  label: string;
  description: string;
}[] = [
  {
    value: "llm",
    label: "LLM 方式（既定）",
    description:
      "課題の全件をまとめて AI に渡して論点を作ります。課題が少ないテーマや、インポートした意見が主なテーマでも作れます。",
  },
  {
    value: "clustering",
    label: "クラスタリング方式",
    description:
      "内容の近い課題をグループに分け、一定の規模以上のグループごとに論点を1つ作り、もとになった課題を記録します。規模は意見の件数（3件以上）で数えます。課題が4件未満のときや、規模を満たすグループが無いときは作れません。",
  },
];

/** 論点を保存するたびに自動で動く、意見との紐付けの処理 */
const LINKING_STAGE = {
  id: "linking",
  label: "リンキング判定（生成の後に自動で実行）",
};

/**
 * 生成方法ごとに使う処理（パイプラインのステージ）。並びは使う順（Issue #568）
 * 注意: クラスタリング方式は、これらの前に埋め込みのモデルも使う
 */
const STAGES_BY_GENERATION_METHOD: Record<
  QuestionGenerationMethod,
  readonly { id: string; label: string }[]
> = {
  llm: [{ id: "question_generation", label: "重要論点生成" }, LINKING_STAGE],
  clustering: [
    { id: "cluster_stance", label: "立場の判定（クラスタごと）" },
    {
      id: "question_generation_cluster",
      label: "重要論点生成（クラスタごと）",
    },
    LINKING_STAGE,
  ],
};

/**
 * 下書きの論点かを判定する
 *
 * 注意: 状態を持たない以前の論点は、公開中として扱う（下書きではない）。
 */
const isDraftQuestion = (question: Question): boolean =>
  question.status === "draft";

/**
 * 取り下げた論点かを判定する（issue #272）
 */
const isWithdrawnQuestion = (question: Question): boolean =>
  question.status === "withdrawn";

/**
 * 参加者が会話・「気になる」できる公開中の論点かを判定する（状態を持たない以前の論点を含む）
 */
const isActiveQuestion = (question: Question): boolean =>
  !isDraftQuestion(question) && !isWithdrawnQuestion(question);

/**
 * イラストまとめ・論点まとめ・市民意見レポートを生成できない論点かを判定する
 *
 * 下書き（公開前）と取り下げた論点では生成できない。バックエンドも 409 で拒否する。
 */
const isGenerationBlocked = (question: Question): boolean =>
  isDraftQuestion(question) || isWithdrawnQuestion(question);

/**
 * サーバーが管理者向けの理由を添えて操作を断ったときの HTTP ステータス
 *
 * - 409: 業務上の決まりで断った（別の操作が進行中・公開する下書きが無いなど）
 * - 422: 管理者が対処できる理由で重要論点を作れなかった（課題が少ない・クラスタリングのサービスに接続できないなど。issue #296）
 */
const HTTP_STATUSES_WITH_ADMIN_REASON: readonly number[] = [409, 422];

/**
 * 作り直し・公開・破棄の失敗を、画面に出す文にする
 *
 * サーバーが管理者向けの理由を添えて断った場合（409・422）は、その理由をそのまま出す。
 * それ以外（通信の失敗・サーバーの不具合）は、内部の情報を出さないよう、操作ごとの決まった文を出す。
 */
const describeActionError = (
  error: { status?: number; message: string },
  fallbackMessage: string
): string =>
  error.status !== undefined &&
  HTTP_STATUSES_WITH_ADMIN_REASON.includes(error.status)
    ? error.message
    : fallbackMessage;

/** 取り下げの理由の上限の文字数。バックエンドの上限（MAX_WITHDRAWAL_REASON_LENGTH）と同じ値にする */
const MAX_WITHDRAWAL_REASON_LENGTH = 500;

/** まとめて取り下げるときに、理由の欄に最初から入れておく文 */
const DEFAULT_WITHDRAWAL_REASON = "論点を作り直したため";

/** 下書きのセットのまとめての操作（issue #293） */
type DraftSetAction = "publish" | "discard";

/** 下書きのセットの操作の確認ダイアログの状態（null は閉じている） */
interface PendingDraftSetAction {
  action: DraftSetAction;
  /** 入力中の取り下げの理由（公開のときだけ使う） */
  reason: string;
  running: boolean;
  error: string | null;
}

/**
 * 取り下げた日時を「2026年12月1日」の形の日本時間の日付にする
 */
const formatWithdrawalDate = (withdrawnAt: string): string =>
  new Date(withdrawnAt).toLocaleDateString("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Tokyo",
  });

const SharpQuestionsPanel: FC<SharpQuestionsPanelProps> = ({
  themeId,
  questionGenerationMethod,
  modelSettingsVersion,
}) => {
  const { settings: modelSettings, hasError: hasModelSettingsError } =
    useThemeModelSettings(themeId, modelSettingsVersion);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(
    null
  );
  const [isLoadingQuestions, setIsLoadingQuestions] = useState(false);
  // 表示中のテーマの論点一覧を読み込めたか。読み込めるまでは生成ボタンを押させない
  // （下書きの数を確かめずに、確認なしで作り直さないため。issue #293）
  const [hasLoadedQuestions, setHasLoadedQuestions] = useState(false);
  // 論点一覧の読み込みが成功した回数。散布図を読み直す合図にする（issue #301）
  const [questionsLoadCount, setQuestionsLoadCount] = useState(0);
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState(false);
  const [isGeneratingReports, setIsGeneratingReports] = useState<
    Record<string, boolean>
  >({});
  const [isGeneratingDebateAnalysis, setIsGeneratingDebateAnalysis] = useState<
    Record<string, boolean>
  >({});
  const [isGeneratingVisualReport, setIsGeneratingVisualReport] = useState<
    Record<string, boolean>
  >({});
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [questionsError, setQuestionsError] = useState<string | null>(null);
  const [pendingDraftSetAction, setPendingDraftSetAction] =
    useState<PendingDraftSetAction | null>(null);
  // 下書きを置き換える作り直しの確認ダイアログを開いているか（issue #293）
  const [isRegenerationDialogOpen, setIsRegenerationDialogOpen] =
    useState(false);
  // 重要論点ごとの「気になる」の数（issue #178）。未取得・取得失敗のときは null
  const [likeCounts, setLikeCounts] = useState<Record<string, number> | null>(
    null
  );
  const [likeCountsError, setLikeCountsError] = useState<string | null>(null);
  // 最新の読み込み（論点一覧と「気になる」の数）の番号。古い読み込みの応答で、新しい結果を上書きしないために使う
  const latestLoadRequestRef = useRef(0);
  // 表示中のテーマ。生成の応答が届いた時点で、別のテーマに切り替わっていないかを確かめるために使う
  const currentThemeIdRef = useRef(themeId);
  // 最新の公開・破棄の操作の番号。テーマを切り替えたら進め、古い操作の応答を画面に反映しないために使う
  const latestActionRequestRef = useRef(0);
  // 選んでいる生成方法（issue #296）。テーマに保存した値から始め、変えたらテーマに保存する
  const [generationMethod, setGenerationMethod] =
    useState<QuestionGenerationMethod>(
      questionGenerationMethod ?? DEFAULT_QUESTION_GENERATION_METHOD
    );
  const [isSavingGenerationMethod, setIsSavingGenerationMethod] =
    useState(false);
  // 最新の生成方法の保存の番号。テーマを切り替えたら進め、古い保存の応答を画面に反映しないために使う
  const latestGenerationMethodRequestRef = useRef(0);

  // テーマを切り替えたら、切り替え後のテーマに保存した生成方法を表示する
  useEffect(() => {
    latestGenerationMethodRequestRef.current += 1;
    setGenerationMethod(
      questionGenerationMethod ?? DEFAULT_QUESTION_GENERATION_METHOD
    );
    setIsSavingGenerationMethod(false);
  }, [themeId, questionGenerationMethod]);

  useEffect(() => {
    currentThemeIdRef.current = themeId;
    // 前のテーマの下書きを、切り替え後のテーマで公開・破棄できる状態を残さない。
    // 前のテーマで始めた操作の応答も、切り替え後（同じテーマに戻った後を含む）には反映しない
    setPendingDraftSetAction(null);
    setIsRegenerationDialogOpen(false);
    // 前のテーマの生成の応答は切り替え後には反映しないため、生成中の表示もここで戻す
    setIsGeneratingQuestions(false);
    latestActionRequestRef.current += 1;
    fetchQuestions(themeId);
  }, [themeId]);

  const fetchQuestions = async (themeId: string) => {
    setIsLoadingQuestions(true);
    setHasLoadedQuestions(false);
    setQuestionsError(null);
    // 論点一覧の読み込みを始めた時点で、それより前の読み込み（論点一覧・「気になる」の数）を無効にする
    const requestId = ++latestLoadRequestRef.current;

    const result = await apiClient.getQuestionsByTheme(themeId);
    if (requestId !== latestLoadRequestRef.current) {
      return;
    }

    if (result.isErr()) {
      console.error("Failed to fetch questions:", result.error);
      setQuestionsError("重要論点の読み込みに失敗しました。");
      setIsLoadingQuestions(false);
      return;
    }

    setQuestions(result.value);
    setHasLoadedQuestions(true);
    setQuestionsLoadCount((count) => count + 1);
    setIsLoadingQuestions(false);
    await fetchLikeCounts(themeId, requestId);
  };

  /**
   * 重要論点ごとの「気になる」の数を読み込む（issue #178）
   *
   * 注意: 失敗したときは数を表示しない（0 と誤解させないため）。論点一覧の表示は妨げない。
   *       テーマの切り替えや生成後の再読み込みで読み込みが重なった場合は、
   *       最新の読み込み（requestId が最新のもの）の応答だけを反映する。
   */
  const fetchLikeCounts = async (themeId: string, requestId: number) => {
    const result = await apiClient.getQuestionLikeCounts(themeId);
    if (requestId !== latestLoadRequestRef.current) {
      return;
    }
    setLikeCountsError(null);
    if (result.isErr()) {
      console.error("Failed to fetch question like counts:", result.error);
      setLikeCounts(null);
      setLikeCountsError("「気になる」の数の読み込みに失敗しました。");
      return;
    }
    setLikeCounts(result.value);
  };

  /** 一覧にある下書きの論点の数（作り直すと、新しい論点に置き換わる） */
  const draftQuestionCount = questions.filter(isDraftQuestion).length;
  /** 公開中の論点の数（下書きのセットを公開すると、まとめて取り下げられる） */
  const activeQuestionCount = questions.filter(isActiveQuestion).length;
  /** 取り下げた論点の数（一覧の見出しで、公開中・下書きと分けて伝える） */
  const withdrawnQuestionCount = questions.filter(isWithdrawnQuestion).length;

  /**
   * 生成ボタンを押したときの処理（issue #293）
   *
   * 下書きがあるときは、置き換わることを確認ダイアログで伝えてから作り直す。
   * 下書きが無いとき（論点が無い・公開中の論点だけ）は、何も消えないため確認せずに生成する。
   */
  const handleGenerateButtonClick = () => {
    if (draftQuestionCount > 0) {
      setIsRegenerationDialogOpen(true);
      return;
    }
    void handleGenerateQuestions();
  };

  /**
   * 生成方法を変えたときの処理（issue #296）
   *
   * 選んだ方式をすぐにテーマに保存する。保存に失敗したら、選択を前の方式に戻す。
   * 注意: 応答を待つ間に別のテーマへ切り替えた場合は、結果を出さない。
   */
  const handleGenerationMethodChange = async (value: string) => {
    const selectedOption = QUESTION_GENERATION_METHOD_OPTIONS.find(
      (option) => option.value === value
    );
    if (!selectedOption) {
      return;
    }
    const previousMethod = generationMethod;
    const requestId = latestGenerationMethodRequestRef.current + 1;
    latestGenerationMethodRequestRef.current = requestId;
    setGenerationMethod(selectedOption.value);
    setIsSavingGenerationMethod(true);
    setQuestionsError(null);
    setSuccessMessage(null);

    const result = await apiClient.updateTheme(themeId, {
      questionGenerationMethod: selectedOption.value,
    });
    // 応答を待つ間に別のテーマへ切り替わった・もう一度選び直した場合は、古い応答を反映しない
    if (latestGenerationMethodRequestRef.current !== requestId) {
      return;
    }
    setIsSavingGenerationMethod(false);

    if (result.isErr()) {
      console.error("Failed to save question generation method:", result.error);
      setGenerationMethod(previousMethod);
      setQuestionsError("生成方法の保存に失敗しました。");
      return;
    }
    setSuccessMessage("生成方法を保存しました。");
  };

  /** 選んでいる生成方法の説明 */
  const selectedGenerationMethodDescription =
    QUESTION_GENERATION_METHOD_OPTIONS.find(
      (option) => option.value === generationMethod
    )?.description;

  /**
   * 重要論点を作り直し（論点が無ければ生成し）、一覧を読み直す（issue #293）
   *
   * 注意: API は生成が終わってから応答する。応答を待つ間に別のテーマへ切り替えた場合は、
   *       結果を出さず、前のテーマも読み直さない。
   */
  const handleGenerateQuestions = async () => {
    setIsRegenerationDialogOpen(false);
    setIsGeneratingQuestions(true);
    setQuestionsError(null);
    setSuccessMessage(null);

    const result = await apiClient.generateQuestions(themeId);
    // 応答を待つ間に別のテーマへ切り替わった場合は、切り替え後の画面に結果を出さない
    if (currentThemeIdRef.current !== themeId) {
      return;
    }
    setIsGeneratingQuestions(false);

    if (result.isErr()) {
      console.error("Failed to generate questions:", result.error);
      setQuestionsError(
        describeActionError(result.error, "重要論点の生成に失敗しました。")
      );
      return;
    }

    setSuccessMessage(
      `重要論点を生成しました（新しい論点 ${result.value.savedCount} 件、置き換えた下書き ${result.value.replacedDraftCount} 件）。公開するまで参加者には表示されません。`
    );
    await fetchQuestions(themeId);
  };

  /**
   * 指定した論点のイラストまとめ（ビジュアルレポート）の生成を始める
   *
   * 注意: 論点の ID は引数で受け取る。選択中の行（selectedQuestionId）から読むと、
   *       同じクリックで選択を書き換えても古い値を読んでしまうため（issue #227）
   */
  const handleGenerateVisualReport = async (questionId: string) => {
    setIsGeneratingVisualReport((prev) => ({ ...prev, [questionId]: true }));
    setQuestionsError(null);
    setSuccessMessage(null);

    const result = await apiClient.generateVisualReport(themeId, questionId);

    if (result.isErr()) {
      console.error("Failed to generate visual report:", result.error);
      setQuestionsError("ビジュアルレポートの生成に失敗しました。");
      setIsGeneratingVisualReport((prev) => ({ ...prev, [questionId]: false }));
      return;
    }

    setSuccessMessage(
      "ビジュアルレポートの生成を開始しました。しばらくすると重要論点の詳細画面で確認できます。"
    );

    setIsGeneratingVisualReport((prev) => ({ ...prev, [questionId]: false }));
  };

  const handleGenerateReport = async (
    questionId: string,
    e?: React.MouseEvent
  ) => {
    if (e) {
      e.stopPropagation();
    }

    setIsGeneratingReports((prev) => ({ ...prev, [questionId]: true }));
    setQuestionsError(null);
    setSuccessMessage(null);

    const result = await apiClient.generateReportExample(themeId, questionId);

    if (result.isErr()) {
      console.error("Failed to generate report:", result.error);
      setQuestionsError("市民意見レポート例の生成に失敗しました。");
      setIsGeneratingReports((prev) => ({ ...prev, [questionId]: false }));
      return;
    }

    setSuccessMessage(
      "市民意見レポート例の生成を開始しました。生成には数分かかる場合があります。"
    );
    setIsGeneratingReports((prev) => ({ ...prev, [questionId]: false }));
  };

  const handleGenerateDebateAnalysis = async (
    questionId: string,
    e?: React.MouseEvent
  ) => {
    if (e) {
      e.stopPropagation();
    }

    setIsGeneratingDebateAnalysis((prev) => ({ ...prev, [questionId]: true }));
    setQuestionsError(null);
    setSuccessMessage(null);

    const result = await apiClient.generateDebateAnalysis(themeId, questionId);

    if (result.isErr()) {
      console.error("Failed to generate debate analysis:", result.error);
      setQuestionsError("議論分析の生成に失敗しました。");
      setIsGeneratingDebateAnalysis((prev) => ({
        ...prev,
        [questionId]: false,
      }));
      return;
    }

    setSuccessMessage(
      "議論分析の生成を開始しました。生成には数分かかる場合があります。"
    );
    setIsGeneratingDebateAnalysis((prev) => ({
      ...prev,
      [questionId]: false,
    }));
  };

  /**
   * 下書きのセットの操作の確認ダイアログを開く（issue #293）
   *
   * 注意: 公開のときは、取り下げの理由の欄に既定の文を入れておく。
   */
  const openDraftSetDialog = (action: DraftSetAction) => {
    setPendingDraftSetAction({
      action,
      reason: DEFAULT_WITHDRAWAL_REASON,
      running: false,
      error: null,
    });
  };

  /**
   * 確認ダイアログで確認した、下書きのセットのまとめての公開または破棄を行い、一覧を読み直す（issue #293）
   *
   * 注意: 公開中の論点があるときは、書いた理由でまとめて取り下げる（無いときは理由を送らない）。
   *       失敗したときはダイアログを開いたままエラーを表示し、再実行できるようにする。
   *       テーマを切り替えるとダイアログは閉じ、切り替える前に始めた操作の応答は、
   *       同じテーマに戻った後に届いても無視する。
   */
  const handleConfirmDraftSetAction = async () => {
    if (pendingDraftSetAction === null) return;
    const { action } = pendingDraftSetAction;
    const reason = pendingDraftSetAction.reason.trim();
    if (action === "publish" && activeQuestionCount > 0 && reason.length === 0)
      return;
    const requestId = ++latestActionRequestRef.current;
    setPendingDraftSetAction({
      ...pendingDraftSetAction,
      running: true,
      error: null,
    });

    // どちらの操作も、画面に出す完了の文にそろえる
    const result =
      action === "discard"
        ? (await apiClient.discardDraftQuestions(themeId)).map(
            (response) => `下書き ${response.discardedCount} 件を破棄しました。`
          )
        : (
            await (activeQuestionCount > 0
              ? apiClient.publishDraftQuestions(themeId, reason)
              : apiClient.publishDraftQuestions(themeId))
          ).map(
            (response) =>
              `重要論点 ${response.publishedCount} 件を公開し、前の論点 ${response.withdrawnCount} 件を取り下げました。`
          );
    // 応答を待つ間にテーマを切り替えた場合は、切り替え後の画面に結果を出さず、前のテーマも読み直さない
    if (requestId !== latestActionRequestRef.current) {
      return;
    }
    if (result.isErr()) {
      console.error("Failed to %s draft questions:", action, result.error);
      setPendingDraftSetAction({
        ...pendingDraftSetAction,
        running: false,
        error: describeActionError(
          result.error,
          action === "publish"
            ? "重要論点の公開に失敗しました。"
            : "下書きの破棄に失敗しました。"
        ),
      });
      return;
    }

    setPendingDraftSetAction(null);
    setSelectedQuestionId(null);
    await fetchQuestions(themeId);
    if (requestId === latestActionRequestRef.current) {
      setSuccessMessage(result.value);
    }
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleString("ja-JP", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  return (
    <div>
      <h2 className="text-xl font-bold mb-4">重要論点</h2>

      {questionsError && (
        <div className="mb-4 p-4 bg-destructive/20 border border-destructive/30 rounded-lg text-destructive-foreground text-sm">
          <p className="flex items-center">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="h-5 w-5 mr-2"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-label="エラーアイコン"
              role="img"
            >
              <title>エラーアイコン</title>
              <path
                fillRule="evenodd"
                d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                clipRule="evenodd"
              />
            </svg>
            {questionsError}
          </p>
        </div>
      )}

      {successMessage && (
        <div className="mb-4 p-4 bg-success/80 border border-success/90 rounded-lg text-success-foreground text-sm">
          <p className="flex items-center">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="h-5 w-5 mr-2"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-label="成功アイコン"
              role="img"
            >
              <title>成功アイコン</title>
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                clipRule="evenodd"
              />
            </svg>
            {successMessage}
          </p>
        </div>
      )}

      {/* Generation Button */}
      <div className="mb-6 p-4 bg-background rounded-lg border border-border shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold text-primary-dark mb-1">
              重要論点生成
            </h3>
            <p className="text-sm text-muted-foreground">
              課題データから新しい重要論点を生成します
            </p>
            <p className="text-sm text-muted-foreground">
              生成した論点は下書きになり、公開するまで参加者には表示されません
            </p>
            <p className="text-sm text-muted-foreground">
              作り直すと、前の下書きは新しい論点に置き換わります。公開中の論点は、下書きをまとめて公開するときに、まとめて取り下げられます
            </p>
            <div className="mt-3">
              <label
                htmlFor="questionGenerationMethod"
                className="block text-sm font-medium text-foreground mb-1"
              >
                生成方法
              </label>
              <select
                id="questionGenerationMethod"
                value={generationMethod}
                onChange={(e) =>
                  void handleGenerationMethodChange(e.target.value)
                }
                disabled={isSavingGenerationMethod || isGeneratingQuestions}
                aria-describedby="questionGenerationMethodDescription"
                className="px-3 py-2 border border-input rounded text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
              >
                {QUESTION_GENERATION_METHOD_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p
                id="questionGenerationMethodDescription"
                className="mt-1 text-sm text-muted-foreground"
              >
                {selectedGenerationMethodDescription}
              </p>
              {modelSettings && (
                <div className="mt-2 text-sm text-muted-foreground">
                  <p id="questionGenerationModels">
                    この生成方法で使われるモデル
                  </p>
                  <ul
                    aria-labelledby="questionGenerationModels"
                    className="list-disc pl-5"
                  >
                    {generationMethod === "clustering" && (
                      <li>
                        <ResolvedModelText
                          label="埋め込み（意見をまとまりに分ける）"
                          resolved={modelSettings.embedding}
                          systemConfigField="埋め込みのモデル"
                        />
                      </li>
                    )}
                    {STAGES_BY_GENERATION_METHOD[generationMethod].map(
                      ({ id, label }) => {
                        const stage = modelSettings.stages.find(
                          (s) => s.id === id
                        );
                        return (
                          stage && (
                            <li key={id}>
                              <ResolvedModelText
                                label={label}
                                resolved={stage}
                                systemConfigField="用途ごとのモデル"
                              />
                            </li>
                          )
                        );
                      }
                    )}
                  </ul>
                  {generationMethod === "clustering" && (
                    <p className="mt-1">
                      埋め込みは、論点を生成するたびに作ります。埋め込みのモデルを変えた後も、「埋め込み生成」の画面での作り直しは要りません。
                    </p>
                  )}
                </div>
              )}
              {hasModelSettingsError && (
                <p className="mt-2 text-sm text-destructive">
                  {RESOLVED_MODEL_LOAD_ERROR}
                </p>
              )}
            </div>
          </div>
          <button
            onClick={handleGenerateButtonClick}
            disabled={
              isGeneratingQuestions ||
              isLoadingQuestions ||
              !hasLoadedQuestions ||
              isSavingGenerationMethod
            }
            className="btn bg-primary text-primary-foreground px-4 py-2 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 text-sm whitespace-nowrap hover:bg-primary/90"
            type="button"
          >
            {isGeneratingQuestions ? (
              <span className="flex items-center">
                <svg
                  className="animate-spin -ml-1 mr-2 h-4 w-4 text-white"
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  aria-label="読み込み中"
                  role="img"
                >
                  <title>読み込み中</title>
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  />
                </svg>
                生成中...
              </span>
            ) : questions.length === 0 ? (
              "生成する"
            ) : (
              "作り直す"
            )}
          </button>
        </div>
      </div>

      {/* 下書きのセットのまとめての公開・破棄（issue #293） */}
      {draftQuestionCount > 0 && (
        <section
          className="mb-6 p-4 bg-background rounded-lg border border-border shadow-sm"
          aria-labelledby="draft-review-heading"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3
                id="draft-review-heading"
                className="text-lg font-semibold text-primary-dark mb-1"
              >
                下書きの確認
              </h3>
              <p className="text-sm text-muted-foreground">
                下書き {draftQuestionCount}{" "}
                件があります。内容を確かめて、まとめて公開するか破棄してください
              </p>
              {activeQuestionCount > 0 && (
                <p className="text-sm text-muted-foreground">
                  公開すると、いま公開中の論点 {activeQuestionCount}{" "}
                  件はまとめて取り下げられます
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => openDraftSetDialog("discard")}
                disabled={isGeneratingQuestions}
              >
                下書きを破棄
              </Button>
              <Button
                type="button"
                onClick={() => openDraftSetDialog("publish")}
                disabled={isGeneratingQuestions}
              >
                下書きをまとめて公開
              </Button>
            </div>
          </div>
          {/* 公開するかを判断する材料として、下書きのまとまりを散布図で確かめられるようにする（issue #277） */}
          {questionsLoadCount > 0 && (
            <QuestionClusterMapSection
              themeId={themeId}
              reloadKey={questionsLoadCount}
              placement="draftReview"
            />
          )}
        </section>
      )}

      {/* Questions List */}
      <div className="bg-background p-4 rounded-lg border border-border shadow-sm">
        <h3 className="text-lg font-semibold mb-4 text-primary-dark">
          重要論点一覧
          {/* 取り下げた論点も一覧に残るため、合計ではなく状態ごとの数を出す */}
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            公開中 {activeQuestionCount} 件・下書き {draftQuestionCount}{" "}
            件・取り下げ済み {withdrawnQuestionCount} 件
          </span>
        </h3>
        {likeCountsError && (
          <p className="mb-4 text-sm text-destructive" role="alert">
            {likeCountsError}
          </p>
        )}
        {isLoadingQuestions ? (
          <div className="flex items-center justify-center p-8">
            <div className="animate-pulse-slow flex space-x-2">
              <div className="w-2 h-2 bg-primary rounded-full" />
              <div className="w-2 h-2 bg-primary rounded-full" />
              <div className="w-2 h-2 bg-primary rounded-full" />
            </div>
          </div>
        ) : questions.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-border">
              <thead className="bg-muted">
                <tr>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap"
                  >
                    重要論点
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap"
                  >
                    気になる
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap"
                  >
                    関連するproblem
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap"
                  >
                    作成日時
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap"
                  >
                    状態
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap"
                  >
                    イラストまとめ
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap"
                  >
                    論点まとめ
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap"
                  >
                    市民意見レポート
                  </th>
                </tr>
              </thead>
              <tbody className="bg-background divide-y divide-border">
                {questions.map((question) => (
                  <tr
                    key={question._id}
                    className={`hover:bg-muted/50 cursor-pointer ${selectedQuestionId === question._id ? "bg-muted/30" : ""}`}
                    onClick={() => setSelectedQuestionId(question._id)}
                    onKeyDown={(e) => {
                      // 行の中のボタンで押したキーは、ボタンの操作として通す（ここで止めない）
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedQuestionId(question._id);
                      }
                    }}
                    tabIndex={0}
                    aria-selected={selectedQuestionId === question._id}
                  >
                    {/* 見出しと論点の文を1つの列にまとめ、幅を確保する。長い文は選んだ行だけ全文を出す */}
                    <td className="px-6 py-4 whitespace-normal text-sm text-foreground min-w-[20rem] max-w-xl">
                      <p className="font-medium">{question.tagLine}</p>
                      <p
                        className={`mt-1 text-muted-foreground ${selectedQuestionId === question._id ? "" : "line-clamp-2"}`}
                      >
                        {question.questionText}
                      </p>
                      {question.tags && question.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {question.tags.map((tag) => (
                            <span
                              key={tag}
                              className="border bg-primary-100 text-primary-800 rounded-full px-2 py-0.5 text-sm"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground">
                      {likeCounts?.[question._id]}
                    </td>
                    <td className="px-6 py-4 whitespace-normal text-sm text-muted-foreground">
                      {/* We would fetch related problems here in a real implementation */}
                      <span className="text-muted-foreground italic">
                        関連データは取得中...
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-muted-foreground">
                      {formatDate(question.createdAt)}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      {isDraftQuestion(question) ? (
                        <span className="px-3 py-1 bg-muted text-muted-foreground rounded-full text-sm font-medium whitespace-nowrap">
                          下書き
                        </span>
                      ) : isWithdrawnQuestion(question) ? (
                        <div className="flex flex-col items-start gap-1 whitespace-normal">
                          <span className="px-3 py-1 bg-muted text-muted-foreground rounded-full text-sm font-medium whitespace-nowrap">
                            取り下げ済み
                          </span>
                          {question.withdrawal && (
                            <p className="text-xs text-muted-foreground min-w-[12rem] max-w-xs">
                              {formatWithdrawalDate(
                                question.withdrawal.withdrawnAt
                              )}
                              ・理由: {question.withdrawal.reason}
                            </p>
                          )}
                        </div>
                      ) : (
                        // 白に近い success-foreground では薄い緑の背景の上で読めないため、濃い緑の文字にする
                        <span className="px-3 py-1 bg-green-100 text-green-700 rounded-full text-sm font-medium whitespace-nowrap">
                          公開中
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedQuestionId(question._id);
                          handleGenerateVisualReport(question._id);
                        }}
                        disabled={
                          isGenerationBlocked(question) ||
                          isGeneratingVisualReport[question._id]
                        }
                        aria-label={`「${question.tagLine}」のイラストまとめを更新する`}
                        className="px-3 py-1 bg-primary text-primary-foreground rounded-full text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary/90"
                        type="button"
                      >
                        {isGeneratingVisualReport[question._id] ? (
                          <span className="flex items-center">
                            <svg
                              className="animate-spin -ml-1 mr-1 h-3 w-3"
                              xmlns="http://www.w3.org/2000/svg"
                              fill="none"
                              viewBox="0 0 24 24"
                              aria-label="読み込み中"
                              role="img"
                            >
                              <title>読み込み中</title>
                              <circle
                                className="opacity-25"
                                cx="12"
                                cy="12"
                                r="10"
                                stroke="currentColor"
                                strokeWidth="4"
                              />
                              <path
                                className="opacity-75"
                                fill="currentColor"
                                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                              />
                            </svg>
                            生成中
                          </span>
                        ) : (
                          "更新する"
                        )}
                      </button>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleGenerateDebateAnalysis(question._id, e);
                        }}
                        disabled={
                          isGenerationBlocked(question) ||
                          isGeneratingDebateAnalysis[question._id]
                        }
                        aria-label={`「${question.tagLine}」の論点まとめを更新する`}
                        className="px-3 py-1 bg-primary text-primary-foreground rounded-full text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary/90"
                        type="button"
                      >
                        {isGeneratingDebateAnalysis[question._id] ? (
                          <span className="flex items-center">
                            <svg
                              className="animate-spin -ml-1 mr-1 h-3 w-3"
                              xmlns="http://www.w3.org/2000/svg"
                              fill="none"
                              viewBox="0 0 24 24"
                              aria-label="読み込み中"
                              role="img"
                            >
                              <title>読み込み中</title>
                              <circle
                                className="opacity-25"
                                cx="12"
                                cy="12"
                                r="10"
                                stroke="currentColor"
                                strokeWidth="4"
                              />
                              <path
                                className="opacity-75"
                                fill="currentColor"
                                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                              />
                            </svg>
                            生成中
                          </span>
                        ) : (
                          "更新する"
                        )}
                      </button>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleGenerateReport(question._id, e);
                        }}
                        disabled={
                          isGenerationBlocked(question) ||
                          isGeneratingReports[question._id]
                        }
                        aria-label={`「${question.tagLine}」の市民意見レポートを更新する`}
                        className="px-3 py-1 bg-primary text-primary-foreground rounded-full text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary/90"
                        type="button"
                      >
                        {isGeneratingReports[question._id] ? (
                          <span className="flex items-center">
                            <svg
                              className="animate-spin -ml-1 mr-1 h-3 w-3"
                              xmlns="http://www.w3.org/2000/svg"
                              fill="none"
                              viewBox="0 0 24 24"
                              aria-label="読み込み中"
                              role="img"
                            >
                              <title>読み込み中</title>
                              <circle
                                className="opacity-25"
                                cx="12"
                                cy="12"
                                r="10"
                                stroke="currentColor"
                                strokeWidth="4"
                              />
                              <path
                                className="opacity-75"
                                fill="currentColor"
                                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                              />
                            </svg>
                            生成中
                          </span>
                        ) : (
                          "更新する"
                        )}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-6 text-center text-muted-foreground text-sm border border-dashed border-border rounded-lg">
            <p>まだ重要論点が生成されていません</p>
            <p className="mt-2 text-sm">
              上部の「生成する」ボタンから生成できます
            </p>
          </div>
        )}
      </div>

      {/* 論点一覧を読み込めてから表示し、一覧を読み直すたびに散布図も読み直す。下書きがあるときは「下書きの確認」の中に置く */}
      {questionsLoadCount > 0 && draftQuestionCount === 0 && (
        <QuestionClusterMapSection
          themeId={themeId}
          reloadKey={questionsLoadCount}
          placement="reference"
        />
      )}

      {/* 下書きのセットのまとめての公開・破棄の確認ダイアログ（issue #293） */}
      <Dialog
        open={pendingDraftSetAction !== null}
        onOpenChange={(open) => {
          // 処理中は閉じない（完了時に、閉じた後の別の確認を上書きしないため）
          if (!open && !pendingDraftSetAction?.running)
            setPendingDraftSetAction(null);
        }}
      >
        {pendingDraftSetAction && (
          <DialogContent>
            {pendingDraftSetAction.action === "publish" ? (
              <DialogHeader>
                <DialogTitle>下書きをまとめて公開</DialogTitle>
                <DialogDescription>
                  下書き {draftQuestionCount}{" "}
                  件をまとめて公開します。公開すると参加者に表示され、削除できなくなります。
                  {activeQuestionCount > 0 &&
                    ` いま公開中の論点 ${activeQuestionCount} 件は、まとめて取り下げられます（論点とこれまでの意見は残ります）。`}
                  「その他の意見」を生成済みの場合は、公開した後に作り直すと新しい論点に合わせて反映されます。元に戻せません。
                </DialogDescription>
              </DialogHeader>
            ) : (
              <DialogHeader>
                <DialogTitle>下書きを破棄</DialogTitle>
                <DialogDescription>
                  下書き {draftQuestionCount}{" "}
                  件を破棄します。下書きの論点まとめ・イラストまとめなども削除され、元に戻せません。公開中の論点はそのまま残ります。
                </DialogDescription>
              </DialogHeader>
            )}
            {pendingDraftSetAction.action === "publish" &&
              activeQuestionCount > 0 && (
                <div>
                  <label
                    htmlFor="draftSetWithdrawalReason"
                    className="block text-sm font-medium mb-1"
                  >
                    取り下げの理由
                  </label>
                  <textarea
                    id="draftSetWithdrawalReason"
                    value={pendingDraftSetAction.reason}
                    onChange={(e) =>
                      setPendingDraftSetAction({
                        ...pendingDraftSetAction,
                        reason: e.target.value,
                      })
                    }
                    readOnly={pendingDraftSetAction.running}
                    maxLength={MAX_WITHDRAWAL_REASON_LENGTH}
                    rows={3}
                    className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    取り下げるすべての論点に記録し、テーマの設定に従って参加者にも表示します。
                    {pendingDraftSetAction.reason.length}/
                    {MAX_WITHDRAWAL_REASON_LENGTH}字
                  </p>
                </div>
              )}
            {pendingDraftSetAction.error && (
              <p className="text-destructive text-sm" role="alert">
                {pendingDraftSetAction.error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPendingDraftSetAction(null)}
                disabled={pendingDraftSetAction.running}
              >
                キャンセル
              </Button>
              <Button
                type="button"
                variant={
                  pendingDraftSetAction.action === "publish"
                    ? "default"
                    : "destructive"
                }
                onClick={handleConfirmDraftSetAction}
                disabled={
                  pendingDraftSetAction.running ||
                  // 公開中の論点を取り下げるときは、理由が必須
                  (pendingDraftSetAction.action === "publish" &&
                    activeQuestionCount > 0 &&
                    pendingDraftSetAction.reason.trim().length === 0)
                }
              >
                {pendingDraftSetAction.running
                  ? pendingDraftSetAction.action === "publish"
                    ? "公開しています..."
                    : "破棄しています..."
                  : pendingDraftSetAction.action === "publish"
                    ? "公開する"
                    : "破棄する"}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      {/* 下書きを置き換える作り直しの確認ダイアログ（issue #293） */}
      <Dialog
        open={isRegenerationDialogOpen}
        onOpenChange={(open) => {
          if (!open) setIsRegenerationDialogOpen(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重要論点を作り直す</DialogTitle>
            <DialogDescription>
              重要論点を生成し直します。いまの下書き {draftQuestionCount}{" "}
              件は削除され、新しい論点に置き換わります。公開中の論点はそのまま残ります。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsRegenerationDialogOpen(false)}
            >
              キャンセル
            </Button>
            <Button type="button" onClick={handleGenerateQuestions}>
              作り直す
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SharpQuestionsPanel;
