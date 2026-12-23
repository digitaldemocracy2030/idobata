/**
 * ExtendedChatHistory の引用（[資料N-段落M]）のテスト（issue #273）
 *
 * 目的: 資料を検索して答えた AI の発言の引用が、引用した段落を開くボタンになることを検証する。
 *       - 発言に付いた引用のラベルはボタンになり、押すと資料の全文が開いて、引用した段落が強調されること
 *       - 引用の後に資料の本文が編集されていたら、段落を強調せず、そのことを知らせること
 *       - 発言に付いていないラベル（AI の書き損じ）や、削除済みの資料を指す引用は、文章のまま表示すること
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

import { type ReferenceCitation, SystemMessage } from "../../../types";
import ReferenceDocumentsProvider from "../../theme/ReferenceDocumentsProvider";
import ExtendedChatHistory from "./ExtendedChatHistory";

const THEME_ID = "650000000000000000000001";

/** テーマの参考資料（子育て支援金の制度要領）。本文は2回編集されている */
const guideline = {
  _id: "650000000000000000000101",
  fileName: "制度要領.pdf",
  fileType: "pdf" as const,
  charCount: 60,
  updatedAt: "2026-12-02T09:00:00.000Z",
  sourceGuide: null,
};

const guidelineParagraphs = [
  "第1条 この要領は子育て支援金の支給について定める。",
  "第2条 支給の対象は市内在住の方とする。",
  "第3条 申請は郵送でも受け付ける。",
];

const guidelineDetail = {
  ...guideline,
  text: guidelineParagraphs.join("\n"),
  textRevision: 2,
  paragraphs: guidelineParagraphs,
};

/** 制度要領の段落1（第2条）を、本文の版2で引用した */
const citationOfEligibility: ReferenceCitation = {
  label: "資料1-段落1",
  documentId: guideline._id,
  fileName: "制度要領.pdf",
  textRevision: 2,
  paragraphIndex: 1,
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

/** ドロワーの全文で強調されている段落 */
const highlightedParagraphs = () =>
  Array.from(document.body.querySelectorAll('[aria-current="true"]'));

/** 指定した要素が scrollIntoView でスクロールされたか（チャットの末尾へのスクロールと区別するため、呼ばれた要素で判定する） */
const wasScrolledIntoView = (element: Element) =>
  vi.mocked(Element.prototype.scrollIntoView).mock.contexts.includes(element);

describe("ExtendedChatHistory の引用", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [guideline] })
    );
    mocks.getReferenceDocument.mockResolvedValue(ok(guidelineDetail));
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

  const renderHistory = async (messages: SystemMessage[]) => {
    act(() => {
      root.render(
        <ReferenceDocumentsProvider themeId={THEME_ID}>
          <ExtendedChatHistory messages={messages} />
        </ReferenceDocumentsProvider>
      );
    });
    await flush();
  };

  /** 引用のボタンを押し、本文の取得を待つ */
  const clickCitation = async (label: string) => {
    const button = findButton(label);
    expect(button).toBeDefined();
    await act(async () => {
      button?.click();
    });
    await flush();
  };

  it("引用のラベルをボタンにし、押すと資料の全文を開いて、引用した段落を強調すること", async () => {
    // 準備: 制度要領の第2条を引用した AI の発言
    await renderHistory([
      new SystemMessage(
        "市内在住の方が対象です[資料1-段落1]。",
        new Date(),
        false,
        undefined,
        [citationOfEligibility]
      ),
    ]);

    // 実行
    await clickCitation("[資料1-段落1]");

    // 検証: 引用した資料の本文を取得し、第2条だけを強調して、その位置までスクロールする
    expect(mocks.getReferenceDocument).toHaveBeenCalledWith(
      THEME_ID,
      guideline._id
    );
    expect(document.body.textContent).toContain(guidelineParagraphs[0]);
    expect(highlightedParagraphs().map((p) => p.textContent)).toEqual([
      guidelineParagraphs[1],
    ]);
    expect(wasScrolledIntoView(highlightedParagraphs()[0])).toBe(true);
    // 前後の文章は、そのまま残る
    expect(container.textContent).toContain("市内在住の方が対象です");
  });

  it("引用の後に資料の本文が編集されていたら、段落を強調せず、そのことを知らせること", async () => {
    // 準備: 本文の版1のときに引用した（今の版は2）
    await renderHistory([
      new SystemMessage(
        "市内在住の方が対象です[資料1-段落1]。",
        new Date(),
        false,
        undefined,
        [{ ...citationOfEligibility, textRevision: 1 }]
      ),
    ]);

    // 実行
    await clickCitation("[資料1-段落1]");

    // 検証
    expect(document.body.textContent).toContain(guidelineParagraphs[1]);
    expect(highlightedParagraphs()).toHaveLength(0);
    expect(document.body.textContent).toContain(
      "この回答の後に資料が更新されたため、引用した箇所を示せません。"
    );
  });

  it("発言に付いていないラベルと、削除済みの資料を指す引用は、ボタンにしないこと", async () => {
    // 準備: 段落5のラベルは発言の引用に無い。申請の手引きはテーマから削除済み
    await renderHistory([
      new SystemMessage(
        "対象は市内在住の方です[資料1-段落5]。郵送でも申請できます[資料2-段落0]。",
        new Date(),
        false,
        undefined,
        [
          {
            label: "資料2-段落0",
            documentId: "650000000000000000000199",
            fileName: "削除した申請の手引き.pdf",
            textRevision: 0,
            paragraphIndex: 0,
          },
        ]
      ),
    ]);

    expect(container.querySelector("button")).toBeNull();
    expect(container.textContent).toContain(
      "対象は市内在住の方です[資料1-段落5]。郵送でも申請できます[資料2-段落0]。"
    );
  });

  it("文中の「」の中にある引用のラベルも、ボタンにすること", async () => {
    // 準備: 資料名ではない「」の中に、引用のラベルがある
    await renderHistory([
      new SystemMessage(
        "要領には「市内在住の方が対象です[資料1-段落1]」とあります。",
        new Date(),
        false,
        undefined,
        [citationOfEligibility]
      ),
    ]);

    // 検証: ラベルはボタンになり、前後の文章はそのまま残る
    expect(findButton("[資料1-段落1]")).toBeDefined();
    expect(container.textContent).toBe(
      "要領には「市内在住の方が対象です[資料1-段落1]」とあります。"
    );
  });

  it("本文の読み込み中にソースガイドへ切り替えてから全文に戻っても、引用した段落までスクロールすること", async () => {
    // 準備: 本文の取得を待たせる
    let resolveDetail: (value: unknown) => void = () => {};
    mocks.getReferenceDocument.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDetail = resolve;
      })
    );
    await renderHistory([
      new SystemMessage(
        "市内在住の方が対象です[資料1-段落1]。",
        new Date(),
        false,
        undefined,
        [citationOfEligibility]
      ),
    ]);
    await clickCitation("[資料1-段落1]");

    // 実行: 読み込み中にソースガイドへ切り替え、本文が届いてから全文に戻る
    act(() => {
      findButton("ソースガイド")?.click();
    });
    await act(async () => {
      resolveDetail(ok(guidelineDetail));
    });
    await flush();
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    await act(async () => {
      findButton("全文")?.click();
    });
    await flush();

    // 検証
    expect(highlightedParagraphs()).toHaveLength(1);
    expect(wasScrolledIntoView(highlightedParagraphs()[0])).toBe(true);
  });

  it("同じ資料を開き直したとき、前に開いたときの遅れた応答を表示しないこと", async () => {
    // 準備: 1回目の取得は遅れて、編集前（版1）の本文を返す。2回目はすぐに今の本文（版2）を返す
    let resolveFirst: (value: unknown) => void = () => {};
    mocks.getReferenceDocument
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
      )
      .mockResolvedValueOnce(ok(guidelineDetail));
    await renderHistory([
      new SystemMessage(
        "市内在住の方が対象です[資料1-段落1]。",
        new Date(),
        false,
        undefined,
        [{ ...citationOfEligibility, textRevision: 1 }]
      ),
    ]);

    // 実行: 開いて閉じ、開き直す。そのあとで1回目の応答が届く
    await clickCitation("[資料1-段落1]");
    act(() => {
      findButton("閉じる")?.click();
    });
    await clickCitation("[資料1-段落1]");
    await act(async () => {
      resolveFirst(
        ok({
          ...guidelineDetail,
          textRevision: 1,
          paragraphs: ["古い第1条", "古い第2条"],
        })
      );
    });
    await flush();

    // 検証: 今の本文（版2）のまま、引用の後に更新されたことを知らせる
    expect(document.body.textContent).not.toContain("古い第2条");
    expect(highlightedParagraphs()).toHaveLength(0);
    expect(document.body.textContent).toContain(
      "この回答の後に資料が更新されたため、引用した箇所を示せません。"
    );
  });

  it("資料名の『制度要領.pdf』から開いたときは、段落を強調しないこと", async () => {
    await renderHistory([
      new SystemMessage(
        "『制度要領.pdf』の第2条によると、市内在住の方が対象です[資料1-段落1]。",
        new Date(),
        false,
        undefined,
        [citationOfEligibility]
      ),
    ]);

    // 実行: 資料名のボタンからソースガイドを開き、全文に切り替える
    act(() => {
      findButton("『制度要領.pdf』")?.click();
    });
    await act(async () => {
      findButton("全文")?.click();
    });
    await flush();

    // 検証
    expect(document.body.textContent).toContain(guidelineParagraphs[1]);
    expect(highlightedParagraphs()).toHaveLength(0);
  });
});
