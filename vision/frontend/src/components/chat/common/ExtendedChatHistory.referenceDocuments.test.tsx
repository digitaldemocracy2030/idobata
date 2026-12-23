/**
 * ExtendedChatHistory の参考資料リンクのテスト（issue #222）
 *
 * 目的: AI の発言に出てくる参考資料名（『資料名』）が、参考資料のドロワーを開くリンクになることを検証する。
 *       - テーマの参考資料に登録された資料名の『資料名』は、ボタンになること
 *       - 「資料名」のように「」で囲まれていても、登録済みの資料名と完全一致すればボタンになること
 *       - ボタンを押すと、その資料のドロワーが開くこと
 *       - 一覧に無い資料名や、利用者の発言に出てくる資料名は、ボタンにしないこと
 *       - 参考資料の Provider の外（資料が無いチャット）では、文章のまま表示すること
 * 前提: apiClient はモックする。ドロワーは document.body に描画されるため、document.body から探す。
 */
import { ok } from "neverthrow";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getReferenceDocuments: vi.fn(),
  getReferenceDocument: vi.fn(),
}));

vi.mock("../../../services/api/apiClient", () => ({
  apiClient: {
    getReferenceDocuments: mocks.getReferenceDocuments,
    getReferenceDocument: mocks.getReferenceDocument,
  },
}));
vi.mock("../../../hooks/useMediaQuery", () => ({
  useMediaQuery: () => true,
}));

import { SystemMessage, UserMessage } from "../../../types";
import ReferenceDocumentsProvider from "../../theme/ReferenceDocumentsProvider";
import ExtendedChatHistory from "./ExtendedChatHistory";

const THEME_ID = "650000000000000000000001";

const workRules = {
  _id: "650000000000000000000101",
  fileName: "就業規則.md",
  fileType: "md" as const,
  charCount: 19,
  updatedAt: "2026-12-02T09:00:00.000Z",
  sourceGuide: {
    summary: "在宅勤務の日数と申請の方法を定めた規程です。",
    topics: ["在宅勤務の日数"],
  },
};

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

const findButton = (text: string) =>
  Array.from(document.body.querySelectorAll("button")).find(
    (button) => button.textContent === text
  );

describe("ExtendedChatHistory の参考資料リンク", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [workRules] })
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  const renderHistory = async (
    messages: (SystemMessage | UserMessage)[],
    withProvider = true
  ) => {
    const history = <ExtendedChatHistory messages={messages} />;
    act(() => {
      root.render(
        withProvider ? (
          <ReferenceDocumentsProvider themeId={THEME_ID}>
            {history}
          </ReferenceDocumentsProvider>
        ) : (
          history
        )
      );
    });
    await flush();
  };

  it("AI の発言の『就業規則.md』をボタンにし、押すとその資料のドロワーが開くこと", async () => {
    await renderHistory([
      new SystemMessage("『就業規則.md』によると、在宅勤務は週2日までです。"),
    ]);

    const button = findButton("『就業規則.md』");
    expect(button).toBeDefined();
    // 前後の文章は、そのまま残る
    expect(container.textContent).toContain(
      "によると、在宅勤務は週2日までです。"
    );

    act(() => {
      button?.click();
    });

    expect(document.body.textContent).toContain(
      "在宅勤務の日数と申請の方法を定めた規程です。"
    );
  });

  it("「就業規則.md」のように「」で囲まれた資料名もボタンにし、表示は元の括弧のままにすること", async () => {
    await renderHistory([
      new SystemMessage(
        "ご提示いただいた「就業規則.md」によると、週2日までです。"
      ),
    ]);

    const button = findButton("「就業規則.md」");
    expect(button).toBeDefined();

    act(() => {
      button?.click();
    });

    expect(document.body.textContent).toContain(
      "在宅勤務の日数と申請の方法を定めた規程です。"
    );
  });

  it("「」で囲まれていても、資料名ではない語句（「働き方」）はボタンにしないこと", async () => {
    await renderHistory([
      new SystemMessage(
        "「働き方」については「就業規則.md」を参照してください。"
      ),
    ]);

    expect(findButton("「働き方」")).toBeUndefined();
    expect(findButton("「就業規則.md」")).toBeDefined();
    expect(container.textContent).toContain("「働き方」");
  });

  it("参考資料に無い資料名と、利用者の発言の資料名は、ボタンにしないこと", async () => {
    await renderHistory([
      new SystemMessage("『存在しない資料.md』にも書かれています。"),
      new UserMessage("『就業規則.md』を読みました。"),
    ]);

    expect(container.querySelector("button")).toBeNull();
    expect(container.textContent).toContain("『存在しない資料.md』");
    expect(container.textContent).toContain("『就業規則.md』を読みました。");
  });

  it("参考資料の Provider が無いチャットでは、資料名を文章のまま表示すること", async () => {
    await renderHistory([new SystemMessage("『就業規則.md』によると…")], false);

    expect(container.querySelector("button")).toBeNull();
    expect(container.textContent).toContain("『就業規則.md』によると…");
  });
});
