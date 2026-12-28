/**
 * テーマの重要論点パネル
 *
 * テーマ編集ページの「重要論点」タブに表示する。重要論点の生成と一覧表示、
 * 論点ごとのイラストまとめ・論点まとめ・市民意見レポートの生成を行う。
 * 一覧には論点ごとの「気になる」の数（issue #178）も表示し、多い順に並べ替えられる（Issue #275）。
 * 会を開く人が、生成した論点を確かめ、選んで公開・追加・取り下げできる（Issue #593）。恣意的に選ばれる心配には、
 * 選べなくするのではなく、取り下げた論点を理由とともに参加者に見せることで応える。
 * - 生成した論点は下書きになり、参加者には表示されない（issue #272）。下書きがある状態で生成すると
 *   「作り直し」になり、前の下書きは新しい論点に置き換わる。公開中の論点は残る
 * - 下書きは、1件ずつ、またはまとめて、公開・破棄する。まとめて公開するときは、公開中の論点を残して追加するか、
 *   取り下げて入れ替えるかを選ぶ
 * - 公開中の論点は、理由を書いて1件ずつ取り下げられる
 * - 取り下げた論点は、理由を書いて文だけを伏せられ、元に戻せる（Issue #596）。この一覧には、伏せた文も出す
 * - 下書き・取り下げた論点では、イラストまとめ・論点まとめ・市民意見レポートを生成できない
 * - 論点まとめは、最新の結果が空か・材料にした意見の数・作った日時を一覧に出す。意見が少ないと空になりやすく、
 *   参加者の画面を開くまで気づけないため。生成は裏で進むので、「論点まとめの結果を再読み込み」で取り直す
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
  DebateAnalysisSummary,
  DraftPublicationMode,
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
  /** 変えると、意見の散布図を読み直す（意見を非公開にした・元に戻したとき。Issue #512） */
  opinionsVersion?: number;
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
 * 文を参加者に伏せている論点かを判定する（Issue #596）。元に戻した論点は含まない
 */
const isRedactedQuestion = (question: Question): boolean =>
  question.redaction !== undefined && !question.redaction.restoredAt;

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

/** 論点の状態ごとの、1件ずつできる操作 */
const availableActions = (question: Question): readonly QuestionAction[] => {
  if (isDraftQuestion(question)) return ["publish", "discard"];
  if (isActiveQuestion(question)) return ["withdraw"];
  return isRedactedQuestion(question) ? ["restore"] : ["redact"];
};

/**
 * サーバーが管理者向けの理由を添えて操作を断ったときの HTTP ステータス
 *
 * - 409: 業務上の決まりで断った（別の操作が進行中・公開する下書きが無いなど）
 * - 422: 管理者が対処できる理由で重要論点を作れなかった（課題が少ない・クラスタリングのサービスに接続できないなど。issue #296）
 */
const HTTP_STATUSES_WITH_ADMIN_REASON: readonly number[] = [409, 422];

/**
 * 生成と論点の操作の失敗を、画面に出す文にする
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

/** 取り下げの理由・文を伏せる理由の上限の文字数。バックエンドの上限（MAX_WITHDRAWAL_REASON_LENGTH）と同じ値にする */
const MAX_WITHDRAWAL_REASON_LENGTH = 500;

/** 論点を入れ替えるときに、理由の欄に最初から入れておく文 */
const DEFAULT_WITHDRAWAL_REASON = "論点を作り直したため";

/**
 * 論点の状態を変える操作
 * （publish: 公開 / discard: 下書きの破棄 / withdraw: 取り下げ / redact: 文を伏せる / restore: 伏せた文を元に戻す）
 */
type QuestionAction = "publish" | "discard" | "withdraw" | "redact" | "restore";

/** 論点の操作の対象。1件の論点か、下書きのすべて（まとめてできるのは公開と破棄だけ） */
type QuestionActionTarget =
  | { action: QuestionAction; question: Question }
  | { action: "publish" | "discard"; question: null };

/** 論点の操作の確認ダイアログの状態（null は閉じている） */
type PendingQuestionAction = QuestionActionTarget & {
  /** 下書きをまとめて公開するときの、公開中の論点の扱い */
  mode: DraftPublicationMode;
  /** 入力中の理由（取り下げ・入れ替え・文を伏せるときだけ使う） */
  reason: string;
  running: boolean;
  error: string | null;
};

/** 操作ごとの、確認ダイアログのボタンと失敗のときの文 */
const QUESTION_ACTION_TEXTS: Record<
  QuestionAction,
  { confirm: string; running: string; failed: string }
> = {
  publish: {
    confirm: "公開する",
    running: "公開しています...",
    failed: "重要論点の公開に失敗しました。",
  },
  discard: {
    confirm: "破棄する",
    running: "破棄しています...",
    failed: "下書きの破棄に失敗しました。",
  },
  withdraw: {
    confirm: "取り下げる",
    running: "取り下げています...",
    failed: "重要論点の取り下げに失敗しました。",
  },
  redact: {
    confirm: "文を伏せる",
    running: "伏せています...",
    failed: "論点の文を伏せられませんでした。",
  },
  restore: {
    confirm: "元に戻す",
    running: "元に戻しています...",
    failed: "論点の文を元に戻せませんでした。",
  },
};

/** 1件の論点の操作を「「評価への納得感」を取り下げる」のような文にする（ボタンの読み上げと、ダイアログの見出しに使う） */
const describeQuestionAction = (
  action: QuestionAction,
  question: Question
): string => {
  const name = `「${question.tagLine || question.questionText}」`;
  if (action === "redact") return `${name}の文を伏せる`;
  if (action === "restore") return `${name}の文を元に戻す`;
  return `${name}を${QUESTION_ACTION_TEXTS[action].confirm}`;
};

/**
 * 取り下げた・伏せた日時を「2026年12月1日」の形の日本時間の日付にする
 */
const formatRecordDate = (recordedAt: string): string =>
  new Date(recordedAt).toLocaleDateString("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Tokyo",
  });

/** 論点まとめの最新の結果（まだ無い・空・作成済み）と、材料にした意見の数・作った日時 */
const DebateSummaryText: FC<{ summary?: DebateAnalysisSummary }> = ({
  summary,
}) => {
  if (!summary) {
    return <p className="mt-2 text-xs text-muted-foreground">まだありません</p>;
  }
  const createdAt = new Date(summary.createdAt).toLocaleString("ja-JP", {
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Tokyo",
  });
  return (
    <div className="mt-2 text-xs text-muted-foreground">
      <p className={summary.isEmpty ? "font-bold text-foreground" : undefined}>
        {summary.isEmpty ? "空（合意点・対立点なし）" : "作成済み"}
      </p>
      <p>
        意見 {summary.opinionCount} 件・{createdAt}
      </p>
    </div>
  );
};

const SharpQuestionsPanel: FC<SharpQuestionsPanelProps> = ({
  themeId,
  questionGenerationMethod,
  modelSettingsVersion,
  opinionsVersion = 0,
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
  const [pendingQuestionAction, setPendingQuestionAction] =
    useState<PendingQuestionAction | null>(null);
  // 下書きを置き換える作り直しの確認ダイアログを開いているか（issue #293）
  const [isRegenerationDialogOpen, setIsRegenerationDialogOpen] =
    useState(false);
  // 重要論点ごとの「気になる」の数（issue #178）。未取得・取得失敗のときは null
  const [likeCounts, setLikeCounts] = useState<Record<string, number> | null>(
    null
  );
  const [likeCountsError, setLikeCountsError] = useState<string | null>(null);
  // 重要論点ごとの、最新の論点まとめの要約。未取得・取得失敗のときは null
  const [debateSummaries, setDebateSummaries] = useState<Record<
    string,
    DebateAnalysisSummary
  > | null>(null);
  const [debateSummariesError, setDebateSummariesError] = useState<
    string | null
  >(null);
  const [isLoadingDebateSummaries, setIsLoadingDebateSummaries] =
    useState(false);
  // 最新の論点まとめの要約の読み込みの番号。古い読み込みの応答で、新しい結果を上書きしないために使う
  const latestDebateSummariesRequestRef = useRef(0);
  // 一覧を「気になる」の多い順に並べるか（Issue #275）。既定は API が返す順
  const [isSortedByLikes, setIsSortedByLikes] = useState(false);
  // 最新の読み込み（論点一覧と「気になる」の数）の番号。古い読み込みの応答で、新しい結果を上書きしないために使う
  const latestLoadRequestRef = useRef(0);
  // 表示中のテーマ。生成の応答が届いた時点で、別のテーマに切り替わっていないかを確かめるために使う
  const currentThemeIdRef = useRef(themeId);
  // 最新の公開・破棄・取り下げの操作の番号。テーマを切り替えたら進め、古い操作の応答を画面に反映しないために使う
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
    setPendingQuestionAction(null);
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
    void fetchDebateSummaries(themeId);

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

  /**
   * 重要論点ごとの、最新の論点まとめの要約を読み込む
   *
   * 注意: 失敗したときは要約を表示しない（作っていないと誤解させないため）。論点一覧の表示は妨げない。
   */
  const fetchDebateSummaries = async (themeId: string) => {
    const requestId = ++latestDebateSummariesRequestRef.current;
    setIsLoadingDebateSummaries(true);
    const result = await apiClient.getDebateAnalysisSummaries(themeId);
    if (requestId !== latestDebateSummariesRequestRef.current) {
      return;
    }
    setIsLoadingDebateSummaries(false);
    setDebateSummariesError(null);
    if (result.isErr()) {
      console.error("Failed to fetch debate analysis summaries:", result.error);
      setDebateSummaries(null);
      setDebateSummariesError("論点まとめの結果の読み込みに失敗しました。");
      return;
    }
    setDebateSummaries(result.value);
  };

  /** 一覧の論点に、空の論点まとめがあるか */
  const hasEmptyDebateSummary = questions.some(
    (question) => debateSummaries?.[question._id]?.isEmpty
  );

  /** 実際に「気になる」の多い順で並べているか。数が無いときは、選んでいても既定の順にする */
  const isLikesOrderApplied = isSortedByLikes && likeCounts !== null;
  /** 一覧に出す順の論点。「気になる」の数が同じ論点は、既定の順のまま並べる */
  const sortedQuestions = isLikesOrderApplied
    ? [...questions].sort(
        (a, b) => (likeCounts[b._id] ?? 0) - (likeCounts[a._id] ?? 0)
      )
    : questions;

  /** 一覧にある下書きの論点の数（作り直すと、新しい論点に置き換わる） */
  const draftQuestionCount = questions.filter(isDraftQuestion).length;
  /** 公開中の論点の数 */
  const activeQuestionCount = questions.filter(isActiveQuestion).length;
  /** 取り下げた論点の数（一覧の見出しで、公開中・下書きと分けて伝える） */
  const withdrawnQuestionCount = questions.filter(isWithdrawnQuestion).length;

  /** 下書きをまとめて公開し、公開中の論点を取り下げて入れ替える操作か */
  const isReplacing = (pending: PendingQuestionAction): boolean =>
    pending.action === "publish" &&
    pending.question === null &&
    pending.mode === "replace" &&
    activeQuestionCount > 0;

  /** 理由が要る操作か（1件の取り下げ・文を伏せる・入れ替え） */
  const needsReason = (pending: PendingQuestionAction): boolean =>
    pending.action === "withdraw" ||
    pending.action === "redact" ||
    isReplacing(pending);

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
      setQuestionsError("論点まとめの生成に失敗しました。");
      setIsGeneratingDebateAnalysis((prev) => ({
        ...prev,
        [questionId]: false,
      }));
      return;
    }

    setSuccessMessage(
      "論点まとめの生成を開始しました。数分かかる場合があります。しばらくしてから「論点まとめの結果を再読み込み」で確かめてください。論点に結び付いた意見が無いときは作られません。"
    );
    setIsGeneratingDebateAnalysis((prev) => ({
      ...prev,
      [questionId]: false,
    }));
  };

  /**
   * 論点の操作の確認ダイアログを開く
   *
   * 注意: まとめての公開は、元に戻せない取り下げが意図せず起きないよう、公開中の論点を残す方を選んでおく。
   *       1件の取り下げと、文を伏せるときは、参加者に見せる理由を必ず書いてもらうため、理由の欄は空にしておく。
   */
  const openQuestionActionDialog = (target: QuestionActionTarget) => {
    setPendingQuestionAction({
      ...target,
      mode: "add",
      reason: target.question === null ? DEFAULT_WITHDRAWAL_REASON : "",
      running: false,
      error: null,
    });
  };

  /**
   * 確認した操作の API を呼び、画面に出す完了の文にそろえる
   */
  const runQuestionAction = async (
    pending: PendingQuestionAction,
    reason: string
  ) => {
    const { action, question } = pending;
    if (question !== null) {
      const name = question.tagLine || question.questionText;
      switch (action) {
        case "publish":
          return (await apiClient.publishQuestion(themeId, question._id)).map(
            () => `「${name}」を公開しました。`
          );
        case "discard":
          return (await apiClient.discardQuestion(themeId, question._id)).map(
            () => `「${name}」の下書きを破棄しました。`
          );
        case "withdraw":
          return (
            await apiClient.withdrawQuestion(themeId, question._id, reason)
          ).map(() => `「${name}」を取り下げました。`);
        case "redact":
          return (
            await apiClient.redactQuestion(themeId, question._id, reason)
          ).map(() => `「${name}」の文を伏せました。`);
        case "restore":
          return (await apiClient.restoreQuestion(themeId, question._id)).map(
            () => `「${name}」の文を元に戻しました。`
          );
      }
    }
    if (action === "discard") {
      return (await apiClient.discardDraftQuestions(themeId)).map(
        (response) => `下書き ${response.discardedCount} 件を破棄しました。`
      );
    }
    return (
      await (isReplacing(pending)
        ? apiClient.publishDraftQuestions(themeId, "replace", reason)
        : apiClient.publishDraftQuestions(themeId, "add"))
    ).map((response) =>
      response.withdrawnCount > 0
        ? `重要論点 ${response.publishedCount} 件を公開し、前の論点 ${response.withdrawnCount} 件を取り下げました。`
        : `重要論点 ${response.publishedCount} 件を公開しました。`
    );
  };

  /**
   * 確認ダイアログで確認した操作を行い、一覧を読み直す
   *
   * 注意: 失敗したときはダイアログを開いたままエラーを表示し、再実行できるようにする。
   *       テーマを切り替えるとダイアログは閉じ、切り替える前に始めた操作の応答は、
   *       同じテーマに戻った後に届いても無視する。
   */
  const handleConfirmQuestionAction = async () => {
    if (pendingQuestionAction === null) return;
    const reason = pendingQuestionAction.reason.trim();
    if (needsReason(pendingQuestionAction) && reason.length === 0) return;
    const requestId = ++latestActionRequestRef.current;
    setPendingQuestionAction({
      ...pendingQuestionAction,
      running: true,
      error: null,
    });

    const result = await runQuestionAction(pendingQuestionAction, reason);
    // 応答を待つ間にテーマを切り替えた場合は、切り替え後の画面に結果を出さず、前のテーマも読み直さない
    if (requestId !== latestActionRequestRef.current) {
      return;
    }
    if (result.isErr()) {
      const { action } = pendingQuestionAction;
      console.error("Failed to %s questions:", action, result.error);
      setPendingQuestionAction({
        ...pendingQuestionAction,
        running: false,
        error: describeActionError(
          result.error,
          QUESTION_ACTION_TEXTS[action].failed
        ),
      });
      return;
    }

    setPendingQuestionAction(null);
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
              公開していない下書きは、生成すると新しい論点に置き換わります。公開中の論点はそのまま残ります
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
            ) : draftQuestionCount > 0 ? (
              "作り直す"
            ) : (
              "さらに生成する"
            )}
          </button>
        </div>
      </div>

      {/* 下書きの確認と、まとめての公開・破棄（issue #293） */}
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
                件があります。内容を確かめて、公開するか破棄してください。下の一覧で1件ずつ選ぶことも、まとめて行うこともできます
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  openQuestionActionDialog({
                    action: "discard",
                    question: null,
                  })
                }
                disabled={isGeneratingQuestions}
              >
                下書きをまとめて破棄
              </Button>
              <Button
                type="button"
                onClick={() =>
                  openQuestionActionDialog({
                    action: "publish",
                    question: null,
                  })
                }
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
              reloadKey={`${questionsLoadCount}-${opinionsVersion}`}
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
        {debateSummariesError && (
          <p className="mb-4 text-sm text-destructive" role="alert">
            {debateSummariesError}
          </p>
        )}
        {hasEmptyDebateSummary && (
          <p className="mb-4 p-3 bg-muted rounded text-sm text-foreground">
            論点まとめが「空」の論点があります。AI
            は意見を読みましたが、同じことを述べた意見や、食い違う意見が見つかりませんでした。意見が少ないうちは空になりやすいので、意見が増えてから「更新する」で作り直してください。参加者の画面には「合意点や対立点は見つかっていません」と出ます。
          </p>
        )}
        {questions.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mb-4"
            onClick={() => fetchDebateSummaries(themeId)}
            disabled={isLoadingDebateSummaries}
          >
            論点まとめの結果を再読み込み
          </Button>
        )}
        {questions.length > 0 && (
          <label className="block mb-4 text-sm">
            並べ替え
            <select
              value={isLikesOrderApplied ? "likes" : "default"}
              onChange={(e) => setIsSortedByLikes(e.target.value === "likes")}
              disabled={likeCounts === null}
              className="ml-2 px-3 py-2 border border-input rounded text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
            >
              <option value="default">作成日時の新しい順</option>
              <option value="likes">「気になる」の多い順</option>
            </select>
          </label>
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
                {sortedQuestions.map((question) => (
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
                              {formatRecordDate(
                                question.withdrawal.withdrawnAt
                              )}
                              ・理由: {question.withdrawal.reason}
                            </p>
                          )}
                          {question.redaction &&
                            isRedactedQuestion(question) && (
                              <>
                                <span className="px-3 py-1 bg-muted text-muted-foreground rounded-full text-sm font-medium whitespace-nowrap">
                                  文を伏せています
                                </span>
                                <p className="text-xs text-muted-foreground min-w-[12rem] max-w-xs">
                                  {formatRecordDate(
                                    question.redaction.redactedAt
                                  )}
                                  ・理由: {question.redaction.reason}
                                </p>
                              </>
                            )}
                        </div>
                      ) : (
                        // 白に近い success-foreground では薄い緑の背景の上で読めないため、濃い緑の文字にする
                        <span className="px-3 py-1 bg-green-100 text-green-700 rounded-full text-sm font-medium whitespace-nowrap">
                          公開中
                        </span>
                      )}
                      <div className="flex gap-2 mt-2 empty:hidden">
                        {availableActions(question).map((action) => (
                          <Button
                            key={action}
                            type="button"
                            size="sm"
                            variant={
                              action === "publish" ? "default" : "secondary"
                            }
                            aria-label={describeQuestionAction(
                              action,
                              question
                            )}
                            disabled={isGeneratingQuestions}
                            onClick={(e) => {
                              e.stopPropagation();
                              openQuestionActionDialog({ action, question });
                            }}
                          >
                            {QUESTION_ACTION_TEXTS[action].confirm}
                          </Button>
                        ))}
                      </div>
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
                      {debateSummaries && (
                        <DebateSummaryText
                          summary={debateSummaries[question._id]}
                        />
                      )}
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
          reloadKey={`${questionsLoadCount}-${opinionsVersion}`}
          placement="reference"
        />
      )}

      {/* 論点の公開・破棄・取り下げ・文を伏せる・元に戻す操作の確認ダイアログ（issue #293, #593, #596） */}
      <Dialog
        open={pendingQuestionAction !== null}
        onOpenChange={(open) => {
          // 処理中は閉じない（完了時に、閉じた後の別の確認を上書きしないため）
          if (!open && !pendingQuestionAction?.running)
            setPendingQuestionAction(null);
        }}
      >
        {pendingQuestionAction && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {pendingQuestionAction.question === null
                  ? pendingQuestionAction.action === "publish"
                    ? "下書きをまとめて公開"
                    : "下書きをまとめて破棄"
                  : describeQuestionAction(
                      pendingQuestionAction.action,
                      pendingQuestionAction.question
                    )}
              </DialogTitle>
              <DialogDescription>
                {pendingQuestionAction.question === null &&
                  (pendingQuestionAction.action === "publish"
                    ? `下書き ${draftQuestionCount} 件をまとめて公開します。`
                    : `下書き ${draftQuestionCount} 件を破棄します。`)}
                {pendingQuestionAction.action === "publish" &&
                  "公開すると参加者に表示され、下書きには戻せません。公開をやめるときは、理由を書いて取り下げます。「その他の意見」を生成済みの場合は、公開した後に作り直すと新しい論点に合わせて反映されます。"}
                {pendingQuestionAction.action === "discard" &&
                  "下書きの論点まとめ・イラストまとめなども削除され、元に戻せません。公開中の論点はそのまま残ります。"}
                {pendingQuestionAction.action === "withdraw" &&
                  "参加者は、この論点で新しい会話や「気になる」ができなくなります。論点とこれまでの意見は残り、参加者は読むことができます。元に戻せません。"}
                {pendingQuestionAction.action === "redact" &&
                  "論点の文・見出し・タグと、この論点の論点まとめ・イラストまとめ・市民意見レポート、この論点での会話が、参加者に見えなくなります。取り下げたこと・日付・取り下げの理由と、関連する意見は見えたままです。管理者はこの一覧で文を確かめられ、元に戻せます。"}
                {pendingQuestionAction.action === "restore" &&
                  "論点の文と、この論点から作ったレポート・この論点での会話が、参加者にまた見えるようになります。論点は取り下げたままです。"}
              </DialogDescription>
            </DialogHeader>
            {pendingQuestionAction.action === "publish" &&
              pendingQuestionAction.question === null &&
              activeQuestionCount > 0 && (
                <fieldset
                  className="space-y-2 text-sm"
                  disabled={pendingQuestionAction.running}
                >
                  <legend className="font-medium mb-1">
                    いま公開中の論点 {activeQuestionCount} 件
                  </legend>
                  {(
                    [
                      ["add", "残して、下書きを追加する"],
                      ["replace", "すべて取り下げて、入れ替える"],
                    ] as const
                  ).map(([mode, label]) => (
                    <label key={mode} className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="draftPublicationMode"
                        checked={pendingQuestionAction.mode === mode}
                        onChange={() =>
                          setPendingQuestionAction({
                            ...pendingQuestionAction,
                            mode,
                          })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
              )}
            {needsReason(pendingQuestionAction) && (
              <div>
                <label
                  htmlFor="questionActionReason"
                  className="block text-sm font-medium mb-1"
                >
                  {pendingQuestionAction.action === "redact"
                    ? "伏せる理由"
                    : "取り下げの理由"}
                </label>
                <textarea
                  id="questionActionReason"
                  value={pendingQuestionAction.reason}
                  onChange={(e) =>
                    setPendingQuestionAction({
                      ...pendingQuestionAction,
                      reason: e.target.value,
                    })
                  }
                  readOnly={pendingQuestionAction.running}
                  maxLength={MAX_WITHDRAWAL_REASON_LENGTH}
                  rows={3}
                  className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  {pendingQuestionAction.action === "redact"
                    ? "日付とともに参加者にも表示します。伏せたい内容は書かないでください。"
                    : "取り下げる論点に記録し、日付とともに参加者にも表示します。"}
                  {pendingQuestionAction.reason.length}/
                  {MAX_WITHDRAWAL_REASON_LENGTH}字
                </p>
              </div>
            )}
            {pendingQuestionAction.error && (
              <p className="text-destructive text-sm" role="alert">
                {pendingQuestionAction.error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPendingQuestionAction(null)}
                disabled={pendingQuestionAction.running}
              >
                キャンセル
              </Button>
              <Button
                type="button"
                variant={
                  pendingQuestionAction.action === "publish" ||
                  pendingQuestionAction.action === "restore"
                    ? "default"
                    : "destructive"
                }
                onClick={handleConfirmQuestionAction}
                disabled={
                  pendingQuestionAction.running ||
                  (needsReason(pendingQuestionAction) &&
                    pendingQuestionAction.reason.trim().length === 0)
                }
              >
                {
                  QUESTION_ACTION_TEXTS[pendingQuestionAction.action][
                    pendingQuestionAction.running ? "running" : "confirm"
                  ]
                }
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
