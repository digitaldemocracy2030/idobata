/**
 * TopPageTemplate（トップページ）のテスト
 *
 * 目的: 重要論点の「抽出意見数」が、課題と解決策の合計になることと、
 *       「注目の重要論点」の並び順が、その合計を使うことを検証する。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockProvider } from "../../contexts/MockContext";
import TopPageTemplate, { type TopPageTemplateProps } from "./TopPageTemplate";

/** 子の部品が受け取った論点の一覧 */
const received = vi.hoisted(() => ({
  featured: [] as Array<{ id: string; commentCount?: number }>,
  table: [] as Array<{ id: string; commentCount?: number }>,
}));

vi.mock("../home/FeaturedQuestionsSection", () => ({
  default: (props: { questions: typeof received.featured }) => {
    received.featured = props.questions;
    return null;
  },
}));
vi.mock("../home/QuestionsTable", () => ({
  default: (props: { questions: typeof received.table }) => {
    received.table = props.questions;
    return null;
  },
}));

const problemsOnly = {
  _id: "problems-only",
  questionText: "どうすれば会議を短くできるだろうか？",
  issueCount: 4,
  solutionCount: 0,
};
const withSolutions = {
  _id: "with-solutions",
  questionText: "どうすれば資料を事前に配れるだろうか？",
  issueCount: 3,
  solutionCount: 5,
};

describe("TopPageTemplate の抽出意見数", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
  });

  function renderTop(
    latestQuestions: TopPageTemplateProps["latestQuestions"]
  ): void {
    act(() => {
      root.render(
        <MemoryRouter>
          <MockProvider>
            <TopPageTemplate latestQuestions={latestQuestions} />
          </MockProvider>
        </MemoryRouter>
      );
    });
  }

  it("課題が3件・解決策が5件なら、8件と数えること", () => {
    renderTop([withSolutions]);

    expect(received.featured[0].commentCount).toBe(8);
    expect(received.table[0].commentCount).toBe(8);
  });

  it("「注目の重要論点」は、解決策も含めた件数の多い順に並べること", () => {
    renderTop([problemsOnly, withSolutions]);

    expect(received.featured.map((question) => question.id)).toEqual([
      "with-solutions",
      "problems-only",
    ]);
  });
});
