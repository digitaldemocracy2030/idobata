/**
 * QuestionDetail（重要論点のページ）のテスト
 *
 * 目的: 「ほかの人の意見」に、重要論点に紐付いた課題・解決策だけが表示されることを検証する。
 *       - 抽出の通知（new-extraction）を受けても、紐付けが終わっていない意見は一覧に足さない
 *       - 詳細を取り直して紐付いた意見が増えたら、ページを更新しなくても表示される
 *       あわせて、詳細を取り直してもチャットを作り直さないことを検証する
 *       （作り直すと、スレッドの購読が外れ、チャットの状態が初期化されるため）。
 *       さらに、意見カードの反応やコメント画面からの移動で、その意見を起点に対話を始めることを検証する（issue #177）。
 *       自分の意見（isMine）のカードには「私もそう思う」等を出さず、「この意見を直す・足す」で
 *       その意見を起点に対話を始めることも検証する（issue #186）。
 *       重要論点の文への反応で、その論点を起点に対話を始めることも検証する。
 *       「すべてダウンロード」で、生成されたレポートをまとめて印刷にかけることと、
 *       印刷した資料の冒頭に載せる見出し（テーマ名と設問）を用意することも検証する（issue #253）。
 *       管理者が取り下げた論点（issue #272）のページは読むだけで、取り下げの理由と日付を出し、
 *       チャット・「気になる」・反応のボタンを出さないことも検証する。
 *       「ほかの人の意見」を、折りたたんだ分も含めて Markdown でコピー・保存できることも検証する（issue #217）。
 *       非公開にした意見をもとに作った資料（Issue #512）は、作り直すまで表示しないことを、「まだ生成されていません」の代わりに出す。
 * 前提: 詳細の取得（useQuestionDetail）・テーマの取得・認証・Socket.IO・チャットの管理はモックする。
 *       参加者の userId は、チャットを作るテストでだけ設定する。
 *       レポートなど、この検証に関係しない子コンポーネントは空の部品に置き換える。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuestionDetailResponse } from "../hooks/useQuestionDetail";
import type { NewExtractionEvent } from "../services/socket/socketClient";

const mocks = vi.hoisted(() => ({
  questionDetail: null as unknown,
  userId: undefined as string | undefined,
  newExtractionCallbacks: [] as Array<(event: unknown) => void>,
  createdChatManagers: 0,
  startFromOpinion: vi.fn(),
  printReport: vi.fn(),
  copyText: vi.fn(async (_text: string) => true),
  saveMarkdownFile: vi.fn(),
  opinionsChangedCallbacks: [] as Array<(event: { themeId: string }) => void>,
  refetchTheme: vi.fn(),
  opinionPublicationMode: undefined as string | undefined,
  /** チャットが受け取った、管理者が確かめてから載せるテーマか */
  isReviewedBeforePublication: undefined as boolean | undefined,
  /** チャット（FloatingChat）を描画したか */
  floatingChatRendered: false,
  /** レポートのカードが最後に受け取った props（カードの題名ごと） */
  reportCards: {} as Record<
    string,
    {
      emptyTitle?: string;
      emptyDescription?: string;
      isEmpty?: boolean;
      markdown?: string;
    }
  >,
  /** 見出し部分が受け取った論点の ID（「気になる」ボタンを出すかを決める） */
  promptQuestionId: undefined as string | undefined,
  /** 見出し部分が受け取った説明の文（論点の文か、伏せた日付と理由） */
  promptDescription: undefined as string | undefined,
}));

vi.mock("../hooks/useQuestionDetail", () => ({
  useQuestionDetail: () => ({
    questionDetail: mocks.questionDetail,
    isLoading: false,
    error: null,
  }),
}));
vi.mock("../hooks/useThemeDetail", () => ({
  useThemeDetail: () => ({
    themeDetail: {
      theme: {
        title: "定例会議の在り方",
        status: "active",
        resultUsage: "総務課が、会議の減らし方を決める材料にします。",
        opinionPublicationMode: mocks.opinionPublicationMode,
      },
    },
    refetch: mocks.refetchTheme,
  }),
}));
vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: mocks.userId } }),
}));
vi.mock("../services/chatManagers/QuestionChatManager", () => ({
  QuestionChatManager: class {
    constructor() {
      mocks.createdChatManagers += 1;
    }
    startFromOpinion = mocks.startFromOpinion;
    cleanup() {}
  },
}));
vi.mock("../services/socket/socketClient", () => ({
  socketClient: {
    subscribeToTheme: vi.fn(),
    unsubscribeFromTheme: vi.fn(),
    onNewExtraction: (callback: (event: unknown) => void) => {
      mocks.newExtractionCallbacks.push(callback);
      return () => {};
    },
    onOpinionsChanged: (callback: (event: { themeId: string }) => void) => {
      mocks.opinionsChangedCallbacks.push(callback);
      return () => {};
    },
  },
}));
vi.mock("../components/chat", () => ({
  FloatingChat: (props: { isReviewedBeforePublication?: boolean }) => {
    mocks.floatingChatRendered = true;
    mocks.isReviewedBeforePublication = props.isReviewedBeforePublication;
    return null;
  },
}));
vi.mock("../lib/printReport", () => ({ printReport: mocks.printReport }));
vi.mock("../lib/saveText", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/saveText")>()),
  copyText: mocks.copyText,
  saveMarkdownFile: mocks.saveMarkdownFile,
}));
vi.mock("../components/question/DebatePointsContent", () => ({
  default: () => null,
}));
// レポートのカードは、レポートが無いときの見出しと、受け取った作成日時だけを描画する
vi.mock("../components/question/IllustrationReportCard", () => ({
  default: (props: {
    title: string;
    emptyTitle?: string;
    emptyDescription?: string;
    isEmpty?: boolean;
    createdAt?: string | null;
  }) => {
    mocks.reportCards[props.title] = props;
    return <h4 data-created-at={props.createdAt}>{props.emptyTitle}</h4>;
  },
}));
vi.mock("../components/question/IllustrationSummaryContent", () => ({
  default: () => null,
}));
vi.mock("../components/question/OpinionSummaryContent", () => ({
  default: () => null,
}));
vi.mock("../components/question/ReportCard", () => ({
  default: (props: {
    title: string;
    emptyTitle?: string;
    emptyDescription?: string;
    isEmpty?: boolean;
    createdAt?: string | null;
    markdown?: string;
  }) => {
    mocks.reportCards[props.title] = props;
    return <h4 data-created-at={props.createdAt}>{props.emptyTitle}</h4>;
  },
}));
// 見出し部分は、受け取った重要論点の文への反応（onReact）を押せるボタンだけを描画する
vi.mock("../components/question/ThemePromptSection", () => ({
  default: (props: {
    themeDescription: string;
    questionId?: string;
    onReact?: (reaction: "agree" | "differ") => void;
  }) => {
    mocks.promptQuestionId = props.questionId;
    mocks.promptDescription = props.themeDescription;
    return props.onReact ? (
      <button type="button" onClick={() => props.onReact?.("agree")}>
        重要論点に反応する
      </button>
    ) : null;
  },
}));

import { MockProvider } from "../contexts/MockContext";
import { OPINIONS_CHANGED_REFETCH_DELAY_MS } from "../lib/coalesceCalls";
import QuestionDetail from "./QuestionDetail";

const THEME_ID = "650000000000000000000001";
const QUESTION_ID = "650000000000000000000002";

/** 紐付いた課題の文面を指定して、重要論点の詳細を作る */
function buildDetail(problemStatements: string[]): QuestionDetailResponse {
  return {
    question: {
      _id: QUESTION_ID,
      questionText: "定例会議の時間をどう短くするか",
      tagLine: "会議の時間",
      tags: [],
      voteCount: 0,
    },
    relatedProblems: problemStatements.map((statement, index) => ({
      _id: `problem-${index}`,
      statement,
      relevanceScore: 0.9,
    })),
    relatedSolutions: [],
  } as unknown as QuestionDetailResponse;
}

/**
 * 重要論点のページの要素ツリーを作る（ルーターとモックモードの文脈を含む）
 *
 * @param state ページ遷移の状態（コメント画面から移動してきた場合の指示など）
 */
function buildPageTree(state?: unknown) {
  return (
    <MemoryRouter
      initialEntries={[
        { pathname: `/themes/${THEME_ID}/questions/${QUESTION_ID}`, state },
      ]}
    >
      <MockProvider>
        <Routes>
          <Route
            path="/themes/:themeId/questions/:qId"
            element={<QuestionDetail />}
          />
        </Routes>
      </MockProvider>
    </MemoryRouter>
  );
}

describe("QuestionDetail のほかの人の意見", () => {
  let container: HTMLDivElement;
  let root: Root;

  /** ページを描画する（2回目以降の呼び出しは、同じ root での再描画になる） */
  function renderPage(): void {
    act(() => {
      root.render(buildPageTree());
    });
  }

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.newExtractionCallbacks.length = 0;
    mocks.userId = undefined;
    mocks.createdChatManagers = 0;
    // jsdom には matchMedia がないため、画面幅の判定に使う部分を広い画面として固定する
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  it("抽出の通知を受けても、紐付けが終わっていない課題は表示しないこと", () => {
    mocks.questionDetail = buildDetail(["会議が長引いて結論が出ない"]);
    renderPage();
    expect(container.textContent).toContain("会議が長引いて結論が出ない");

    // 前提: 別の話題の課題が抽出された（この重要論点にはまだ紐付いていない）
    const unlinkedProblem = {
      type: "problem",
      data: {
        _id: "problem-unlinked",
        statement: "社内チャットの通知が多すぎる",
      },
    } as unknown as NewExtractionEvent;
    act(() => {
      for (const callback of mocks.newExtractionCallbacks) {
        callback(unlinkedProblem);
      }
    });

    expect(container.textContent).not.toContain("社内チャットの通知が多すぎる");
  });

  it("論点に直接来た参加者も、テーマの「結果の使い道」を読めること（Issue #638）", () => {
    mocks.questionDetail = buildDetail(["会議が長引いて結論が出ない"]);
    renderPage();

    expect(container.textContent).toContain(
      "総務課が、会議の減らし方を決める材料にします。"
    );
  });

  it("管理者が確かめてから載せるテーマかを、入力欄に渡すこと（Issue #512）", () => {
    mocks.questionDetail = buildDetail(["会議が長引いて結論が出ない"]);
    renderPage();
    expect(mocks.isReviewedBeforePublication).toBe(false);

    mocks.opinionPublicationMode = "after_review";
    renderPage();
    mocks.opinionPublicationMode = undefined;

    expect(mocks.isReviewedBeforePublication).toBe(true);
  });

  it("管理者が意見の公開のしかたを変えた通知で、テーマの設定を取り直すこと（Issue #512）", () => {
    vi.useFakeTimers();
    mocks.opinionsChangedCallbacks.length = 0;
    mocks.refetchTheme.mockReset();
    mocks.questionDetail = buildDetail(["会議が長引いて結論が出ない"]);
    renderPage();

    for (const callback of mocks.opinionsChangedCallbacks) {
      callback({ themeId: THEME_ID });
    }
    vi.advanceTimersByTime(OPINIONS_CHANGED_REFETCH_DELAY_MS);
    vi.useRealTimers();

    expect(mocks.refetchTheme).toHaveBeenCalledTimes(1);
  });

  it("詳細を取り直して紐付いた課題が増えたら、更新しなくても表示されること", () => {
    mocks.questionDetail = buildDetail(["会議が長引いて結論が出ない"]);
    renderPage();
    expect(container.textContent).not.toContain(
      "資料が当日配布で議論が浅くなる"
    );

    // 前提: 紐付けが終わり、取り直した詳細に課題が1件増えた
    mocks.questionDetail = buildDetail([
      "会議が長引いて結論が出ない",
      "資料が当日配布で議論が浅くなる",
    ]);
    renderPage();

    expect(container.textContent).toContain("資料が当日配布で議論が浅くなる");
  });

  it("意見には、人数と読める「ユーザー1」ではなく、表示している順の「意見1」から番号を付けること", () => {
    const detail = buildDetail([
      "会議が長引いて結論が出ない",
      "資料が当日配布で議論が浅くなる",
    ]);
    // 前提: 2件目の課題のほうが関連度が高く、先に表示される
    mocks.questionDetail = {
      ...detail,
      relatedProblems: detail.relatedProblems.map((problem, index) => ({
        ...problem,
        relevanceScore: index === 0 ? 0.8 : 0.95,
      })),
    };
    renderPage();

    const text = container.textContent ?? "";
    expect(text).toContain("資料が当日配布で議論が浅くなる意見1");
    expect(text).toContain("会議が長引いて結論が出ない意見2");
    expect(text).not.toContain("ユーザー1");
  });

  it("詳細を取り直しても、チャットを作り直さないこと", () => {
    // 前提: 参加者の端末の userId があり、チャットが作られる
    mocks.userId = "uuid-営業部の佐藤さんの端末";
    mocks.questionDetail = buildDetail(["会議が長引いて結論が出ない"]);
    renderPage();
    expect(mocks.createdChatManagers).toBe(1);

    // 紐付けが終わり、詳細を取り直した（重要論点の文面は変わらない）
    mocks.questionDetail = buildDetail([
      "会議が長引いて結論が出ない",
      "資料が当日配布で議論が浅くなる",
    ]);
    renderPage();

    expect(mocks.createdChatManagers).toBe(1);
  });

  it("意見カードの「私もそう思う」を押すと、その課題を起点に対話を始めること", () => {
    mocks.userId = "uuid-営業部の佐藤さんの端末";
    mocks.startFromOpinion.mockReset();
    mocks.questionDetail = buildDetail(["会議が長引いて結論が出ない"]);
    renderPage();
    const button = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "私もそう思う"
    );
    if (!button) throw new Error("「私もそう思う」ボタンが描画されていません");

    act(() => {
      button.click();
    });

    expect(mocks.startFromOpinion).toHaveBeenCalledWith(
      { type: "problem", id: "problem-0", reaction: "agree" },
      "会議が長引いて結論が出ない"
    );
  });

  it("重要論点の文に反応すると、その論点を起点に対話を始めること", () => {
    mocks.userId = "uuid-営業部の佐藤さんの端末";
    mocks.startFromOpinion.mockReset();
    mocks.questionDetail = buildDetail([]);
    renderPage();
    const button = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "重要論点に反応する"
    );
    if (!button) throw new Error("重要論点への反応ボタンが描画されていません");

    act(() => {
      button.click();
    });

    expect(mocks.startFromOpinion).toHaveBeenCalledWith(
      { type: "question", id: QUESTION_ID, reaction: "agree" },
      "定例会議の時間をどう短くするか"
    );
  });

  it("自分の意見のカードには「私もそう思う」等を出さず、「この意見を直す・足す」で対話を始めること", () => {
    mocks.userId = "uuid-営業部の佐藤さんの端末";
    mocks.startFromOpinion.mockReset();
    // 前提: 1件目は佐藤さん自身の対話から抽出された課題、2件目は他の参加者の課題
    const detail = buildDetail([
      "会議が長引いて結論が出ない",
      "資料が当日配布で議論が浅くなる",
    ]);
    mocks.questionDetail = {
      ...detail,
      relatedProblems: detail.relatedProblems.map((problem, index) => ({
        ...problem,
        isMine: index === 0,
      })),
    };
    renderPage();

    const agreeButtons = [...container.querySelectorAll("button")].filter(
      (b) => b.textContent === "私もそう思う"
    );
    // 他の参加者の課題のカードにだけ、「私もそう思う」が出る
    expect(agreeButtons).toHaveLength(1);
    expect(agreeButtons[0].closest(".rounded-2xl")?.textContent).toContain(
      "資料が当日配布で議論が浅くなる"
    );
    const amendButtons = [...container.querySelectorAll("button")].filter(
      (b) => b.textContent === "この意見を直す・足す"
    );
    // 佐藤さん自身の課題のカードにだけ、「この意見を直す・足す」が出る
    expect(amendButtons).toHaveLength(1);
    expect(amendButtons[0].closest(".rounded-2xl")?.textContent).toContain(
      "会議が長引いて結論が出ない"
    );

    act(() => {
      amendButtons[0].click();
    });

    expect(mocks.startFromOpinion).toHaveBeenCalledWith(
      { type: "problem", id: "problem-0", reaction: "amend" },
      "会議が長引いて結論が出ない"
    );
  });

  it("コメント画面から反応して移動してきた場合は、その意見を起点に対話を1回だけ始めること", () => {
    mocks.userId = "uuid-営業部の佐藤さんの端末";
    mocks.startFromOpinion.mockReset();
    mocks.questionDetail = buildDetail(["会議が長引いて結論が出ない"]);
    const opinionStart = {
      origin: { type: "solution", id: "solution-1", reaction: "differ" },
      opinionText: "会議の資料を前日までに配る",
    };

    act(() => {
      root.render(buildPageTree({ opinionStart }));
    });
    // 再描画しても、同じ対話をもう一度始めない
    renderPage();

    expect(mocks.startFromOpinion).toHaveBeenCalledTimes(1);
    expect(mocks.startFromOpinion).toHaveBeenCalledWith(
      opinionStart.origin,
      opinionStart.opinionText
    );
  });
});

describe("QuestionDetail の取り下げた論点（issue #272）", () => {
  let container: HTMLDivElement;
  let root: Root;

  /** 管理者が取り下げた論点の詳細 */
  function buildWithdrawnDetail(): QuestionDetailResponse {
    const detail = buildDetail(["会議が長引いて結論が出ない"]);
    return {
      ...detail,
      question: {
        ...detail.question,
        status: "withdrawn",
        withdrawal: {
          reason: "ほかの論点と内容が重なっているため",
          // 日本時間の 2026年12月1日 10時
          withdrawnAt: "2026-12-01T01:00:00.000Z",
        },
      },
    } as QuestionDetailResponse;
  }

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.newExtractionCallbacks.length = 0;
    mocks.userId = "uuid-営業部の佐藤さんの端末";
    mocks.createdChatManagers = 0;
    mocks.floatingChatRendered = false;
    mocks.promptQuestionId = undefined;
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  it("取り下げた論点では、取り下げた日付と理由を出し、これまでの意見は読めること", () => {
    mocks.questionDetail = buildWithdrawnDetail();
    act(() => {
      root.render(buildPageTree());
    });

    expect(container.textContent).toContain("2026年12月1日");
    expect(container.textContent).toContain(
      "ほかの論点と内容が重なっているため"
    );
    expect(container.textContent).toContain("会議が長引いて結論が出ない");
  });

  it("取り下げた論点では、チャット・「気になる」・反応のボタンを出さず、チャットも用意しないこと", () => {
    mocks.questionDetail = buildWithdrawnDetail();
    act(() => {
      root.render(buildPageTree());
    });

    expect(mocks.floatingChatRendered).toBe(false);
    expect(mocks.createdChatManagers).toBe(0);
    expect(mocks.promptQuestionId).toBeUndefined();
    const buttonLabels = [...container.querySelectorAll("button")].map(
      (button) => button.textContent
    );
    expect(buttonLabels).not.toContain("重要論点に反応する");
    expect(buttonLabels).not.toContain("私もそう思う");
  });

  it("文を伏せた論点では、文が無い応答でもページを出し、伏せたこと・取り下げの理由・意見が読めること（Issue #596）", () => {
    const detail = buildWithdrawnDetail();
    const { _id, status, withdrawal, voteCount } = detail.question;
    mocks.questionDetail = {
      ...detail,
      question: {
        _id,
        status,
        withdrawal,
        voteCount,
        redaction: {
          reason: "個人を特定できる内容が含まれていたため",
          redactedAt: "2026-12-02T01:00:00.000Z",
        },
      },
    };
    act(() => {
      root.render(buildPageTree());
    });

    // パンくずと、印刷した資料の見出し
    expect(container.querySelector("nav")?.textContent).toContain(
      "この論点の文は、管理者が伏せました"
    );
    expect(
      container.querySelector("[data-print-header-question]")?.textContent
    ).toBe("この論点の文は、管理者が伏せました");
    expect(mocks.promptDescription).toBe(
      "2026年12月2日に伏せました。理由: 個人を特定できる内容が含まれていたため"
    );
    // 3種類のレポートは「まだ生成されていません」ではなく、伏せたことを出す
    expect(
      [...container.querySelectorAll("h4")].map((title) => title.textContent)
    ).toEqual(Array(3).fill("管理者が伏せました"));
    expect(container.textContent).toContain(
      "ほかの論点と内容が重なっているため"
    );
    expect(container.textContent).toContain("会議が長引いて結論が出ない");
    expect(mocks.createdChatManagers).toBe(0);
  });

  it("公開中の論点では、これまでどおりチャットと「気になる」を出すこと", () => {
    mocks.questionDetail = buildDetail(["会議が長引いて結論が出ない"]);
    act(() => {
      root.render(buildPageTree());
    });

    expect(mocks.floatingChatRendered).toBe(true);
    expect(mocks.promptQuestionId).toBe(QUESTION_ID);
  });
});

describe("QuestionDetail の「すべてダウンロード」", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.userId = undefined;
    mocks.printReport.mockReset();
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  /** ページを描画し、「すべてダウンロード」のボタンを返す */
  function renderAndFindDownloadAllButton(): HTMLButtonElement {
    act(() => {
      root.render(buildPageTree());
    });
    const button = Array.from(container.querySelectorAll("button")).find(
      (element) => element.textContent?.includes("すべてダウンロード")
    );
    if (!button) throw new Error("「すべてダウンロード」が描画されていません");
    return button;
  }

  it("レポートが1つでも生成されていれば、押すとすべてのレポートを印刷にかけること", () => {
    // 前提: 論点まとめだけが生成されている
    mocks.questionDetail = {
      ...buildDetail([]),
      debateData: {
        axes: [{ title: "会議の長さ", options: [] }],
        agreementPoints: ["結論を出すことは大事"],
        disagreementPoints: [],
      },
    };

    const button = renderAndFindDownloadAllButton();
    expect(button.disabled).toBe(false);
    act(() => {
      button.click();
    });

    expect(mocks.printReport).toHaveBeenCalledWith("all", "会議の時間");
  });

  it("レポートが1つも生成されていなければ、押せないこと", () => {
    mocks.questionDetail = buildDetail([]);

    const button = renderAndFindDownloadAllButton();

    expect(button.disabled).toBe(true);
    act(() => {
      button.click();
    });
    expect(mocks.printReport).not.toHaveBeenCalled();
  });

  it("論点まとめの中身がすべて空なら、生成されていないときと同じく押せないこと", () => {
    mocks.questionDetail = {
      ...buildDetail([]),
      debateData: { axes: [], agreementPoints: [], disagreementPoints: [] },
    };

    expect(renderAndFindDownloadAllButton().disabled).toBe(true);
  });

  it("論点まとめを作ったが中身がすべて空なら、「まだ生成されていません」ではなく、見つからなかったことを出すこと", () => {
    mocks.questionDetail = {
      ...buildDetail([]),
      debateData: { axes: [], agreementPoints: [], disagreementPoints: [] },
    };

    renderAndFindDownloadAllButton();

    expect(container.textContent).toContain(
      "合意点や対立点は見つかっていません"
    );
  });

  it("論点まとめを作っていなければ、見つからなかったとは出さないこと", () => {
    mocks.questionDetail = buildDetail([]);

    renderAndFindDownloadAllButton();

    expect(container.textContent).not.toContain("見つかっていません");
  });

  /** 論点まとめ・意見まとめ・イラスト要約のカードが受け取った、作った日時 */
  const reportCreatedAts = () =>
    [...container.querySelectorAll("h4")].map((card) =>
      card.getAttribute("data-created-at")
    );

  it("3種類のレポートのカードに、それぞれを作った日時を渡すこと（issue #215）", () => {
    mocks.questionDetail = {
      ...buildDetail([]),
      // 作ったが、合意点も対立点も見つからなかった論点まとめ
      debateData: {
        axes: [],
        agreementPoints: [],
        disagreementPoints: [],
        createdAt: "2026-12-23T05:30:00.000Z",
      },
      reportExample: {
        introduction: "",
        issues: [{ title: "会議の長さ", description: "長い" }],
        createdAt: "2026-12-24T05:30:00.000Z",
      },
      visualReport: "<html></html>",
      visualReportCreatedAt: "2026-12-25T05:30:00.000Z",
    };

    renderAndFindDownloadAllButton();

    expect(reportCreatedAts()).toEqual([
      "2026-12-23T05:30:00.000Z",
      "2026-12-24T05:30:00.000Z",
      "2026-12-25T05:30:00.000Z",
    ]);
  });

  it("「まだ生成されていません」と出すカードには、作った日時を渡さないこと（issue #215）", () => {
    mocks.questionDetail = {
      ...buildDetail([]),
      debateData: null,
      // 中身が空の意見まとめは、生成されていないときと同じ表示にする
      reportExample: {
        introduction: "",
        issues: [],
        createdAt: "2026-12-24T05:30:00.000Z",
      },
      visualReport: null,
      visualReportCreatedAt: null,
    };

    renderAndFindDownloadAllButton();

    expect(reportCreatedAts()).toEqual([null, null, null]);
  });

  it("表示を止めた資料では、コピー・保存・印刷をできなくし、作り直すまで表示しないことを出すこと（Issue #512）", () => {
    // 前提: 論点まとめは表示を止めた。意見まとめは作ってある。イラスト要約はまだ作っていない
    mocks.questionDetail = {
      ...buildDetail([]),
      debateData: null,
      reportExample: {
        introduction: "会議の時間についての意見です。",
        issues: [{ title: "会議の長さ", description: "長すぎるという意見" }],
      },
      visualReport: null,
      withheldOutputs: { debate: true, report: false, visual: false },
    };

    // 作ってある資料が残っていれば、すべてダウンロードは押せる（止めた資料は空のカードとして印刷から外れる）
    expect(renderAndFindDownloadAllButton().disabled).toBe(false);

    expect(mocks.reportCards.論点まとめ).toMatchObject({
      isEmpty: true,
      markdown: undefined,
      emptyDescription:
        "管理者が一部の意見を非公開にしたため、作り直すまで表示しません。",
    });
    expect(mocks.reportCards.意見まとめ.isEmpty).toBe(false);
    expect(mocks.reportCards.イラスト要約.isEmpty).toBe(true);
    expect(mocks.reportCards.イラスト要約.emptyDescription).not.toContain(
      "非公開"
    );
  });

  it("3つの資料すべての表示を止めたら、どれにも理由を出し、「すべてダウンロード」を押せなくすること（Issue #512）", () => {
    mocks.questionDetail = {
      ...buildDetail([]),
      debateData: null,
      reportExample: null,
      visualReport: null,
      withheldOutputs: { debate: true, report: true, visual: true },
    };

    expect(renderAndFindDownloadAllButton().disabled).toBe(true);
    expect(
      [...container.querySelectorAll("h4")].map((title) => title.textContent)
    ).toEqual(Array(3).fill("表示を止めています"));
  });

  it("印刷した資料の冒頭に載せる見出しに、テーマ名と設問を書くこと", () => {
    mocks.questionDetail = buildDetail([]);

    renderAndFindDownloadAllButton();

    const header = container.querySelector("[data-print-header]");
    expect(header?.textContent).toContain("定例会議の在り方");
    expect(header?.textContent).toContain("定例会議の時間をどう短くするか");
  });
});

describe("QuestionDetail の意見一覧の Markdown（issue #217）", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.userId = undefined;
    mocks.copyText.mockClear();
    mocks.saveMarkdownFile.mockReset();
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  /** 描画されているボタンを、文字で探す（レポートのカードは空の部品なので、意見一覧のボタンだけが見つかる） */
  function findButton(label: string): HTMLButtonElement {
    const button = [...container.querySelectorAll("button")].find(
      (element) => element.textContent === label
    );
    if (!button) throw new Error(`「${label}」が描画されていません`);
    return button;
  }

  /** ページを描画して「Markdownをコピー」を押し、コピーした文字列を返す */
  async function renderAndCopy(): Promise<string> {
    act(() => {
      root.render(buildPageTree());
    });
    await act(async () => {
      findButton("Markdownをコピー").click();
    });
    expect(mocks.copyText).toHaveBeenCalledTimes(1);
    return mocks.copyText.mock.calls[0][0];
  }

  it("折りたたんでいても、すべての意見の文だけを、関連度の高い順でコピーすること", async () => {
    // 前提: 課題が5件（画面に出るのは4件まで）と、自分の対策が1件
    const detail = buildDetail(["課題A", "課題B", "課題C", "課題D", "課題E"]);
    const relevanceScores = [0.51, 0.93, 0.72, 0.64, 0.85];
    mocks.questionDetail = {
      ...detail,
      relatedProblems: detail.relatedProblems.map((problem, index) => ({
        ...problem,
        relevanceScore: relevanceScores[index],
      })),
      relatedSolutions: [
        {
          _id: "solution-0",
          statement: "対策A",
          relevanceScore: 0.42,
          isMine: true,
        },
      ],
    };

    const markdown = await renderAndCopy();

    expect(container.textContent).toContain("もっと見る");
    expect(container.textContent).toContain("コピーしました");
    // 節の中身を丸ごと比べ、関連度・仮の名前・自分の意見の印が混ざらないことも確かめる
    expect(markdown.split("## 意見一覧\n\n")[1]).toBe(`### 課題（5件）

- 課題B
- 課題E
- 課題C
- 課題D
- 課題A

### 対策（1件）

- 対策A
`);
  });

  it("「Markdownで保存」を押すと、設問の見出しを付けた名前で保存すること", () => {
    mocks.questionDetail = buildDetail(["会議が長引いて結論が出ない"]);
    act(() => {
      root.render(buildPageTree());
    });

    act(() => {
      findButton("Markdownで保存").click();
    });

    expect(mocks.saveMarkdownFile).toHaveBeenCalledWith(
      "会議の時間_意見一覧",
      expect.stringContaining("- 会議が長引いて結論が出ない")
    );
  });

  it("意見が1件も無ければ、押せないこと", () => {
    mocks.questionDetail = buildDetail([]);
    act(() => {
      root.render(buildPageTree());
    });

    expect(findButton("Markdownをコピー").disabled).toBe(true);
    expect(findButton("Markdownで保存").disabled).toBe(true);
  });

  it("文を伏せた論点では、取り下げの理由を入れ、論点の文の代わりに伏せたことを書くこと", async () => {
    // 前提: API は、伏せた論点の文・見出し・タグを返さない（Issue #596）
    mocks.questionDetail = {
      ...buildDetail(["会議が長引いて結論が出ない"]),
      question: {
        _id: QUESTION_ID,
        status: "withdrawn",
        voteCount: 0,
        withdrawal: {
          reason: "ほかの論点と内容が重なっているため",
          withdrawnAt: "2026-12-01T01:00:00.000Z",
        },
        redaction: {
          reason: "個人を特定できる内容が含まれていたため",
          redactedAt: "2026-12-02T01:00:00.000Z",
        },
      },
    };

    const markdown = await renderAndCopy();

    expect(markdown).toMatch(/^# この論点の文は、管理者が伏せました\n/);
    expect(markdown).toContain(
      "2026年12月1日に管理者が取り下げました。理由: ほかの論点と内容が重なっているため"
    );
    expect(markdown).toContain("- 会議が長引いて結論が出ない");
    act(() => {
      findButton("Markdownで保存").click();
    });
    expect(mocks.saveMarkdownFile.mock.calls[0][0]).toBe(
      "この論点の文は、管理者が伏せました_意見一覧"
    );
  });
});
