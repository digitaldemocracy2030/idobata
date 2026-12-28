/**
 * 重要論点の散布図のセクションのテスト（issue #301・#277）
 *
 * 目的: クラスタリング方式で作った重要論点の散布図を、管理者が下書きを公開するかの判断に使えることを検証する。
 *       - 意見ごとに点を描き、論点になったまとまりは論点の番号を添えて色で、論点にしなかったまとまりは灰色で描く
 *       - 散布図の横のまとまりの一覧に、表題（論点の見出し）・論点の文・状態・意見の件数・書き手の人数を出し、
 *         論点にしなかった理由（下限）を示す
 *       - 立場の判定をしたまとまりには、論点の形（争点提示型・方向型）と立場ごとの意見の件数、争点の案を出す（issue #277）
 *       - 一覧でまとまりを選ぶと、散布図でそのまとまりを強調し（ほかを薄くし）、札に表題を出し、
 *         そのまとまりの意見を並べる。もう一度選ぶと解除する
 *       - 点にカーソルを合わせると、まとまりの名前・表題と意見の文を出す
 *       - 非公開にした意見には印を付ける（Issue #512）
 *       - 記録が無ければ、クラスタリング方式で作ると表示されることを案内する
 *       - 「下書きの確認」に置くときは、下書きのまとまりを含まない記録（前に公開した論点の記録）を出さない
 *       - 論点の一覧の下に置くときは、閉じた形で置く
 *       - 論点のセットが変わったら（reloadKey が変わったら）読み込み直す
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type { QuestionClusterMap } from "../../services/api/types";
import QuestionClusterMapSection from "./QuestionClusterMapSection";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: { getQuestionClusterMap: vi.fn() },
}));

const themeId = "650000000000000000000001";

/** 本数の話題（論点・下書き）・運賃の話題（論点・破棄済み）・小さな話題（論点にしなかった） */
const busTownMap: QuestionClusterMap = {
  createdAt: "2026-12-01T10:00:00.000Z",
  embeddingModel: "openai/text-embedding-3-small",
  threshold: { kind: "opinions", min: 3 },
  clusters: [
    {
      label: 0,
      problemCount: 3,
      writerCount: 2,
      question: {
        kind: "exists",
        id: "650000000000000000000011",
        questionText: "どうすれば、通院に使えるバスの便を保てるか？",
        tagLine: "通院に使えるバスの便",
        status: "draft",
      },
      // 便を減らして路線を残す案で、立場が分かれた
      stance: {
        form: "contested",
        proposal: "利用の少ない便を減らして路線を残す",
        supportCount: 2,
        concernCount: 2,
        neutralCount: 1,
      },
    },
    {
      label: 1,
      problemCount: 3,
      writerCount: 3,
      question: { kind: "deleted" },
      // 争点になる案が無く、立場は分かれなかった
      stance: {
        form: "directional",
        proposal: null,
        supportCount: 0,
        concernCount: 0,
        neutralCount: 3,
      },
    },
    // 論点の候補にならなかったので、立場の判定をしていない
    {
      label: 2,
      problemCount: 1,
      writerCount: 1,
      question: { kind: "none" },
      stance: null,
    },
  ],
  points: [
    {
      x: 1,
      y: 2,
      label: 0,
      text: "バスの本数が少なく通院に困る。",
      visibility: "public",
    },
    {
      x: 1.5,
      y: 2.5,
      label: 0,
      text: "夕方の便がなく買い物に行けない。",
      visibility: "public",
    },
    {
      x: 1.2,
      y: 1.8,
      label: 0,
      text: "土日の便が少ない。",
      visibility: "public",
    },
    {
      x: -3,
      y: 0,
      label: 1,
      text: "運賃が高く通学の負担が重い。",
      visibility: "public",
    },
    {
      x: -2.5,
      y: 0.5,
      label: 1,
      text: "運賃の割引が分かりにくい。",
      visibility: "public",
    },
    {
      x: -2.8,
      y: -0.3,
      label: 1,
      text: "ICカードが使えない。",
      visibility: "public",
    },
    { x: 4, y: -2, label: 2, text: null, visibility: null },
  ],
};

/** 散布図の点（意見ごとの circle）を取り出す */
const opinionPoints = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("circle[data-opinion-point]"));

/** 指定したまとまりの点の、塗りの不透明度を集める（強調・薄くしたかを見る） */
const opacitiesOf = (container: HTMLElement, label: number) =>
  opinionPoints(container)
    .filter((point) => point.getAttribute("data-label") === String(label))
    .map((point) => Number(point.getAttribute("fill-opacity") ?? "1"));

/** 散布図のセクションを表示する（既定は「下書きの確認」の中に置く形） */
const renderSection = (
  placement: "draftReview" | "reference" = "draftReview",
  reloadKey = 0
) =>
  render(
    <QuestionClusterMapSection
      themeId={themeId}
      reloadKey={reloadKey}
      placement={placement}
    />
  );

/** まとまりの一覧の選択ボタンを、上から順に取り出す */
const findClusterButtons = async () => {
  const list = await screen.findByRole("list", { name: "意見のまとまり" });
  return within(list).getAllByRole("button");
};

describe("QuestionClusterMapSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      ok(busTownMap)
    );
  });

  test("意見ごとに点を描き、論点になったまとまりには番号を添える", async () => {
    const { container } = renderSection();

    expect(
      await screen.findByRole("img", { name: /意見 7 件の散布図/ })
    ).toBeInTheDocument();
    expect(opinionPoints(container)).toHaveLength(7);
    // 論点になったまとまりは1つ（論点1）。中心に番号を描く
    expect(container.querySelectorAll("[data-cluster-badge]")).toHaveLength(1);
    expect(apiClient.getQuestionClusterMap).toHaveBeenCalledWith(themeId);
  });

  test("論点になったまとまりは色で、論点にしなかった・破棄されたまとまりは灰色で描く", async () => {
    const { container } = renderSection();
    await screen.findByRole("img", { name: /散布図/ });

    const fillOf = (label: number) =>
      opinionPoints(container)
        .filter((point) => point.getAttribute("data-label") === String(label))
        .map((point) => point.getAttribute("fill"));
    const [busColor] = fillOf(0);
    const [smallTopicColor] = fillOf(2);
    expect(fillOf(1)).toEqual([
      smallTopicColor,
      smallTopicColor,
      smallTopicColor,
    ]);
    expect(busColor).not.toBe(smallTopicColor);
  });

  test("まとまりの一覧に、表題・論点の文・状態・件数・人数と、論点にしなかった理由を出す", async () => {
    renderSection();

    const buttons = await findClusterButtons();
    expect(buttons).toHaveLength(3);
    // 論点になったまとまりを先に、論点の見出しを表題として出す
    expect(buttons[0]).toHaveTextContent("論点1");
    expect(buttons[0]).toHaveTextContent("通院に使えるバスの便");
    expect(buttons[0]).toHaveTextContent(
      "どうすれば、通院に使えるバスの便を保てるか？"
    );
    expect(buttons[0]).toHaveTextContent("下書き");
    expect(buttons[0]).toHaveTextContent("意見 3件");
    expect(buttons[0]).toHaveTextContent("書き手 2人");
    expect(buttons[1]).toHaveTextContent("論点を作ったが、破棄された");
    expect(buttons[2]).toHaveTextContent(
      "論点にしなかった（意見が3件に届かない）"
    );
  });

  test("立場の判定をしたまとまりには、論点の形と立場ごとの件数、争点の案を出す", async () => {
    renderSection();

    const buttons = await findClusterButtons();
    // 立場が分かれたまとまりは争点提示型で、争点の案を添える
    expect(buttons[0]).toHaveTextContent(
      "論点の形: 争点提示型（推進 2件・慎重 2件・どちらでもない 1件）"
    );
    expect(buttons[0]).toHaveTextContent(
      "争点の案: 利用の少ない便を減らして路線を残す"
    );
    // 争点の案が無いまとまりは方向型で、案の行を出さない
    expect(buttons[1]).toHaveTextContent(
      "論点の形: 方向型（推進 0件・慎重 0件・どちらでもない 3件）"
    );
    expect(buttons[1]).not.toHaveTextContent("争点の案");
    // 立場の判定をしていないまとまりには、形を出さない
    expect(buttons[2]).not.toHaveTextContent("論点の形");
  });

  test("書き手が分からない意見（インポート由来など）だけのまとまりは、書き手を「0人」ではなく「不明」と出す", async () => {
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      ok({
        ...busTownMap,
        clusters: busTownMap.clusters.map((cluster) => ({
          ...cluster,
          writerCount: 0,
        })),
      })
    );

    renderSection();

    const [firstButton] = await findClusterButtons();
    expect(firstButton).toHaveTextContent("書き手 不明");
    expect(firstButton).not.toHaveTextContent("0人");
  });

  test("まとまりを選ぶと、散布図でそのまとまりを強調し、札に表題を出し、そのまとまりの意見を並べる", async () => {
    const user = userEvent.setup();
    const { container } = renderSection();
    const [busButton] = await findClusterButtons();
    // 前提: 選ぶ前は、どの点も薄くしていない
    expect(opacitiesOf(container, 1)).toEqual([1, 1, 1]);

    await user.click(busButton);

    expect(busButton).toHaveAttribute("aria-pressed", "true");
    // 選んだまとまり（本数の話題）はそのまま、ほか（運賃の話題）は薄くする
    expect(opacitiesOf(container, 0)).toEqual([1, 1, 1]);
    expect(opacitiesOf(container, 1).every((opacity) => opacity < 1)).toBe(
      true
    );
    expect(container.querySelector("[data-cluster-badge]")).toHaveTextContent(
      "論点1 通院に使えるバスの便"
    );
    const opinions = screen.getByRole("list", {
      name: "論点1 通院に使えるバスの便の意見",
    });
    expect(
      within(opinions)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual([
      "バスの本数が少なく通院に困る。",
      "夕方の便がなく買い物に行けない。",
      "土日の便が少ない。",
    ]);
  });

  test("長い表題は、選んだまとまりの札では途中で省き（図からはみ出さないため）、一覧には全文を出す", async () => {
    const longTagLine =
      "通院や買い物、習い事の送り迎えなど、車を持たない人が日々の暮らしで必要な時間に移動できるバスの便を、地域でどう保つか";
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      ok({
        ...busTownMap,
        clusters: busTownMap.clusters.map((cluster) =>
          cluster.question.kind === "exists"
            ? {
                ...cluster,
                question: { ...cluster.question, tagLine: longTagLine },
              }
            : cluster
        ),
      })
    );
    const user = userEvent.setup();
    const { container } = renderSection();
    const [busButton] = await findClusterButtons();

    await user.click(busButton);

    expect(busButton).toHaveTextContent(longTagLine);
    const badgeText =
      container.querySelector("[data-cluster-badge]")?.textContent ?? "";
    expect(badgeText.startsWith("論点1 通院や買い物")).toBe(true);
    expect(badgeText.endsWith("…")).toBe(true);
    expect(badgeText.length).toBeLessThan(`論点1 ${longTagLine}`.length);
    // 札の幅は図の幅（viewBox の 640）を超えない
    const badgeWidth = Number(
      container
        .querySelector("[data-cluster-badge] rect")
        ?.getAttribute("width")
    );
    expect(badgeWidth).toBeLessThanOrEqual(640);
  });

  test("論点にしなかったまとまりも選べ、その意見を並べる（論点の漏れを確かめるため）", async () => {
    const user = userEvent.setup();
    renderSection();
    const buttons = await findClusterButtons();

    await user.click(buttons[1]);

    const opinions = screen.getByRole("list", {
      name: "論点を作ったが、破棄されたまとまりの意見",
    });
    expect(within(opinions).getAllByRole("listitem")).toHaveLength(3);
    expect(opinions).toHaveTextContent("運賃が高く通学の負担が重い。");
  });

  test("選んだまとまりをもう一度選ぶと、強調を解除する", async () => {
    const user = userEvent.setup();
    const { container } = renderSection();
    const [busButton] = await findClusterButtons();

    await user.click(busButton);
    await user.click(busButton);

    expect(busButton).toHaveAttribute("aria-pressed", "false");
    expect(opacitiesOf(container, 1)).toEqual([1, 1, 1]);
    expect(container.querySelector("[data-cluster-badge]")).toHaveTextContent(
      /^論点1$/
    );
  });

  test("点にカーソルを合わせると、意見の文を出す", async () => {
    const { container } = renderSection();
    await screen.findByRole("img", { name: /散布図/ });

    // 本数の話題（label 0）の点に順に合わせ、出た文を集める（描く順には依存しない）
    const busTexts = opinionPoints(container)
      .filter((point) => point.getAttribute("data-label") === "0")
      .map((point) => {
        fireEvent.mouseEnter(point);
        return screen.getByRole("tooltip").textContent;
      });

    expect(busTexts).toHaveLength(3);
    for (const text of [
      "バスの本数が少なく通院に困る。",
      "夕方の便がなく買い物に行けない。",
      "土日の便が少ない。",
    ]) {
      expect(busTexts.some((tooltip) => tooltip?.includes(text))).toBe(true);
    }
    // 論点のまとまりの名前と表題も出す
    expect(
      busTexts.every((tooltip) =>
        tooltip?.includes("論点1 通院に使えるバスの便")
      )
    ).toBe(true);
  });

  test("削除された意見の点に合わせると、削除されたことを出す", async () => {
    const { container } = renderSection();
    await screen.findByRole("img", { name: /散布図/ });

    const deletedOpinion = opinionPoints(container).find(
      (point) => point.getAttribute("data-label") === "2"
    );
    if (!deletedOpinion) throw new Error("小さな話題の点がありません");
    fireEvent.mouseEnter(deletedOpinion);

    expect(screen.getByRole("tooltip")).toHaveTextContent("削除された意見");
  });

  test("非公開にした意見には、点の説明と意見の一覧の両方で印を付ける（Issue #512）", async () => {
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      ok({
        ...busTownMap,
        points: busTownMap.points.map((point) =>
          point.text === "土日の便が少ない。"
            ? { ...point, visibility: "hidden" }
            : point
        ),
      })
    );
    const user = userEvent.setup();
    const { container } = renderSection();

    await user.click((await findClusterButtons())[0]);
    const members = within(
      screen.getByRole("list", { name: "論点1 通院に使えるバスの便の意見" })
    )
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(members).toEqual([
      "バスの本数が少なく通院に困る。",
      "夕方の便がなく買い物に行けない。",
      "非公開土日の便が少ない。",
    ]);

    // 選んだまとまりの点は最後に、記録の順で描く
    const [firstPoint, , hiddenPoint] = opinionPoints(container).slice(-3);
    fireEvent.mouseEnter(hiddenPoint);
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "非公開土日の便が少ない。"
    );
    fireEvent.mouseEnter(firstPoint);
    expect(screen.getByRole("tooltip")).not.toHaveTextContent("非公開");
  });

  test("記録が無ければ、クラスタリング方式で作ると表示されることを案内する", async () => {
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(ok(null));

    renderSection();

    expect(
      await screen.findByText(/クラスタリング方式で重要論点を作ると/)
    ).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  test("読み込みに失敗したら、失敗したことを伝える", async () => {
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );

    renderSection();

    expect(
      await screen.findByText("意見の散布図の読み込みに失敗しました。")
    ).toBeInTheDocument();
  });

  test("「下書きの確認」に置くとき、下書きのまとまりを含まない記録（前に公開した論点の記録）は出さず、そのことを伝える", async () => {
    // 前提: 下書きは LLM 方式で作ったため、残っている記録は公開中の論点を作ったときのもの
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      ok({
        ...busTownMap,
        clusters: busTownMap.clusters.map((cluster) =>
          cluster.question.kind === "exists"
            ? {
                ...cluster,
                question: { ...cluster.question, status: "published" },
              }
            : cluster
        ),
      })
    );

    renderSection("draftReview");

    expect(
      await screen.findByText(/この下書きには散布図がありません/)
    ).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  test("論点の一覧の下に置くときは、見出しの付いた閉じた形で置く", async () => {
    const { container } = renderSection("reference");

    const heading = await screen.findByRole("heading", {
      name: "意見の散布図（クラスタリング方式）",
    });
    expect(heading.closest("details")?.open).toBe(false);
    // 閉じていても、開けば散布図を見られる
    expect(container.querySelector("svg[role='img']")).not.toBeNull();
  });

  test("論点のセットが変わったら（reloadKey が変わったら）読み込み直す", async () => {
    const { rerender } = renderSection();
    await screen.findByRole("img", { name: /散布図/ });

    rerender(
      <QuestionClusterMapSection
        themeId={themeId}
        reloadKey={1}
        placement="draftReview"
      />
    );

    await vi.waitFor(() =>
      expect(apiClient.getQuestionClusterMap).toHaveBeenCalledTimes(2)
    );
  });
});
