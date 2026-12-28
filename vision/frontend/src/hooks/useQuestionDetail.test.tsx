import { err, ok } from "neverthrow";
/**
 * useQuestionDetail のテスト
 *
 * 目的: 重要論点の詳細を取得し、課題・解決策と重要論点の紐付けが終わった通知（extraction-update）を
 *       受けたときに、ページを更新しなくても詳細を取り直すことを検証する。
 *       取り直しの間は読み込み中にしない（読み込み中の表示に切り替わると、開いているチャットが消えるため）。
 *       管理者が意見を非公開にした通知（opinions-changed。Issue #512）でも取り直し、続けて届いた通知は1回にまとめることも検証する。
 *       取得のたびに参加者の ID を渡すことも検証する（参加者自身の意見に isMine が付き、反応ボタンを隠すため。issue #177）。
 * 前提: apiClient と socketClient と userIdManager（端末に保存した参加者の ID）はモックする。
 *       フックの戻り値は、フックを呼ぶだけの小さな部品を描画して読み取る。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtractionUpdateEvent } from "../services/socket/socketClient";
import type { QuestionDetailResponse } from "./useQuestionDetail";

const mocks = vi.hoisted(() => {
  const extractionUpdateCallbacks: Array<(event: unknown) => void> = [];
  const opinionsChangedCallbacks: Array<(event: { themeId: string }) => void> =
    [];
  return {
    extractionUpdateCallbacks,
    opinionsChangedCallbacks,
    unsubscribeOpinionsChanged: vi.fn(),
    getQuestionDetails: vi.fn(),
    subscribeToTheme: vi.fn(),
    unsubscribeFromTheme: vi.fn(),
    unsubscribeExtractionUpdate: vi.fn(),
  };
});

vi.mock("../services/api/apiClient", () => ({
  apiClient: { getQuestionDetails: mocks.getQuestionDetails },
}));
vi.mock("../utils/userIdManager", () => ({
  userIdManager: { getUserId: () => "uuid-営業部の佐藤さんの端末" },
}));
vi.mock("../services/socket/socketClient", () => ({
  socketClient: {
    subscribeToTheme: mocks.subscribeToTheme,
    unsubscribeFromTheme: mocks.unsubscribeFromTheme,
    onExtractionUpdate: (callback: (event: unknown) => void) => {
      mocks.extractionUpdateCallbacks.push(callback);
      return mocks.unsubscribeExtractionUpdate;
    },
    onOpinionsChanged: (callback: (event: { themeId: string }) => void) => {
      mocks.opinionsChangedCallbacks.push(callback);
      return mocks.unsubscribeOpinionsChanged;
    },
  },
}));

import { OPINIONS_CHANGED_REFETCH_DELAY_MS } from "../lib/coalesceCalls";
import { useQuestionDetail } from "./useQuestionDetail";

type HookResult = ReturnType<typeof useQuestionDetail>;

const THEME_ID = "650000000000000000000001";
const QUESTION_ID = "650000000000000000000002";

/** 関連する課題を指定して、質問詳細の API レスポンスを作る */
function buildDetail(problemStatements: string[]): QuestionDetailResponse {
  return {
    question: {
      _id: QUESTION_ID,
      questionText: "定例会議の時間をどう短くするか",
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

/** 紐付けの完了通知を、登録済みのコールバックすべてに届ける */
function emitExtractionUpdate(event: ExtractionUpdateEvent): void {
  for (const callback of mocks.extractionUpdateCallbacks) {
    callback(event);
  }
}

/** 意見の公開状態が変わった通知を、登録済みのコールバックすべてに届ける */
function emitOpinionsChanged(themeId: string): void {
  for (const callback of mocks.opinionsChangedCallbacks) {
    callback({ themeId });
  }
}

const linkedProblemEvent = {
  type: "problem",
  data: { _id: "problem-1", statement: "資料が当日配布で議論が浅くなる" },
} as unknown as ExtractionUpdateEvent;

/** 保留中の Promise（API のモックの応答）を処理しきるまで待つ */
async function flushPromises(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("useQuestionDetail", () => {
  let container: HTMLDivElement;
  let root: Root;
  /** 最後に描画したときのフックの戻り値 */
  let latest: HookResult;

  /** フックを呼び、戻り値を latest に記録するだけの部品 */
  function HookProbe() {
    latest = useQuestionDetail(THEME_ID, QUESTION_ID);
    return null;
  }

  /** フックを描画し、初回の取得が終わるまで待つ */
  async function renderHookAndWait(): Promise<void> {
    act(() => {
      root.render(<HookProbe />);
    });
    await flushPromises();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.extractionUpdateCallbacks.length = 0;
    mocks.opinionsChangedCallbacks.length = 0;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  it("初回の取得でも取り直しでも、端末の参加者の ID を渡すこと", async () => {
    mocks.getQuestionDetails.mockResolvedValue(
      ok(buildDetail(["会議が長引いて結論が出ない"]))
    );

    await renderHookAndWait();
    act(() => {
      emitExtractionUpdate(linkedProblemEvent);
    });
    await flushPromises();

    expect(mocks.getQuestionDetails.mock.calls).toEqual([
      [QUESTION_ID, THEME_ID, "uuid-営業部の佐藤さんの端末"],
      [QUESTION_ID, THEME_ID, "uuid-営業部の佐藤さんの端末"],
    ]);
  });

  it("紐付けの完了通知を受けたら、読み込み中にせずに詳細を取り直すこと", async () => {
    mocks.getQuestionDetails
      .mockResolvedValueOnce(ok(buildDetail(["会議が長引いて結論が出ない"])))
      .mockResolvedValueOnce(
        ok(
          buildDetail([
            "会議が長引いて結論が出ない",
            "資料が当日配布で議論が浅くなる",
          ])
        )
      );

    await renderHookAndWait();
    expect(latest.isLoading).toBe(false);
    expect(latest.questionDetail?.relatedProblems).toHaveLength(1);

    act(() => emitExtractionUpdate(linkedProblemEvent));

    // 取り直しの最中も、読み込み中にはならない
    expect(latest.isLoading).toBe(false);
    await flushPromises();
    expect(latest.questionDetail?.relatedProblems).toHaveLength(2);
    expect(latest.isLoading).toBe(false);
  });

  it("通知が続けて届き、先の取り直しの応答が後から返っても、新しい詳細を残すこと", async () => {
    // 前提: 1回目の取り直しは遅く、2回目の取り直しは先に返る
    let resolveSlowRefetch: (value: unknown) => void = () => {};
    const slowRefetch = new Promise((resolve) => {
      resolveSlowRefetch = resolve;
    });
    mocks.getQuestionDetails
      .mockResolvedValueOnce(ok(buildDetail(["会議が長引いて結論が出ない"])))
      .mockReturnValueOnce(slowRefetch)
      .mockResolvedValueOnce(
        ok(
          buildDetail([
            "会議が長引いて結論が出ない",
            "資料が当日配布で議論が浅くなる",
            "議事録が共有されず欠席者が決定事項を知らない",
          ])
        )
      );
    await renderHookAndWait();

    act(() => emitExtractionUpdate(linkedProblemEvent));
    act(() => emitExtractionUpdate(linkedProblemEvent));
    await flushPromises();
    expect(latest.questionDetail?.relatedProblems).toHaveLength(3);

    // 1回目の取り直しの古い応答が、後から返ってくる
    resolveSlowRefetch(
      ok(
        buildDetail([
          "会議が長引いて結論が出ない",
          "資料が当日配布で議論が浅くなる",
        ])
      )
    );
    await flushPromises();

    expect(latest.questionDetail?.relatedProblems).toHaveLength(3);
  });

  it("初回の読み込み中に通知が届き、取り直しが失敗したら、読み込み中のままにせずエラーにすること", async () => {
    // 前提: 初回の取得は遅く、その間に届いた通知による取り直しは失敗する
    let resolveSlowInitial: (value: unknown) => void = () => {};
    const slowInitial = new Promise((resolve) => {
      resolveSlowInitial = resolve;
    });
    mocks.getQuestionDetails
      .mockReturnValueOnce(slowInitial)
      .mockResolvedValueOnce(err(new Error("サーバーに接続できません")));

    act(() => {
      root.render(<HookProbe />);
    });
    act(() => emitExtractionUpdate(linkedProblemEvent));
    resolveSlowInitial(ok(buildDetail(["会議が長引いて結論が出ない"])));
    await flushPromises();

    expect(latest.isLoading).toBe(false);
    expect(latest.error).not.toBeNull();
  });

  it("テーマのルームを購読し、アンマウント時に購読をやめること", async () => {
    mocks.getQuestionDetails.mockResolvedValue(ok(buildDetail([])));

    await renderHookAndWait();
    expect(mocks.subscribeToTheme).toHaveBeenCalledWith(THEME_ID);

    act(() => {
      root.render(null);
    });

    expect(mocks.unsubscribeExtractionUpdate).toHaveBeenCalled();
    expect(mocks.unsubscribeOpinionsChanged).toHaveBeenCalled();
    expect(mocks.unsubscribeFromTheme).toHaveBeenCalledWith(THEME_ID);
  });

  it("意見が非公開になった通知が続けて届いたら、読み込み中にせず、1回だけ取り直すこと（Issue #512）", async () => {
    mocks.getQuestionDetails
      .mockResolvedValueOnce(ok(buildDetail(["会議が長引いて結論が出ない"])))
      .mockResolvedValue(ok(buildDetail([])));
    await renderHookAndWait();
    vi.useFakeTimers();

    act(() => {
      emitOpinionsChanged(THEME_ID);
      emitOpinionsChanged(THEME_ID);
      emitOpinionsChanged(THEME_ID);
    });
    await act(() =>
      vi.advanceTimersByTimeAsync(OPINIONS_CHANGED_REFETCH_DELAY_MS)
    );

    expect(mocks.getQuestionDetails).toHaveBeenCalledTimes(2);
    expect(latest.questionDetail?.relatedProblems).toEqual([]);
    expect(latest.isLoading).toBe(false);
  });

  it("別のテーマの通知と、画面を離れた後の予約では、取り直さないこと（Issue #512）", async () => {
    mocks.getQuestionDetails.mockResolvedValue(ok(buildDetail([])));
    await renderHookAndWait();
    vi.useFakeTimers();

    act(() => emitOpinionsChanged("650000000000000000000009"));
    await vi.advanceTimersByTimeAsync(OPINIONS_CHANGED_REFETCH_DELAY_MS);
    act(() => emitOpinionsChanged(THEME_ID));
    act(() => {
      root.render(null);
    });
    await vi.advanceTimersByTimeAsync(OPINIONS_CHANGED_REFETCH_DELAY_MS);

    expect(mocks.getQuestionDetails).toHaveBeenCalledTimes(1);
  });
});
