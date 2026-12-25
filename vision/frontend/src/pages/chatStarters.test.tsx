/**
 * テーマと重要論点のページで、会話の始め方の案内を出すことのテスト（issue #204）
 *
 * 目的: 参加者がまだ発言していないときだけ、チャットに案内と、押すとその文を送るボタンを出すことを検証する。
 *       - 保存された会話の読み込みが終わるまでは出さない。読み込みに失敗したら出す
 *       - 一度でも発言していたら出さない。発言したら消える
 *       - 募集を終えたテーマ・取り下げた論点では出さない
 * 前提: 出すかどうかは、チャットの管理・ページ・表示部品・チャットの部品を通って決まるため、
 *       API・Socket.IO・データの取得だけをモックし、間はすべて本物を使う。
 *       PC とスマートフォンは描画が分かれているため、幅の判定（useMediaQuery）を切り替えて両方を確かめる。
 */
import { err, ok } from "neverthrow";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  api: {} as Record<string, unknown>,
  isDesktop: true,
  themeDetail: {} as Record<string, unknown>,
  questionDetail: {} as Record<string, unknown>,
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
vi.mock("../hooks/useMediaQuery", () => ({
  useMediaQuery: () => mocks.isDesktop,
}));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => mocks.user }));

import { MockProvider } from "../contexts/MockContext";
import QuestionDetail from "./QuestionDetail";
import ThemeDetail from "./ThemeDetail";

const GUIDE =
  "思いついたことを、そのまま書いて大丈夫です。迷ったら、下から選んでください。";
const STARTERS = [
  "何から話せばいいか教えて",
  "困っていることを話したい",
  "アイデアを話したい",
];
const THEME_PATH = "/themes/theme-1";
const QUESTION_PATH = "/themes/theme-1/questions/question-1";

const buildThemeDetail = (status: string) => ({
  themeDetail: {
    theme: { _id: "theme-1", title: "子育て支援", status },
    keyQuestions: [],
    issues: [],
    solutions: [],
    withdrawnQuestions: [],
  },
  isLoading: false,
  error: null,
});

let container: HTMLDivElement;
let root: Root;
const sendTheme = vi.fn();
const sendQuestion = vi.fn();

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  mocks.isDesktop = true;
  mocks.themeDetail = buildThemeDetail("active");
  mocks.questionDetail = {
    questionDetail: {
      question: { _id: "question-1", questionText: "誰に届けるか？" },
      relatedProblems: [],
      relatedSolutions: [],
    },
    isLoading: false,
    error: null,
  };
  const reply = ok({
    response: "どんなことでもどうぞ。",
    threadId: "thread-1",
    userId: "user-1",
  });
  sendTheme.mockReset().mockResolvedValue(reply);
  sendQuestion.mockReset().mockResolvedValue(reply);
  const unused = async () => err(new Error("このテストでは使わない"));
  Object.assign(mocks.api, {
    getReferenceDocuments: async () => ok({ documents: [] }),
    getThemeTransparency: unused,
    getLikeStatus: unused,
    sendMessage: sendTheme,
    sendQuestionMessage: sendQuestion,
    startQuestionChatFromOpinion: async () => reply,
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  vi.unstubAllGlobals();
  act(() => root.unmount());
  container.remove();
});

const buildPage = (path: string, state?: unknown) => (
  <MemoryRouter initialEntries={[{ pathname: path, state }]}>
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

/** 保存された会話の取得の結果を指定して、ページを描画する */
const renderPage = async (
  path: string,
  history: Promise<unknown>,
  state?: unknown
) => {
  mocks.api.getThreadByUserAndTheme = () => history;
  mocks.api.getThreadByUserAndQuestion = () => history;
  await act(async () => root.render(buildPage(path, state)));
};

const savedMessages = async (messages: unknown[]) =>
  ok({
    threadId: messages.length > 0 ? "thread-1" : null,
    themeId: "theme-1",
    messages,
  });

// スマートフォン幅のチャットは body の直下に描画されるため、document 全体から探す
const findButton = (label: string) =>
  Array.from(document.querySelectorAll("button")).find(
    (button) =>
      button.textContent === label ||
      button.getAttribute("aria-label") === label
  );
const shownStarters = () => STARTERS.filter((label) => findButton(label));
const isGuideShown = () => document.body.textContent?.includes(GUIDE) ?? false;
const expectHidden = () => {
  expect(isGuideShown()).toBe(false);
  expect(shownStarters()).toEqual([]);
};
const expectShown = () => {
  expect(isGuideShown()).toBe(true);
  expect(shownStarters()).toEqual(STARTERS);
};

describe.each([
  ["テーマ", THEME_PATH, sendTheme],
  ["重要論点", QUESTION_PATH, sendQuestion],
])("%sのページのチャット", (_, path, send) => {
  it("保存された会話の読み込みが終わってから、案内とボタンを出すこと", async () => {
    let finishLoading: (value: unknown) => void = () => {};
    await renderPage(
      path,
      new Promise((resolve) => {
        finishLoading = resolve;
      })
    );
    expectHidden();

    const result = await savedMessages([]);
    await act(async () => finishLoading(result));

    expectShown();
  });

  it("ボタンを押すと、その文を1回だけ送り、案内が消えること", async () => {
    await renderPage(path, savedMessages([]));
    const starter = findButton(STARTERS[1]);

    await act(async () => starter?.click());
    await act(async () => starter?.click());

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]).toContain(STARTERS[1]);
    expectHidden();
  });

  it("参加者の発言が保存されていれば、出さないこと", async () => {
    await renderPage(
      path,
      savedMessages([
        { role: "user", content: "送迎が足りません" },
        { role: "assistant", content: "どの時間帯ですか？" },
      ])
    );

    expect(document.body.textContent).toContain("送迎が足りません");
    expectHidden();
  });

  it("保存された会話の取得に失敗しても、ボタンから会話を始められること", async () => {
    await renderPage(path, Promise.resolve(err(new Error("通信エラー"))));
    expectShown();

    await act(async () => findButton(STARTERS[0])?.click());

    expect(send).toHaveBeenCalledTimes(1);
    expectHidden();
  });

  it("募集を終えたテーマでは、出さないこと", async () => {
    mocks.themeDetail = buildThemeDetail("closed");
    await renderPage(path, savedMessages([]));

    expect(document.body.textContent).toContain("無効化されています");
    expectHidden();
  });

  it("スマートフォン幅でも、チャットを開くと案内を出し、押すと送ること", async () => {
    mocks.isDesktop = false;
    await renderPage(path, savedMessages([]));
    expectHidden();

    await act(async () => findButton("AIと対話を開始する")?.click());
    expectShown();

    await act(async () => findButton(STARTERS[2])?.click());

    expect(send).toHaveBeenCalledTimes(1);
    expectHidden();
  });
});

describe("重要論点のページだけの条件", () => {
  it("テーマの募集が終わっているか分かるまで、出さないこと", async () => {
    mocks.themeDetail = { themeDetail: null, isLoading: true, error: null };
    await renderPage(QUESTION_PATH, savedMessages([]));

    expectHidden();
  });

  it("取り下げた論点では、出さないこと", async () => {
    mocks.questionDetail = {
      questionDetail: {
        question: {
          _id: "question-1",
          questionText: "誰に届けるか？",
          status: "withdrawn",
          withdrawal: {
            reason: "内容が重なっているため",
            withdrawnAt: "2026-12-01T01:00:00.000Z",
          },
        },
        relatedProblems: [],
        relatedSolutions: [],
      },
      isLoading: false,
      error: null,
    };
    await renderPage(QUESTION_PATH, savedMessages([]));

    expectHidden();
  });

  it("ほかの人の意見を起点に始めたときは、テーマの取得が遅れても、一瞬も出さないこと", async () => {
    const state = {
      opinionStart: {
        origin: { type: "problem", id: "problem-1", reaction: "agree" },
        opinionText: "送迎が足りない",
      },
    };
    mocks.themeDetail = { themeDetail: null, isLoading: true, error: null };
    await renderPage(QUESTION_PATH, savedMessages([]), state);

    // 描画されてすぐ消えた案内も見つけるため、途中で足された要素を記録する
    const addedTexts: (string | null)[] = [];
    const collect = (records: MutationRecord[]) => {
      for (const record of records) {
        for (const node of record.addedNodes) addedTexts.push(node.textContent);
      }
    };
    const observer = new MutationObserver(collect);
    observer.observe(document.body, { childList: true, subtree: true });

    // act は更新をまとめずに流し切り、画面には出ない途中の状態まで描画するため、ここでは使わない
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    mocks.themeDetail = buildThemeDetail("active");
    root.render(buildPage(QUESTION_PATH, state));
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("どんなことでもどうぞ。")
    );
    collect(observer.takeRecords());
    observer.disconnect();

    expect(document.body.textContent).toContain("私もそう思う");
    expect(addedTexts.filter((text) => text?.includes(GUIDE))).toEqual([]);
    expectHidden();
  });
});
