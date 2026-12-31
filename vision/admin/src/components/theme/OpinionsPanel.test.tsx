/**
 * OpinionsPanel コンポーネントのユニットテスト（Issue #512）
 *
 * 目的: テーマ編集画面の「意見」パネルの振る舞いを検証する。
 *       - 課題と解決策を、非公開のものも印を付けて表示すること
 *       - 文での検索と、種類・公開の状態での絞り込みができ、件数が多いときはページに分けること
 *       - 理由を選ぶまで非公開にできず、参加者に見えるものと隠せないものを伝えること
 *       - 非公開にしたら、作り直しが要る生成物を案内し、元に戻したらその分を除くこと
 *       - 確認待ちの意見は、読んで選んだものだけを、読んだ版とともに公開すること
 *       - 失敗したら、ダイアログを開いたままエラーを出すこと
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type {
  HiddenOpinionResult,
  Opinion,
  StaleOutputs,
} from "../../services/api/types";
import OpinionsPanel from "./OpinionsPanel";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getOpinions: vi.fn(),
    hideOpinion: vi.fn(),
    restoreOpinion: vi.fn(),
    approveOpinions: vi.fn(),
  },
}));

const THEME_ID = "650000000000000000000001";

const streetlight: Opinion = {
  _id: "650000000000000000000013",
  type: "solution",
  statement: "LEDの街灯を増やす",
  createdAt: "2026-12-03T09:00:00.000Z",
  version: 1,
  visibility: "public",
};
const darkStation: Opinion = {
  _id: "650000000000000000000012",
  type: "problem",
  statement: "夜は駅前が暗い",
  createdAt: "2026-12-02T09:00:00.000Z",
  version: 1,
  visibility: "public",
};
const neighbour: Opinion = {
  _id: "650000000000000000000011",
  type: "problem",
  statement: "隣の山田さんがうるさい",
  createdAt: "2026-12-01T09:00:00.000Z",
  version: 1,
  visibility: "hidden",
  hiding: { reason: "personal_info", hiddenAt: "2026-12-04T09:00:00.000Z" },
};

const NOTHING_STALE: Omit<HiddenOpinionResult, keyof Opinion> = {
  staleOutputs: [],
  otherOpinionsStale: false,
  derivedOpinions: [],
};

/** 元に戻した応答の、作り直しが要るものが無いときの値（非公開の間に文が変わっていない） */
const NOTHING_STALE_AFTER_RESTORE: StaleOutputs = {
  staleOutputs: [],
  otherOpinionsStale: false,
};

/** 非公開にした後の意見 */
const asHidden = (opinion: Opinion): Opinion => ({
  ...opinion,
  visibility: "hidden",
  hiding: { reason: "defamation", hiddenAt: "2026-12-05T09:00:00.000Z" },
});

/** 元に戻した後の意見 */
const asPublic = ({ hiding: _hiding, ...opinion }: Opinion): Opinion => ({
  ...opinion,
  visibility: "public",
});

const renderPanel = (onVisibilityChanged?: () => void) =>
  render(
    <MemoryRouter initialEntries={["/themes/1?tab=all-opinions"]}>
      <OpinionsPanel
        themeId={THEME_ID}
        onVisibilityChanged={onVisibilityChanged}
      />
    </MemoryRouter>
  );

/** 一覧の行を、上から順に取り出す */
const findRows = async () =>
  within(await screen.findByRole("list", { name: "意見の一覧" })).getAllByRole(
    "listitem"
  );

/** 指定した意見を、ダイアログで理由を選んで非公開にする */
const hide = async (
  user: ReturnType<typeof userEvent.setup>,
  opinion: Opinion
) => {
  await user.click(
    await screen.findByRole("button", {
      name: `「${opinion.statement}」を非公開にする`,
    })
  );
  const dialog = within(screen.getByRole("dialog"));
  await user.click(dialog.getByRole("radio", { name: "中傷" }));
  await user.click(dialog.getByRole("button", { name: "非公開にする" }));
};

const findStaleNotice = () =>
  screen.findByRole("region", { name: "作り直しが必要なもの" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.getOpinions).mockResolvedValue(
    ok([streetlight, darkStation, neighbour])
  );
});

describe("OpinionsPanel の一覧", () => {
  test("課題と解決策を並べ、非公開の意見に印・理由・日付を付ける", async () => {
    renderPanel();

    const rows = await findRows();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("LEDの街灯を増やす解決策・2026年12月3日");
    expect(within(rows[0]).queryByText("非公開")).not.toBeInTheDocument();
    expect(within(rows[2]).getByText("非公開")).toBeInTheDocument();
    expect(rows[2]).toHaveTextContent(
      "2026年12月4日に非公開（理由: 個人情報）"
    );
    expect(within(rows[2]).getByRole("button")).toHaveTextContent("元に戻す");
    expect(screen.getByText(/全 3 件（うち非公開 1 件）/)).toBeInTheDocument();
  });

  test("文で検索でき、全角・半角と大文字・小文字の違いは無視する", async () => {
    const user = userEvent.setup();
    renderPanel();
    await findRows();

    await user.type(screen.getByLabelText("検索"), "ｌｅｄ");
    expect((await findRows()).map((row) => row.textContent)).toEqual([
      expect.stringContaining("LEDの街灯を増やす"),
    ]);

    await user.type(screen.getByLabelText("検索"), "電球");
    expect(
      screen.getByText("条件に合う意見はありません。")
    ).toBeInTheDocument();
  });

  test("種類と公開の状態で絞り込める", async () => {
    const user = userEvent.setup();
    renderPanel();
    await findRows();

    await user.selectOptions(screen.getByLabelText("種類"), "課題");
    expect(await findRows()).toHaveLength(2);

    await user.selectOptions(screen.getByLabelText("状態"), "公開");
    const rows = await findRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("夜は駅前が暗い");
  });

  test("50件ずつに分け、絞り込みを変えたら最初のページに戻す", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.getOpinions).mockResolvedValue(
      ok(
        Array.from({ length: 120 }, (_, index) => ({
          ...darkStation,
          _id: `opinion-${index + 1}`,
          statement: `意見${index + 1}番`,
        }))
      )
    );
    renderPanel();

    expect(await findRows()).toHaveLength(50);
    expect(screen.getByRole("button", { name: "前へ" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "次へ" }));
    await user.click(screen.getByRole("button", { name: "次へ" }));

    const lastRows = await findRows();
    expect(lastRows).toHaveLength(20);
    expect(lastRows[0]).toHaveTextContent("意見101番");
    expect(screen.getByText("3 / 3 ページ")).toBeInTheDocument();
    expect(screen.getByText(/101〜120 件目/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();

    await user.type(screen.getByLabelText("検索"), "意見");
    expect((await findRows())[0]).toHaveTextContent("意見1番");
  });

  test("意見が無いときと、読み込みに失敗したときは、その旨を伝える", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.getOpinions)
      .mockResolvedValueOnce(
        err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
      )
      .mockResolvedValueOnce(ok([]));
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "意見の読み込みに失敗しました。"
    );

    await user.click(screen.getByRole("button", { name: "再読み込み" }));

    expect(await screen.findByText("まだ意見はありません。")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("意見を非公開にする", () => {
  test("参加者に見えるものと隠せないものを伝え、理由を選ぶまで実行できない", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(
      await screen.findByRole("button", {
        name: "「夜は駅前が暗い」を非公開にする",
      })
    );

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("夜は駅前が暗い")).toBeInTheDocument();
    expect(dialog.getByText(/件数と理由の区分だけ/)).toBeInTheDocument();
    expect(dialog.getByText("書いた本人のチャット")).toBeInTheDocument();
    expect(dialog.getByText(/AI がすでに引用した文/)).toBeInTheDocument();
    expect(dialog.getByText(/保存・印刷した画面/)).toBeInTheDocument();
    expect(
      dialog.getByText(/取り下げてから「文を伏せる」/)
    ).toBeInTheDocument();
    expect(
      dialog.getAllByRole("radio").every((radio) => !radio.matches(":checked"))
    ).toBe(true);
    const confirm = dialog.getByRole("button", { name: "非公開にする" });
    expect(confirm).toBeDisabled();

    await user.click(dialog.getByRole("radio", { name: "本人の希望" }));
    expect(confirm).toBeEnabled();

    // キャンセルしたら、何もしない
    await user.click(dialog.getByRole("button", { name: "キャンセル" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(apiClient.hideOpinion).not.toHaveBeenCalled();
  });

  test("選んだ理由で非公開にし、一覧に反映して、ほかのパネルに伝える", async () => {
    const user = userEvent.setup();
    const onVisibilityChanged = vi.fn();
    vi.mocked(apiClient.hideOpinion).mockResolvedValue(
      ok({ ...asHidden(darkStation), ...NOTHING_STALE })
    );
    renderPanel(onVisibilityChanged);

    await hide(user, darkStation);

    expect(
      await screen.findByText(/作り直しが必要なものはありません/)
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(apiClient.hideOpinion).toHaveBeenCalledWith(
      THEME_ID,
      darkStation,
      "defamation"
    );
    expect((await findRows())[1]).toHaveTextContent("理由: 中傷");
    expect(
      screen.queryByRole("region", { name: "作り直しが必要なもの" })
    ).not.toBeInTheDocument();
    expect(onVisibilityChanged).toHaveBeenCalledTimes(1);
  });

  test("続けて非公開にした分の作り直しをまとめて案内し、元に戻した意見の分は除く", async () => {
    const user = userEvent.setup();
    const question = {
      questionId: "650000000000000000000021",
      questionText: "どうすれば夜道を安心して歩けるか？",
      debate: false,
      report: false,
      visual: false,
    };
    vi.mocked(apiClient.hideOpinion)
      .mockResolvedValueOnce(
        ok({
          ...asHidden(darkStation),
          staleOutputs: [{ ...question, debate: true }],
          otherOpinionsStale: false,
          derivedOpinions: [],
        })
      )
      .mockResolvedValueOnce(
        ok({
          ...asHidden(streetlight),
          staleOutputs: [{ ...question, report: true }],
          otherOpinionsStale: true,
          derivedOpinions: [],
        })
      );
    vi.mocked(apiClient.restoreOpinion).mockResolvedValue(
      ok({ ...streetlight, ...NOTHING_STALE_AFTER_RESTORE })
    );
    renderPanel();

    await hide(user, darkStation);
    expect(
      within(await findStaleNotice()).getAllByRole("listitem")
    ).toHaveLength(1);
    await hide(user, streetlight);

    const notice = within(await findStaleNotice());
    expect(
      notice.getAllByRole("listitem").map((item) => item.textContent)
    ).toEqual([
      "「どうすれば夜道を安心して歩けるか？」の論点まとめ・市民意見レポート",
      "「その他の意見」の要約",
    ]);
    expect(notice.getByText(/作り直せません/)).toBeInTheDocument();
    expect(
      notice.getByRole("link", { name: "「重要論点」タブで作り直す" })
    ).toHaveAttribute("href", expect.stringMatching(/\?tab=questions$/));
    expect(
      notice.getByRole("link", { name: "「その他の意見」タブで作り直す" })
    ).toHaveAttribute("href", expect.stringMatching(/\?tab=opinions$/));

    await user.click(
      screen.getByRole("button", {
        name: "「LEDの街灯を増やす」を元に戻す",
      })
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "元に戻す",
      })
    );
    expect(
      await screen.findByText("意見を元に戻しました。")
    ).toBeInTheDocument();
    expect(
      within(await findStaleNotice())
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual(["「どうすれば夜道を安心して歩けるか？」の論点まとめ"]);

    await user.click(screen.getByRole("button", { name: "案内を閉じる" }));
    expect(
      screen.queryByRole("region", { name: "作り直しが必要なもの" })
    ).not.toBeInTheDocument();
  });

  test("非公開にした意見への反応から抽出した意見を案内し、そこから非公開にすると案内から除く", async () => {
    const user = userEvent.setup();
    // 一覧を読み込んだ後に抽出された意見
    const agreed: Opinion = {
      _id: "650000000000000000000014",
      type: "problem",
      statement: "駅前が暗いのは私も怖い",
      createdAt: "2026-12-04T09:00:00.000Z",
      version: 1,
      visibility: "public",
    };
    vi.mocked(apiClient.hideOpinion)
      .mockResolvedValueOnce(
        ok({
          ...asHidden(darkStation),
          ...NOTHING_STALE,
          derivedOpinions: [agreed],
        })
      )
      .mockResolvedValueOnce(ok({ ...asHidden(agreed), ...NOTHING_STALE }));
    renderPanel();

    await hide(user, darkStation);
    const notice = within(
      await screen.findByRole("region", { name: "内容を確かめてほしい意見" })
    );
    expect(notice.getByRole("listitem")).toHaveTextContent(agreed.statement);
    await user.click(
      notice.getByRole("button", { name: /駅前が暗いのは私も怖い/ })
    );
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("radio", { name: "中傷" }));
    await user.click(dialog.getByRole("button", { name: "非公開にする" }));

    expect(apiClient.hideOpinion).toHaveBeenLastCalledWith(
      THEME_ID,
      agreed,
      "defamation"
    );
    expect(await screen.findByText(/うち非公開 3 件/)).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "内容を確かめてほしい意見" })
    ).not.toBeInTheDocument();
  });

  test("一覧の読み直し中と失敗時は、確かめてほしい意見の案内を出さず、読み直せたら残りの意見だけを出す", async () => {
    const user = userEvent.setup();
    const agreed: Opinion = {
      ...darkStation,
      _id: "650000000000000000000014",
      statement: "駅前の暗さは私も心配だ",
    };
    vi.mocked(apiClient.getOpinions).mockResolvedValue(
      ok([agreed, streetlight, darkStation])
    );
    vi.mocked(apiClient.hideOpinion)
      .mockResolvedValueOnce(
        ok({
          ...asHidden(darkStation),
          ...NOTHING_STALE,
          derivedOpinions: [agreed, streetlight],
        })
      )
      .mockResolvedValueOnce(ok({ ...asHidden(agreed), ...NOTHING_STALE }));
    const queryNotice = () =>
      screen.queryByRole("region", { name: "内容を確かめてほしい意見" });
    renderPanel();
    await hide(user, darkStation);
    await user.click(
      within(
        await screen.findByRole("region", { name: "内容を確かめてほしい意見" })
      ).getByRole("button", { name: /駅前の暗さは私も心配だ/ })
    );
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("radio", { name: "中傷" }));
    await user.click(dialog.getByRole("button", { name: "非公開にする" }));
    await screen.findByText(/うち非公開 2 件/);

    // 読み直し中
    let finishLoading: (
      result: Awaited<ReturnType<typeof apiClient.getOpinions>>
    ) => void = () => {};
    vi.mocked(apiClient.getOpinions).mockReturnValueOnce(
      new Promise((resolve) => {
        finishLoading = resolve;
      })
    );
    const reload = screen.getByRole("button", { name: "再読み込み" });
    await user.click(reload);
    expect(reload).toBeDisabled();
    expect(queryNotice()).not.toBeInTheDocument();

    // 失敗
    finishLoading(err(new ApiError(ApiErrorType.SERVER_ERROR, "x", 500)));
    await waitFor(() => expect(reload).toBeEnabled());
    expect(queryNotice()).not.toBeInTheDocument();

    // 成功
    vi.mocked(apiClient.getOpinions).mockResolvedValueOnce(
      ok([asHidden(agreed), streetlight, asHidden(darkStation)])
    );
    await user.click(reload);
    await screen.findByText(/うち非公開 2 件/);
    const notice = queryNotice();
    expect(notice).toHaveTextContent("LEDの街灯を増やす");
    expect(notice).not.toHaveTextContent("駅前の暗さは私も心配だ");
  });

  test("すでに非公開のとき（409）は、サーバーの理由をダイアログに出す", async () => {
    const user = userEvent.setup();
    const message = "この意見はすでに非公開です。一覧を読み直してください。";
    vi.mocked(apiClient.hideOpinion).mockResolvedValue(
      err(new ApiError(ApiErrorType.UNKNOWN_ERROR, message, 409))
    );
    renderPanel();

    await hide(user, darkStation);

    expect(
      await within(screen.getByRole("dialog")).findByRole("alert")
    ).toHaveTextContent(message);
    // やり直せる
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "非公開にする",
      })
    ).toBeEnabled();
  });
});

describe("意見を元に戻す", () => {
  test("確認してから元に戻し、一覧の印を消す", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.restoreOpinion).mockResolvedValue(
      ok({ ...asPublic(neighbour), ...NOTHING_STALE_AFTER_RESTORE })
    );
    renderPanel();

    await user.click(
      await screen.findByRole("button", {
        name: "「隣の山田さんがうるさい」を元に戻す",
      })
    );
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/参加者にまた見える/)).toBeInTheDocument();
    expect(
      dialog.getByText(/文が変わっていたときは、作り直すまで見えません/)
    ).toBeInTheDocument();
    expect(dialog.queryByRole("radio")).not.toBeInTheDocument();
    expect(apiClient.restoreOpinion).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "元に戻す" }));

    expect(
      await screen.findByText("意見を元に戻しました。")
    ).toBeInTheDocument();
    expect(apiClient.restoreOpinion).toHaveBeenCalledWith(THEME_ID, neighbour);
    expect(
      within((await findRows())[2]).queryByText("非公開")
    ).not.toBeInTheDocument();
  });

  test("非公開の間に文が変わっていたら、元に戻した後も、作り直しが必要なものを案内する", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.restoreOpinion).mockResolvedValue(
      ok({
        ...asPublic(neighbour),
        staleOutputs: [
          {
            questionId: "question-1",
            questionText: "どうすれば夜道を安心して歩けるか？",
            debate: true,
            report: false,
            visual: false,
          },
        ],
        otherOpinionsStale: true,
      })
    );
    renderPanel();

    await user.click(
      await screen.findByRole("button", {
        name: "「隣の山田さんがうるさい」を元に戻す",
      })
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "元に戻す",
      })
    );

    expect(
      await screen.findByText(
        "意見を元に戻しました。非公開の間に文が変わったため、作り直しが必要なものがあります。"
      )
    ).toBeInTheDocument();
    expect(
      within(await findStaleNotice())
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual([
      "「どうすれば夜道を安心して歩けるか？」の論点まとめ",
      "「その他の意見」の要約",
    ]);
  });

  test("サーバーの不具合で失敗したら、内部の情報を出さずに失敗を伝える", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.restoreOpinion).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "E11000 mongo", 500))
    );
    renderPanel();

    await user.click(
      await screen.findByRole("button", {
        name: "「隣の山田さんがうるさい」を元に戻す",
      })
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "元に戻す",
      })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "意見を元に戻せませんでした。"
    );
    expect(screen.queryByText(/E11000/)).not.toBeInTheDocument();
  });
});

describe("確認待ちの意見", () => {
  const pendingBench: Opinion = {
    _id: "650000000000000000000021",
    type: "problem",
    statement: "駅前にベンチが無い",
    createdAt: "2026-12-06T09:00:00.000Z",
    version: 3,
    visibility: "pending",
  };
  const pendingToilet: Opinion = {
    _id: "650000000000000000000022",
    type: "solution",
    statement: "駅前にトイレを作る",
    createdAt: "2026-12-05T09:00:00.000Z",
    version: 1,
    visibility: "pending",
  };
  const selectName = ({ statement }: Opinion) =>
    `「${statement}」を公開する意見に選ぶ`;
  const mockOpinions = (...opinions: Opinion[]) =>
    vi.mocked(apiClient.getOpinions).mockResolvedValue(ok(opinions));

  test("件数と印を出し、確認待ちだけに絞り込める", async () => {
    const user = userEvent.setup();
    mockOpinions(pendingBench, pendingToilet, darkStation, neighbour);
    renderPanel();

    expect(
      await screen.findByText(/全 4 件（うち確認待ち 2 件、非公開 1 件）/)
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "確認待ちだけを表示" })
    );

    const rows = await findRows();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(within(row).getByText("確認待ち")).toBeInTheDocument();
    }
  });

  test("選んだ意見だけを、読んだ版とともに公開し、一覧に反映する", async () => {
    const user = userEvent.setup();
    const onVisibilityChanged = vi.fn();
    mockOpinions(pendingBench, pendingToilet, darkStation);
    vi.mocked(apiClient.approveOpinions).mockResolvedValue(
      ok({ approvedIds: [pendingBench._id], skippedIds: [] })
    );
    renderPanel(onVisibilityChanged);

    expect(
      await screen.findByRole("button", { name: "選んだ 0 件を公開する" })
    ).toBeDisabled();
    await user.click(
      screen.getByRole("checkbox", { name: selectName(pendingBench) })
    );
    await user.click(
      screen.getByRole("button", { name: "選んだ 1 件を公開する" })
    );

    expect(apiClient.approveOpinions).toHaveBeenCalledWith(THEME_ID, [
      pendingBench,
    ]);
    expect(await screen.findByText("1 件を公開しました。")).toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: selectName(pendingBench) })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: selectName(pendingToilet) })
    ).not.toBeChecked();
    expect(onVisibilityChanged).toHaveBeenCalledTimes(1);
  });

  test("すべて選んでも、絞り込みで見えなくなった意見は公開しない", async () => {
    const user = userEvent.setup();
    mockOpinions(pendingBench, pendingToilet);
    vi.mocked(apiClient.approveOpinions).mockResolvedValue(
      ok({ approvedIds: [pendingToilet._id], skippedIds: [] })
    );
    renderPanel();

    await user.click(
      await screen.findByRole("checkbox", {
        name: "このページの確認待ち 2 件をすべて選ぶ",
      })
    );
    await user.selectOptions(screen.getByLabelText("種類"), "解決策");
    await user.click(
      screen.getByRole("button", { name: "選んだ 1 件を公開する" })
    );

    expect(apiClient.approveOpinions).toHaveBeenCalledWith(THEME_ID, [
      pendingToilet,
    ]);
  });

  test("読んだ後に文が変わった意見があれば、公開していないことを伝え、一覧を読み直す", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.getOpinions)
      .mockResolvedValueOnce(ok([pendingBench]))
      .mockResolvedValue(
        ok([{ ...pendingBench, statement: "書き換わった文", version: 4 }])
      );
    vi.mocked(apiClient.approveOpinions).mockResolvedValue(
      ok({ approvedIds: [], skippedIds: [pendingBench._id] })
    );
    renderPanel();

    await user.click(
      await screen.findByRole("checkbox", { name: selectName(pendingBench) })
    );
    await user.click(
      screen.getByRole("button", { name: "選んだ 1 件を公開する" })
    );

    expect(await screen.findByText("書き換わった文")).toBeInTheDocument();
    expect(
      screen.getByText(/0 件を公開しました。1 件は、読んだ後に文が変わったか/)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "選んだ 0 件を公開する" })
    ).toBeDisabled();
  });

  test("公開に失敗したら、エラーを出し、選んだままにする", async () => {
    const user = userEvent.setup();
    mockOpinions(pendingBench);
    vi.mocked(apiClient.approveOpinions).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "Internal error", 500))
    );
    renderPanel();

    await user.click(
      await screen.findByRole("checkbox", { name: selectName(pendingBench) })
    );
    await user.click(
      screen.getByRole("button", { name: "選んだ 1 件を公開する" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "意見を公開できませんでした"
    );
    expect(
      screen.getByRole("checkbox", { name: selectName(pendingBench) })
    ).toBeChecked();
  });

  test("公開しないものは、まだ見えていないことを伝えて、非公開にする", async () => {
    const user = userEvent.setup();
    mockOpinions(pendingBench);
    vi.mocked(apiClient.hideOpinion).mockResolvedValue(
      ok({ ...asHidden(pendingBench), ...NOTHING_STALE })
    );
    renderPanel();

    await user.click(
      await screen.findByRole("button", {
        name: `「${pendingBench.statement}」を非公開にする`,
      })
    );
    expect(screen.getByText(/まだ参加者に見えていません/)).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "中傷" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "非公開にする",
      })
    );

    expect(await screen.findByText(/うち非公開 1 件/)).toBeInTheDocument();
  });

  test("確認待ちが無ければ、公開の操作を出さない", async () => {
    mockOpinions(darkStation);
    renderPanel();

    await findRows();
    expect(
      screen.queryByRole("region", { name: "確認待ちの意見の公開" })
    ).not.toBeInTheDocument();
  });
});
