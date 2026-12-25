/**
 * テーマと重要論点のページで、AI の発言の引用がボタンになることのテスト（issue #273）
 *
 * 目的: 引用のデータが、API の応答からチャットの表示まで、途中で落ちずに届くことを検証する。
 *       - 保存された会話を読み込んだとき
 *       - 参加者が発言して、AI の返事が届いたとき
 * 前提: 引用は、チャットの管理・ページ・表示部品・チャットの部品を順に通る。部品ごとのテストでは
 *       受け渡しの抜けに気づけないため、API・Socket.IO・データの取得だけをモックし、間はすべて本物を使う。
 */
import { err, ok } from "neverthrow";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  api: {} as Record<string, unknown>,
  themeDetail: {
    themeDetail: {
      theme: { _id: "theme-1", title: "子育て支援", status: "active" },
      keyQuestions: [],
      issues: [],
      solutions: [],
      withdrawnQuestions: [],
    },
    isLoading: false,
    error: null,
  },
  questionDetail: {
    questionDetail: {
      question: { _id: "question-1", questionText: "誰に届けるか？" },
      relatedProblems: [],
      relatedSolutions: [],
    },
    isLoading: false,
    error: null,
  },
  user: { user: { id: "user-1" } },
}));

vi.mock("../services/api/apiClient", () => ({ apiClient: mocks.api }));
vi.mock("../services/socket/socketClient", () => ({
  socketClient: new Proxy({}, { get: () => () => () => {} }),
}));
vi.mock("../hooks/useThemeDetail", () => ({
  useThemeDetail: () => mocks.themeDetail,
}));
vi.mock("../hooks/useQuestionDetail", () => ({
  useQuestionDetail: () => mocks.questionDetail,
}));
vi.mock("../hooks/useMediaQuery", () => ({ useMediaQuery: () => true }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => mocks.user }));

import { MockProvider } from "../contexts/MockContext";
import QuestionDetail from "./QuestionDetail";
import ThemeDetail from "./ThemeDetail";

const citation = {
  label: "資料1-段落1",
  documentId: "document-1",
  fileName: "制度要領.pdf",
  textRevision: 1,
  paragraphIndex: 0,
};
const answer = "市内在住の方が対象です[資料1-段落1]。";

describe.each([
  ["テーマ", "/themes/theme-1"],
  ["重要論点", "/themes/theme-1/questions/question-1"],
])("%sのページのチャット", (_, path) => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    const reply = async () =>
      ok({
        response: answer,
        threadId: "thread-1",
        userId: "user-1",
        referenceCitations: [citation],
      });
    Object.assign(mocks.api, {
      getReferenceDocuments: async () =>
        ok({
          documents: [
            { _id: "document-1", fileName: "制度要領.pdf", fileType: "pdf" },
          ],
        }),
      getThemeTransparency: async () =>
        err(new Error("このテストでは使わない")),
      getLikeStatus: async () => err(new Error("このテストでは使わない")),
      sendMessage: reply,
      sendQuestionMessage: reply,
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** 保存された会話を指定して、ページを描画する */
  const renderPage = async (messages: unknown[]) => {
    const thread = async () => ok({ threadId: "thread-1", messages });
    mocks.api.getThreadByUserAndTheme = thread;
    mocks.api.getThreadByUserAndQuestion = thread;
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[path]}>
          <MockProvider>
            <Routes>
              <Route path="/themes/:themeId" element={<ThemeDetail />} />
              <Route
                path="/themes/:themeId/questions/:qId"
                element={<QuestionDetail />}
              />
            </Routes>
          </MockProvider>
        </MemoryRouter>
      );
    });
  };

  const citationButtons = () =>
    Array.from(container.querySelectorAll("button")).filter(
      (button) => button.textContent === "[資料1-段落1]"
    );

  it("保存された会話の引用を、ボタンにすること", async () => {
    await renderPage([
      { role: "assistant", content: answer, referenceCitations: [citation] },
    ]);

    expect(citationButtons()).toHaveLength(1);
  });

  it("届いた返事の引用を、ボタンにすること", async () => {
    await renderPage([]);
    expect(citationButtons()).toHaveLength(0);

    const button = Array.from(container.querySelectorAll("button")).find(
      (candidate) => candidate.textContent === "テーマを変える"
    );
    await act(async () => button?.click());

    expect(citationButtons()).toHaveLength(1);
  });
});
