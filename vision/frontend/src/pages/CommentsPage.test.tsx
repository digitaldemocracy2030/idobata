/**
 * CommentsPage（論点のコメント一覧）のテスト
 *
 * 目的: 管理者が文を伏せた論点（Issue #596）では API が論点の文を返さない。それでもページが落ちず、
 *       パンくずに伏せたことを出し、関連する意見を読めることを検証する。
 *       また、取り下げた論点では会話を始められないため、反応のボタンを出さないことを検証する。
 * 前提: 詳細とテーマの取得はモックする。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MockProvider } from "../contexts/MockContext";
import CommentsPage from "./CommentsPage";

const mocks = vi.hoisted(() => ({ question: {} as object }));

vi.mock("../hooks/useQuestionDetail", () => ({
  useQuestionDetail: () => ({
    questionDetail: {
      question: mocks.question,
      relatedProblems: [
        {
          _id: "problem-1",
          statement: "会議が長引いて結論が出ない",
          relevanceScore: 0.9,
        },
      ],
      relatedSolutions: [
        {
          _id: "solution-1",
          statement: "議題ごとに時間を決める",
          relevanceScore: 0.8,
        },
      ],
    },
    isLoading: false,
    error: null,
  }),
}));
vi.mock("../hooks/useThemeDetail", () => ({
  useThemeDetail: () => ({
    themeDetail: { theme: { title: "定例会議の在り方", status: "active" } },
  }),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  // jsdom には matchMedia がないため、パンくずを出す広い画面として固定する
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

/** 論点を指定して描画し、パンくずの文を返す */
const renderBreadcrumb = (question: object) => {
  mocks.question = question;
  act(() => {
    root.render(
      <MemoryRouter initialEntries={["/themes/t1/questions/q1/comments"]}>
        <MockProvider>
          <Routes>
            <Route
              path="/themes/:themeId/questions/:qId/comments"
              element={<CommentsPage />}
            />
          </Routes>
        </MockProvider>
      </MemoryRouter>
    );
  });
  return container.querySelector("nav")?.textContent;
};

it("公開中の論点では、パンくずに論点の文を出すこと", () => {
  expect(
    renderBreadcrumb({ questionText: "定例会議の時間をどう短くするか" })
  ).toContain("定例会議の時間をどう短くするか");
});

it("文を伏せた論点では、パンくずに伏せたことを出し、意見は読めること", () => {
  expect(
    renderBreadcrumb({
      status: "withdrawn",
      redaction: {
        reason: "個人を特定できる内容が含まれていたため",
        redactedAt: "2026-12-02T01:00:00.000Z",
      },
    })
  ).toContain("この論点の文は、管理者が伏せました");
  expect(container.textContent).toContain("会議が長引いて結論が出ない");
});

/** 課題点・解決策のタブごとに、反応のボタンの数を数える */
const countReactionButtons = () =>
  ["課題点", "解決策"].map((tabLabel) => {
    const buttons = () => [...container.querySelectorAll("button")];
    act(() => {
      buttons()
        .find((button) => button.textContent?.startsWith(tabLabel))
        ?.click();
    });
    return buttons().filter((button) =>
      button.textContent?.includes("私もそう思う")
    ).length;
  });

it("公開中の論点では、課題点と解決策に反応のボタンを出すこと", () => {
  renderBreadcrumb({ questionText: "定例会議の時間をどう短くするか" });
  expect(countReactionButtons()).toEqual([1, 1]);
});

it("取り下げた論点では、反応のボタンを出さず、意見は読めること", () => {
  renderBreadcrumb({
    questionText: "定例会議の時間をどう短くするか",
    status: "withdrawn",
    withdrawal: {
      reason: "内容を見直すため",
      withdrawnAt: "2026-12-01T01:00:00.000Z",
    },
  });
  expect(container.textContent).toContain("会議が長引いて結論が出ない");
  expect(countReactionButtons()).toEqual([0, 0]);
  expect(container.textContent).toContain("議題ごとに時間を決める");
});
