/**
 * ThemeDetailTemplate（テーマ詳細ページの表示）のテスト（issue #177）
 *
 * 目的: 「寄せられた意見」の課題・解決策のカードで反応を押すと、チャットを開き、
 *       その意見（種類・ID・反応）と意見の文をページへ渡すことを検証する。
 *       コメントを受け付けないテーマ（disabled）では、反応ボタンを押せないことも検証する。
 *       参加者自身の意見（isMine）のカードには、「私もそう思う」等の代わりに「この意見を直す・足す」だけを出し、
 *       押すと amend を起点として渡すことも検証する（issue #186）。
 *       「その他の意見」の要約への反応でも、チャットを開き、グループを起点として渡すことを検証する。
 *       テーマの参考資料のセクション（issue #200）を、テーマIDを渡してテーマカードの直後に置くことも検証する。
 * 前提: チャット（FloatingChat）は、open の呼び出しだけを観測できる部品に置き換える。
 *       処理の透明性の欄など、この検証に関係しない部品は空の部品に置き換える。
 */
import { act, forwardRef, useImperativeHandle } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ openChat: vi.fn() }));

vi.mock("../chat", () => ({
  FloatingChat: forwardRef((_props, ref) => {
    useImperativeHandle(ref, () => ({ open: mocks.openChat }));
    return null;
  }),
}));
vi.mock("../transparency/PipelineTransparency", () => ({
  PipelineTransparency: () => null,
}));
vi.mock("../common/BreadcrumbView", () => ({ default: () => null }));
// 参考資料の Provider は、受け取ったテーマIDを書き出して子を描画するだけの部品に置き換える
vi.mock("./ReferenceDocumentsProvider", () => ({
  default: ({
    themeId,
    children,
  }: { themeId: string; children: React.ReactNode }) => (
    <div data-testid="reference-documents-provider" data-theme-id={themeId}>
      {children}
    </div>
  ),
}));
vi.mock("./ReferenceDocumentsSection", () => ({
  default: () => (
    <div data-testid="reference-documents">参考資料のセクション</div>
  ),
}));

import ThemeDetailTemplate from "./ThemeDetailTemplate";

const issues = [
  {
    id: "650000000000000000000201",
    text: "菓子類の価格が高いと、日常的な購買をためらってしまう。",
  },
];
const solutions = [
  { id: "650000000000000000000301", text: "小容量の安価な商品を用意する。" },
];

describe("ThemeDetailTemplate の寄せられた意見", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.openChat.mockReset();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  /** テーマ詳細を描画する（重要論点がないため「寄せられた意見」を表示する） */
  const renderTemplate = async (
    props: Partial<Parameters<typeof ThemeDetailTemplate>[0]>
  ) => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <ThemeDetailTemplate
            theme={{
              _id: "650000000000000000000001",
              title: "お菓子の好み",
              description: "",
            }}
            keyQuestions={[]}
            issues={issues}
            solutions={solutions}
            {...props}
          />
        </MemoryRouter>
      );
    });
  };

  /** 表示文でボタンを探す（最初に見つかったもの） */
  const findButton = (label: string): HTMLButtonElement => {
    const button = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === label
    );
    if (!button) throw new Error(`「${label}」ボタンが描画されていません`);
    return button;
  };

  it("課題のカードで「自分の場合は少し違う」を押すと、チャットを開き、起点と意見の文を渡すこと", async () => {
    const onReactToOpinion = vi.fn();
    await renderTemplate({ onReactToOpinion });

    await act(async () => {
      findButton("自分の場合は少し違う").click();
    });

    expect(mocks.openChat).toHaveBeenCalled();
    expect(onReactToOpinion).toHaveBeenCalledWith(
      {
        type: "problem",
        id: "650000000000000000000201",
        reaction: "differ",
      },
      "菓子類の価格が高いと、日常的な購買をためらってしまう。"
    );
  });

  it("管理者が非公開にした意見の件数と理由の区分を、「寄せられた意見」に出すこと（Issue #512）", async () => {
    await renderTemplate({
      hiddenOpinions: {
        total: 1,
        byReason: {
          personal_info: 0,
          defamation: 1,
          author_request: 0,
          other: 0,
        },
      },
    });

    expect(container.textContent).toContain(
      "寄せられた意見管理者が非公開にした意見: 1件（中傷 1）"
    );
  });

  it("解決策のタブのカードでは、解決策を起点として渡すこと", async () => {
    const onReactToOpinion = vi.fn();
    await renderTemplate({ onReactToOpinion });
    await act(async () => {
      findButton("解決策 (1)").click();
    });

    await act(async () => {
      findButton("私もそう思う").click();
    });

    expect(onReactToOpinion).toHaveBeenCalledWith(
      {
        type: "solution",
        id: "650000000000000000000301",
        reaction: "agree",
      },
      "小容量の安価な商品を用意する。"
    );
  });

  it("コメントを受け付けないテーマでは、反応ボタンを押せないこと", async () => {
    await renderTemplate({ onReactToOpinion: vi.fn(), disabled: true });

    expect(findButton("私もそう思う").disabled).toBe(true);
    expect(findButton("自分の場合は少し違う").disabled).toBe(true);
  });

  it("自分の意見のカードには「私もそう思う」等を出さず、「この意見を直す・足す」を押すと amend を起点として渡すこと", async () => {
    // 前提: 1件目は参加者自身の対話から抽出された課題、2件目は他の参加者の課題
    const onReactToOpinion = vi.fn();
    await renderTemplate({
      onReactToOpinion,
      issues: [
        {
          id: "650000000000000000000202",
          text: "チョコレートの量が年々減っている気がする。",
          isMine: true,
        },
        ...issues,
      ],
    });

    const agreeButtons = [...container.querySelectorAll("button")].filter(
      (b) => b.textContent === "私もそう思う"
    );
    // 他の参加者の課題のカードにだけ、「私もそう思う」が出る
    expect(agreeButtons).toHaveLength(1);
    const amendButtons = [...container.querySelectorAll("button")].filter(
      (b) => b.textContent === "この意見を直す・足す"
    );
    // 自分の課題のカードにだけ、「この意見を直す・足す」が出る
    expect(amendButtons).toHaveLength(1);

    await act(async () => {
      amendButtons[0].click();
    });

    expect(mocks.openChat).toHaveBeenCalled();
    expect(onReactToOpinion).toHaveBeenCalledWith(
      {
        type: "problem",
        id: "650000000000000000000202",
        reaction: "amend",
      },
      "チョコレートの量が年々減っている気がする。"
    );
  });

  it("「その他の意見」の要約に反応すると、チャットを開き、グループを起点として渡すこと", async () => {
    const onReactToOpinion = vi.fn();
    // 前提: 「寄せられた意見」がなく「その他の意見」だけがある
    await renderTemplate({
      onReactToOpinion,
      issues: [],
      solutions: [],
      otherOpinionGroups: [
        {
          id: "650000000000000000000311",
          summary: "在宅勤務の日は成果を伝えにくいという意見があります。",
        },
      ],
    });

    await act(async () => {
      findButton("自分の場合は少し違う").click();
    });

    expect(mocks.openChat).toHaveBeenCalled();
    expect(onReactToOpinion).toHaveBeenCalledWith(
      {
        type: "otherOpinion",
        id: "650000000000000000000311",
        reaction: "differ",
      },
      "在宅勤務の日は成果を伝えにくいという意見があります。"
    );
  });

  it("結果の使い道を、テーマの説明の後、参考資料と寄せられた意見より前に出すこと（Issue #638）", async () => {
    await renderTemplate({
      theme: {
        _id: "650000000000000000000001",
        title: "お菓子の好み",
        description: "好きなお菓子を教えてください。",
        status: "active",
        resultUsage: "売店の担当が、仕入れを決める材料にします。",
      },
    });

    const text = container.textContent ?? "";
    const positions = [
      "好きなお菓子を教えてください。",
      "売店の担当が、仕入れを決める材料にします。",
      "参考資料のセクション",
      "寄せられた意見",
    ].map((part) => text.indexOf(part));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("テーマの参考資料のセクションを、テーマIDを渡してテーマカードの直後に置くこと（issue #200）", async () => {
    await renderTemplate({});

    // 資料の取得とドロワーを持つ Provider にテーマIDを渡し、その中にセクションを置く
    const provider = container.querySelector(
      '[data-testid="reference-documents-provider"]'
    );
    expect(provider?.getAttribute("data-theme-id")).toBe(
      "650000000000000000000001"
    );
    expect(
      provider?.querySelector('[data-testid="reference-documents"]')
    ).not.toBeNull();
    // テーマ説明（テーマカード）の後、重要論点・寄せられた意見より前に置く
    const text = container.textContent ?? "";
    expect(text.indexOf("お菓子の好み")).toBeLessThan(
      text.indexOf("参考資料のセクション")
    );
    expect(text.indexOf("参考資料のセクション")).toBeLessThan(
      text.indexOf("寄せられた意見")
    );
  });
});
