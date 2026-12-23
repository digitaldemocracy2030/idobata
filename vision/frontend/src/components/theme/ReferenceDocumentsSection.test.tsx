/**
 * ReferenceDocumentsSection のテスト（issue #200）
 *
 * 目的: テーマ詳細ページで、参加者がテーマの参考資料を読める部品の振る舞いを検証する。
 *       - 資料があるとき、見出し「参考資料（n件）」と、資料名・要約を表示すること
 *       - ソースガイドがまだない資料は、要約の代わりに準備中であることを表示すること
 *       - 資料が0件のとき、または取得に失敗したときは、何も表示しないこと
 *       - 資料を押すとドロワーが開き、ソースガイド（要約・主なトピック）を表示すること
 *       - 「全文」に切り替えると、資料の本文を取得して表示すること。取得に失敗したらその旨を表示し、取り直せること
 *       - 遅れて届いた別の資料の本文を、開いている資料の本文として表示しないこと
 *       - テーマが変わったら、前のテーマの資料を表示しないこと
 * 前提: apiClient はモックする。ドロワーは document.body に描画されるため、document.body から探す。
 */
import { err, ok } from "neverthrow";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getReferenceDocuments: vi.fn(),
  getReferenceDocument: vi.fn(),
}));

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getReferenceDocuments: mocks.getReferenceDocuments,
    getReferenceDocument: mocks.getReferenceDocument,
  },
}));
// PC の幅（ドロワーを右から出す）として扱う
vi.mock("../../hooks/useMediaQuery", () => ({
  useMediaQuery: () => true,
}));

import { ApiError, ApiErrorType } from "../../services/api/apiError";
import ReferenceDocumentsProvider from "./ReferenceDocumentsProvider";
import ReferenceDocumentsSection from "./ReferenceDocumentsSection";

/** 資料の取得とドロワーを持つ Provider の中に Section を置く（ThemeDetailTemplate と同じ構成） */
const renderWithProvider = (themeId: string) => (
  <ReferenceDocumentsProvider themeId={themeId}>
    <ReferenceDocumentsSection />
  </ReferenceDocumentsProvider>
);

const THEME_ID = "650000000000000000000001";

/** ソースガイドが生成済みの資料（就業規則） */
const workRules = {
  _id: "650000000000000000000101",
  fileName: "就業規則.md",
  fileType: "md" as const,
  charCount: 19,
  updatedAt: "2026-12-02T09:00:00.000Z",
  sourceGuide: {
    summary: "在宅勤務の日数と申請の方法を定めた規程です。",
    topics: ["在宅勤務の日数", "申請の方法"],
  },
};

/** ソースガイドがまだない資料（昨年度の経緯） */
const history = {
  _id: "650000000000000000000102",
  fileName: "昨年度の経緯.pdf",
  fileType: "pdf" as const,
  charCount: 29,
  updatedAt: "2026-12-01T10:00:00.000Z",
  sourceGuide: null,
};

/** 非同期の取得が終わるまで待つ */
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

/** 文字列を含むボタンを document.body から探す（資料の一覧のボタンを資料名で探すため） */
/** 本文が1段落の資料の詳細（参加者向けの1件の取得の応答）を作る */
const withFullText = <T extends object>(document: T, text: string) => ({
  ...document,
  text,
  textRevision: 0,
  paragraphs: [text],
});

const findButton = (text: string) =>
  Array.from(document.body.querySelectorAll("button")).find((button) =>
    button.textContent?.includes(text)
  );

/**
 * 表示文が完全に一致するボタンを document.body から探す
 *
 * 注意: タブ（「全文」など）は、資料の一覧のボタンの文（「…全文を読めます。」）にも含まれるため、完全一致で探す
 */
const findExactButton = (text: string) =>
  Array.from(document.body.querySelectorAll("button")).find(
    (button) => button.textContent === text
  );

describe("ReferenceDocumentsSection", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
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

  const renderSection = async () => {
    act(() => {
      root.render(renderWithProvider(THEME_ID));
    });
    await flush();
  };

  it("資料があるとき、見出しと資料名・要約を表示し、ソースガイドがまだない資料は準備中と表示すること", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [workRules, history] })
    );

    await renderSection();

    expect(mocks.getReferenceDocuments).toHaveBeenCalledWith(THEME_ID);
    expect(container.textContent).toContain("参考資料（2件）");
    expect(container.textContent).toContain("就業規則.md");
    expect(container.textContent).toContain(
      "在宅勤務の日数と申請の方法を定めた規程です。"
    );
    expect(container.textContent).toContain("昨年度の経緯.pdf");
    expect(container.textContent).toContain("要約を準備しています");
  });

  it("資料が0件のとき、何も表示しないこと", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(ok({ documents: [] }));

    await renderSection();

    expect(container.textContent).toBe("");
  });

  it("取得に失敗したとき、何も表示しないこと", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "Internal Server Error"))
    );

    await renderSection();

    expect(container.textContent).toBe("");
  });

  it("資料を押すとドロワーが開き、ソースガイドの要約と主なトピックを表示すること", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [workRules] })
    );
    await renderSection();

    act(() => {
      findButton("就業規則.md")?.click();
    });
    await flush();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("就業規則.md");
    expect(dialog?.textContent).toContain(
      "在宅勤務の日数と申請の方法を定めた規程です。"
    );
    expect(dialog?.textContent).toContain("在宅勤務の日数");
    expect(dialog?.textContent).toContain("申請の方法");
  });

  it("「全文」に切り替えると、資料の本文を取得して表示すること", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [workRules] })
    );
    mocks.getReferenceDocument.mockResolvedValue(
      ok(withFullText(workRules, "在宅勤務は週2日まで認められています。"))
    );
    await renderSection();
    act(() => {
      findButton("就業規則.md")?.click();
    });
    await flush();

    act(() => {
      findExactButton("全文")?.click();
    });
    await flush();

    expect(mocks.getReferenceDocument).toHaveBeenCalledWith(
      THEME_ID,
      workRules._id
    );
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain(
      "在宅勤務は週2日まで認められています。"
    );
  });

  it("本文の取得に失敗したとき、その旨を表示すること", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [workRules] })
    );
    mocks.getReferenceDocument.mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "Internal Server Error"))
    );
    await renderSection();
    act(() => {
      findButton("就業規則.md")?.click();
    });
    await flush();

    act(() => {
      findExactButton("全文")?.click();
    });
    await flush();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("資料の本文を読み込めませんでした。");
  });

  /** 後から結果を返せる Promise（応答が遅れる状況を作るため） */
  const deferred = <T,>() => {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };

  /** ドロワーを閉じる（閉じるボタンを押す） */
  const closeDrawer = () => {
    act(() => {
      findExactButton("閉じる")?.click();
    });
  };

  it("全文の取得に失敗した後、タブを切り替え直すと取り直して表示すること", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [workRules] })
    );
    mocks.getReferenceDocument
      .mockResolvedValueOnce(
        err(new ApiError(ApiErrorType.NETWORK_ERROR, "Network error"))
      )
      .mockResolvedValueOnce(
        ok(withFullText(workRules, "在宅勤務は週2日まで認められています。"))
      );
    await renderSection();
    act(() => {
      findButton("就業規則.md")?.click();
    });
    await flush();
    act(() => {
      findExactButton("全文")?.click();
    });
    await flush();

    act(() => {
      findExactButton("ソースガイド")?.click();
    });
    act(() => {
      findExactButton("全文")?.click();
    });
    await flush();

    expect(mocks.getReferenceDocument).toHaveBeenCalledTimes(2);
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain(
      "在宅勤務は週2日まで認められています。"
    );
  });

  it("遅れて届いた前の資料の本文を、後から開いた資料の本文として表示しないこと", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [workRules, history] })
    );
    // 準備: 就業規則の本文の応答は、昨年度の経緯を開いた後に届く
    const slowWorkRules = deferred<unknown>();
    mocks.getReferenceDocument.mockImplementation(
      (_themeId: string, documentId: string) =>
        documentId === workRules._id
          ? slowWorkRules.promise
          : Promise.resolve(
              ok(withFullText(history, "昨年度は予算の都合で見送られました。"))
            )
    );
    await renderSection();
    act(() => {
      findButton("就業規則.md")?.click();
    });
    await flush();
    act(() => {
      findExactButton("全文")?.click();
    });
    closeDrawer();
    act(() => {
      findButton("昨年度の経緯.pdf")?.click();
    });
    await flush();

    slowWorkRules.resolve(
      ok(withFullText(workRules, "在宅勤務は週2日まで認められています。"))
    );
    await flush();
    act(() => {
      findExactButton("全文")?.click();
    });
    await flush();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("昨年度の経緯.pdf");
    expect(dialog?.textContent).toContain(
      "昨年度は予算の都合で見送られました。"
    );
    expect(dialog?.textContent).not.toContain(
      "在宅勤務は週2日まで認められています。"
    );
  });

  it("テーマが変わり、新しいテーマの資料の取得に失敗したときは、前のテーマの資料を表示しないこと", async () => {
    mocks.getReferenceDocuments.mockResolvedValueOnce(
      ok({ documents: [workRules] })
    );
    await renderSection();
    expect(container.textContent).toContain("就業規則.md");

    mocks.getReferenceDocuments.mockResolvedValueOnce(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "Internal Server Error"))
    );
    act(() => {
      root.render(renderWithProvider("650000000000000000000002"));
    });
    await flush();

    expect(container.textContent).toBe("");
  });
});
