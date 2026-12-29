/**
 * ThemeDetail（テーマ詳細ページ）の「寄せられた意見」のテスト（issue #177）
 *
 * 目的: 参加者自身の意見（isMine）を、表示部品（ThemeDetailTemplate）へ正しく渡すことを検証する。
 *       表示部品は isMine の意見に「私もそう思う」等の反応ボタンを出さない。
 *       - API が返した課題・解決策の isMine をそのまま渡す
 *       - Socket.IO で届いた新しい抽出は、スレッドのルーム（room: "thread"）から届いたものだけを自分の意見とする
 *         （スレッドのルームは、スレッドの持ち主だけが購読できるため）
 *       - 「その他の意見」の要約を、グループの ID とともに表示部品へ渡す（要約を起点に対話を始めるため）
 *       - 管理者が取り下げた論点（issue #272）を、表示部品へそのまま渡す
 *       - 管理者が意見を非公開にした通知（Issue #512）で詳細を取り直し、非公開になった意見を一覧から消す
 * 前提: テーマの取得・認証・チャットの管理・Socket.IO はモックする。
 *       表示部品は、受け取った課題・解決策を記録するだけの部品に置き換える。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Opinion = { id: string; text: string; isMine?: boolean };

const mocks = vi.hoisted(() => ({
  newExtractionCallbacks: [] as Array<(event: unknown) => void>,
  opinionsChangedCallbacks: [] as Array<(event: { themeId: string }) => void>,
  refetch: vi.fn(),
  /** 表示部品が最後に受け取った、非公開にした意見の件数 */
  renderedHiddenOpinions: undefined as unknown,
  /** 表示部品が最後に受け取ったテーマ */
  renderedTheme: undefined as unknown,
  /** 表示部品が最後に受け取った、管理者が確かめてから載せるテーマか */
  isReviewedBeforePublication: undefined as boolean | undefined,
  /** 表示部品が最後に受け取った課題 */
  renderedIssues: [] as Opinion[],
  /** 表示部品が最後に受け取った「その他の意見」のグループ */
  renderedOtherOpinionGroups: [] as unknown[],
  /** 表示部品が最後に受け取った、取り下げた論点 */
  renderedWithdrawnQuestions: [] as unknown[],
  themeDetailResult: {
    themeDetail: {
      theme: {
        _id: "650000000000000000000001",
        title: "お菓子の好み",
        status: "closed",
        resultUsage: "売店の担当が、仕入れを決める材料にします。",
        resultUsageUpdatedAt: "2026-12-01T01:00:00.000Z",
        hostReply: "小容量の商品を 3 つ増やします。",
        hostReplyUpdatedAt: "2026-12-20T01:00:00.000Z",
      },
      keyQuestions: [],
      // 前提: 1件目は参加者自身の課題、2件目は他の参加者の課題
      issues: [
        {
          _id: "650000000000000000000201",
          statement: "チョコレートの量が年々減っている気がする。",
          isMine: true,
        },
        {
          _id: "650000000000000000000202",
          statement: "菓子類の価格が高いと、日常的な購買をためらってしまう。",
          isMine: false,
        },
      ],
      solutions: [],
      withdrawnQuestions: [
        {
          _id: "650000000000000000000104",
          tagLine: "チョコレートの値上げ",
          questionText: "チョコレートの値上げを受け入れるべきだろうか？",
          withdrawal: {
            reason: "ほかの論点と内容が重なっているため",
            withdrawnAt: "2026-12-01T01:00:00.000Z",
          },
        },
      ],
      otherOpinions: {
        createdAt: "2026-11-10T00:00:00.000Z",
        groups: [
          {
            _id: "650000000000000000000311",
            summary: "在宅勤務の日は成果を伝えにくいという意見があります。",
          },
        ],
      },
    },
    isLoading: false,
    error: null,
  },
}));

// 実際のフックと同じく、描画のたびに同じオブジェクトを返す（新しいオブジェクトを返すと、ページの effect が描画を繰り返す）
vi.mock("../hooks/useThemeDetail", () => ({
  useThemeDetail: () => ({
    ...mocks.themeDetailResult,
    refetch: mocks.refetch,
  }),
}));
vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "uuid-営業部の佐藤さんの端末" } }),
}));
vi.mock("../services/chatManagers/ThemeDetailChatManager", () => ({
  ThemeDetailChatManager: class {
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
vi.mock("../components/theme/ThemeDetailTemplate", () => ({
  default: (props: {
    theme: unknown;
    issues: Opinion[];
    otherOpinionGroups?: unknown[];
    withdrawnQuestions?: unknown[];
    hiddenOpinions?: unknown;
    isReviewedBeforePublication?: boolean;
  }) => {
    mocks.renderedTheme = props.theme;
    mocks.isReviewedBeforePublication = props.isReviewedBeforePublication;
    mocks.renderedIssues = props.issues;
    mocks.renderedOtherOpinionGroups = props.otherOpinionGroups ?? [];
    mocks.renderedWithdrawnQuestions = props.withdrawnQuestions ?? [];
    mocks.renderedHiddenOpinions = props.hiddenOpinions;
    return null;
  },
}));

import { MockProvider } from "../contexts/MockContext";
import { OPINIONS_CHANGED_REFETCH_DELAY_MS } from "../lib/coalesceCalls";
import ThemeDetail from "./ThemeDetail";

/** Socket.IO の新しい抽出の通知を、ページの購読に届ける */
function emitNewExtraction(event: unknown): void {
  act(() => {
    for (const callback of mocks.newExtractionCallbacks) {
      callback(event);
    }
  });
}

/** 表示部品が受け取った課題の、文と isMine の組 */
function renderedIssueFlags() {
  return mocks.renderedIssues.map((issue) => [issue.text, issue.isMine]);
}

describe("ThemeDetail の寄せられた意見", () => {
  let container: HTMLDivElement;
  let root: Root;

  /** ページを描画する（2回目以降の呼び出しは、同じ root での再描画になる） */
  const renderPage = () => {
    act(() => {
      root.render(
        <MemoryRouter initialEntries={["/themes/650000000000000000000001"]}>
          <MockProvider>
            <Routes>
              <Route path="/themes/:themeId" element={<ThemeDetail />} />
            </Routes>
          </MockProvider>
        </MemoryRouter>
      );
    });
  };

  beforeEach(() => {
    mocks.newExtractionCallbacks.length = 0;
    mocks.renderedIssues = [];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.opinionsChangedCallbacks.length = 0;
    mocks.refetch.mockReset();
    renderPage();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("API が返した課題の isMine を、表示部品へそのまま渡すこと", () => {
    expect(renderedIssueFlags()).toEqual([
      ["チョコレートの量が年々減っている気がする。", true],
      ["菓子類の価格が高いと、日常的な購買をためらってしまう。", false],
    ]);
  });

  it("自分のスレッドのルームから届いた新しい課題は、自分の意見として渡すこと", () => {
    emitNewExtraction({
      type: "problem",
      data: {
        _id: "650000000000000000000203",
        statement: "季節限定の味をもっと増やしてほしい。",
      },
      room: "thread",
    });

    expect(renderedIssueFlags()[0]).toEqual([
      "季節限定の味をもっと増やしてほしい。",
      true,
    ]);
  });

  it("テーマのルームから届いた新しい課題は、他の参加者の意見として渡すこと", () => {
    emitNewExtraction({
      type: "problem",
      data: {
        _id: "650000000000000000000204",
        statement: "個包装のごみが多いのが気になる。",
      },
      room: "theme",
    });

    expect(renderedIssueFlags()[0]).toEqual([
      "個包装のごみが多いのが気になる。",
      false,
    ]);
  });

  it("管理者の確認を待つ意見は、本人の画面の一覧にも足さないこと（Issue #512）", () => {
    emitNewExtraction({
      type: "problem",
      data: {
        _id: "650000000000000000000206",
        statement: "まだ確かめられていない意見。",
      },
      room: "thread",
      awaitingReview: true,
    });

    expect(renderedIssueFlags()).toHaveLength(2);
  });

  it("管理者が確かめてから載せるテーマかを、表示部品へ渡すこと（Issue #512）", () => {
    expect(mocks.isReviewedBeforePublication).toBe(false);

    const originalResult = mocks.themeDetailResult;
    const { themeDetail } = originalResult;
    mocks.themeDetailResult = {
      ...originalResult,
      themeDetail: {
        ...themeDetail,
        theme: { ...themeDetail.theme, opinionPublicationMode: "after_review" },
      } as typeof themeDetail,
    };
    renderPage();
    mocks.themeDetailResult = originalResult;

    expect(mocks.isReviewedBeforePublication).toBe(true);
  });

  it("「その他の意見」の要約を、グループの ID とともに表示部品へ渡すこと", () => {
    expect(mocks.renderedOtherOpinionGroups).toEqual([
      {
        id: "650000000000000000000311",
        summary: "在宅勤務の日は成果を伝えにくいという意見があります。",
      },
    ]);
  });

  it("結果の使い道と主催者からの返事（Issue #638）を、表示部品へそのまま渡すこと", () => {
    expect(mocks.renderedTheme).toMatchObject({
      status: "closed",
      resultUsage: "売店の担当が、仕入れを決める材料にします。",
      resultUsageUpdatedAt: "2026-12-01T01:00:00.000Z",
      hostReply: "小容量の商品を 3 つ増やします。",
      hostReplyUpdatedAt: "2026-12-20T01:00:00.000Z",
    });
  });

  it("管理者が取り下げた論点（issue #272）を、表示部品へそのまま渡すこと", () => {
    expect(mocks.renderedWithdrawnQuestions).toEqual([
      {
        _id: "650000000000000000000104",
        tagLine: "チョコレートの値上げ",
        questionText: "チョコレートの値上げを受け入れるべきだろうか？",
        withdrawal: {
          reason: "ほかの論点と内容が重なっているため",
          withdrawnAt: "2026-12-01T01:00:00.000Z",
        },
      },
    ]);
  });

  describe("管理者が意見を非公開にしたとき（Issue #512）", () => {
    const originalResult = mocks.themeDetailResult;

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      mocks.themeDetailResult = originalResult;
    });

    /** 意見の公開状態が変わった通知を、ページの購読に届ける */
    const emitOpinionsChanged = (themeId: string) => {
      act(() => {
        for (const callback of mocks.opinionsChangedCallbacks) {
          callback({ themeId });
        }
      });
    };

    /** 取り直した詳細が届いたことにする。1件目の課題は非公開になった */
    const receiveRefetchedDetail = () => {
      const { themeDetail } = originalResult;
      mocks.themeDetailResult = {
        ...originalResult,
        themeDetail: {
          ...themeDetail,
          issues: themeDetail.issues.slice(1),
          hiddenOpinions: {
            total: 1,
            byReason: {
              personal_info: 1,
              defamation: 0,
              author_request: 0,
              other: 0,
            },
          },
        } as typeof themeDetail,
      };
      renderPage();
    };

    const newIssue = (id: string, statement: string) => ({
      type: "problem",
      data: { _id: id, statement },
      room: "theme",
    });

    it("通知が続けて届いても、詳細を1回だけ取り直すこと。別のテーマの通知では取り直さないこと", () => {
      emitOpinionsChanged("650000000000000000000009");
      vi.advanceTimersByTime(OPINIONS_CHANGED_REFETCH_DELAY_MS);
      expect(mocks.refetch).not.toHaveBeenCalled();

      emitOpinionsChanged("650000000000000000000001");
      emitOpinionsChanged("650000000000000000000001");
      vi.advanceTimersByTime(OPINIONS_CHANGED_REFETCH_DELAY_MS);
      expect(mocks.refetch).toHaveBeenCalledTimes(1);
    });

    it("取り直した詳細に無い意見を一覧から消し、件数を渡すこと。Socket.IO で届いた意見も消すこと", () => {
      emitNewExtraction(
        newIssue("650000000000000000000204", "個包装のごみが多い。")
      );
      expect(renderedIssueFlags()).toHaveLength(3);

      emitOpinionsChanged("650000000000000000000001");
      receiveRefetchedDetail();

      expect(renderedIssueFlags()).toEqual([
        ["菓子類の価格が高いと、日常的な購買をためらってしまう。", false],
      ]);
      expect(mocks.renderedHiddenOpinions).toMatchObject({ total: 1 });
    });

    it("取り直しの最中に届いた新しい意見は、取り直した詳細に無くても残すこと", () => {
      emitOpinionsChanged("650000000000000000000001");
      emitNewExtraction(
        newIssue("650000000000000000000205", "量り売りがあると嬉しい。")
      );
      receiveRefetchedDetail();

      expect(renderedIssueFlags()).toEqual([
        ["量り売りがあると嬉しい。", false],
        ["菓子類の価格が高いと、日常的な購買をためらってしまう。", false],
      ]);
    });
  });
});
