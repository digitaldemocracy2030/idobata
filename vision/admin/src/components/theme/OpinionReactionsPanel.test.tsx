/**
 * OpinionReactionsPanel コンポーネントのユニットテスト
 *
 * 目的: テーマ編集画面の「意見への反応」パネルの振る舞いを検証する（Issue #275）。
 *       - 意見ごとに「私もそう思う」「自分の場合は少し違う」の件数を、「私もそう思う」の多い順に表示すること
 *       - 並べ替えの選択で、順が変わること
 *       - 件数が正確な人数ではないことを伝えること
 *       - 反応が無いとき・読み込みに失敗したときは、その旨を表示すること
 *       - 再読み込みボタンで、最新の件数を表示し直すこと
 *       - 非公開にした意見に印を付け、公開の状態が変わったら読み直すこと（Issue #512）
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type { OpinionReactionSummary } from "../../services/api/types";
import OpinionReactionsPanel from "./OpinionReactionsPanel";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: { getOpinionReactions: vi.fn() },
}));

const THEME_ID = "650000000000000000000001";

/** 反応が付いた意見（API が返す、新しい順） */
const opinions: OpinionReactionSummary[] = [
  {
    type: "solution",
    id: "650000000000000000000013",
    statement: "街灯を増やす",
    createdAt: "2026-12-03T09:00:00.000Z",
    agreeCount: 2,
    differCount: 1,
  },
  {
    type: "problem",
    id: "650000000000000000000012",
    statement: "夜は駅前が暗い",
    createdAt: "2026-12-02T09:00:00.000Z",
    agreeCount: 10,
    differCount: 0,
  },
  {
    type: "otherOpinion",
    id: "650000000000000000000011",
    statement: "駐輪場への要望",
    createdAt: "2026-12-01T09:00:00.000Z",
    agreeCount: 0,
    differCount: 3,
  },
];

/** 表の本文を、行ごとのセルの文の配列にする */
const tableRows = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent)
    );

/** 表に並ぶ意見の文を、上から順に集める */
const listedStatements = () => tableRows().map(([statement]) => statement);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.getOpinionReactions).mockResolvedValue(ok(opinions));
});

describe("OpinionReactionsPanel", () => {
  test("意見ごとの件数を、「私もそう思う」の多い順に表示すること", async () => {
    render(<OpinionReactionsPanel themeId={THEME_ID} />);

    await screen.findByRole("table");
    expect(tableRows()).toEqual([
      ["夜は駅前が暗い", "課題", "10", "0"],
      ["街灯を増やす", "解決策", "2", "1"],
      ["駐輪場への要望", "その他の意見", "0", "3"],
    ]);
    expect(apiClient.getOpinionReactions).toHaveBeenCalledWith(THEME_ID);
    expect(screen.getByText(/正確な人数ではありません/)).toBeInTheDocument();
  });

  test("並べ替えを選ぶと、選んだ順に並ぶこと", async () => {
    const user = userEvent.setup();
    render(<OpinionReactionsPanel themeId={THEME_ID} />);
    await screen.findByRole("table");
    const sortSelect = screen.getByLabelText("並べ替え");

    await user.selectOptions(sortSelect, "「自分の場合は少し違う」の多い順");
    expect(listedStatements()).toEqual([
      "駐輪場への要望",
      "街灯を増やす",
      "夜は駅前が暗い",
    ]);

    await user.selectOptions(sortSelect, "意見の新しい順");
    expect(listedStatements()).toEqual([
      "街灯を増やす",
      "夜は駅前が暗い",
      "駐輪場への要望",
    ]);
  });

  test("非公開にした意見に印を付け、公開の状態が変わったら読み直すこと", async () => {
    const { rerender } = render(
      <OpinionReactionsPanel themeId={THEME_ID} opinionsVersion={0} />
    );
    await screen.findByRole("table");
    expect(screen.queryByText("非公開")).not.toBeInTheDocument();

    vi.mocked(apiClient.getOpinionReactions).mockResolvedValue(
      ok(
        opinions.map((opinion) =>
          opinion.type === "problem"
            ? { ...opinion, visibility: "hidden" as const }
            : opinion
        )
      )
    );
    rerender(<OpinionReactionsPanel themeId={THEME_ID} opinionsVersion={1} />);

    expect(await screen.findByText("非公開")).toBeInTheDocument();
    expect(listedStatements()).toEqual([
      "非公開夜は駅前が暗い",
      "街灯を増やす",
      "駐輪場への要望",
    ]);
  });

  test("反応が付いた意見が無いとき、その旨を表示すること", async () => {
    vi.mocked(apiClient.getOpinionReactions).mockResolvedValue(ok([]));

    render(<OpinionReactionsPanel themeId={THEME_ID} />);

    expect(
      await screen.findByText("まだ反応が付いた意見はありません。")
    ).toBeInTheDocument();
  });

  test("読み込みに失敗したらエラーを表示し、再読み込みで一覧を出せること", async () => {
    vi.mocked(apiClient.getOpinionReactions).mockResolvedValueOnce(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    const user = userEvent.setup();
    render(<OpinionReactionsPanel themeId={THEME_ID} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "意見への反応の読み込みに失敗しました。"
    );

    await user.click(screen.getByRole("button", { name: "再読み込み" }));

    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
