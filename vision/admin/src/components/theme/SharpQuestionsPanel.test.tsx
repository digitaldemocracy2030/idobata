/**
 * テーマ編集画面の重要論点パネル（SharpQuestionsPanel）のテスト
 *
 * 目的:
 *   「気になる」の数（issue #178）: 管理者が、どの重要論点に「気になる」が集まったかを把握できることを検証する。
 *       - 論点ごとに「気になる」の数を表示すること（付いていない論点は 0）
 *       - 数の読み込みに失敗したときは、0 と誤解させずにエラーを表示すること
 *       - 「気になる」の多い順に並べ替えられること。既定の順は変えないこと（Issue #275）
 *   論点ごとの生成ボタン（issue #227）: 押したボタンの論点について生成することを検証する。
 *       - 「イラストまとめ」は、選択中の行に関係なく、押した行の論点について生成すること
 *       - 行の中のボタンは、キーボード（Enter）でも押せること
 *   論点まとめの結果: 会を開く人が、空のまとめに管理画面で気づけることを検証する。
 *       - 論点ごとに、空・作成済み・まだ無いことと、材料にした意見の数・作った日時を表示すること
 *       - 空のまとめがあるときだけ、理由と次にすることを説明すること
 *       - 結果だけを再読み込みできること。読み込みに失敗したら「まだありません」と誤解させないこと
 *   論点の状態の表示（issue #272）: 論点ごとに「下書き」「公開中」「取り下げ済み」を表示することを検証する。
 *       - 下書き・取り下げた論点では、イラストまとめ・論点まとめ・市民意見レポートを生成できないこと
 *       - 論点の状態に合う操作のボタンだけを、行ごとに出すこと（Issue #593）
 *       - 一覧の見出しに、公開中・下書き・取り下げ済みの数を分けて表示すること
 *       - 論点の見出しと文を1つの列にまとめること（長い文で表が縦に伸びないようにするため）
 *   重要論点の作り直し（issue #293）: 再生成で論点が積み上がらないことを検証する。
 *       - 論点が無いときは「生成する」、下書きがあるときは「作り直す」、公開中だけのときは「さらに生成する」を出すこと
 *       - 下書きがあるときは、置き換わる下書きの数を確認ダイアログで伝えてから作り直すこと
 *       - 作り直したら一覧を読み直し、生成中（409）などで断られたらサーバーの理由を表示すること
 *       - 論点一覧を読み込めるまでは生成ボタンを押せないこと（下書きの数を確かめずに作り直さないため）
 *       - 生成中に別のテーマへ切り替えたら、切り替え後のテーマの生成ボタンを押せること
 *   下書きのまとめての公開と破棄（issue #293, #593）: 下書きを公開中の論点に足すことも、入れ替えることもできると検証する。
 *       - 公開中の論点を残す方を選んでおき、入れ替えを選んだときだけ、理由（既定の文あり）を書いて取り下げること
 *       - 公開中の論点が無ければ理由を求めないこと
 *       - 下書きのセットを、元に戻せないことを伝えてから破棄すること
 *       - テーマを切り替えたら確認ダイアログを閉じ、前のテーマの応答を反映しないこと
 *   1件ずつの公開・破棄・取り下げ（Issue #593）: 選んだ論点だけを、確認してから操作できることを検証する。
 *       - 取り下げは、理由を書くまで押せないこと
 *   取り下げた論点の文を伏せる・元に戻す（Issue #596）: 伏せる前に、見えなくなるものと見えたままのものを伝えることを検証する。
 *       - 伏せるのは、理由を書くまで押せないこと。理由に伏せたい内容を書かないよう伝えること
 *       - 伏せた論点には、伏せた日付と理由・元に戻すボタンを出し、文は一覧に残すこと
 *   生成方法の選択（issue #296）: テーマごとに重要論点の生成方法を選び、テーマに保存できることを検証する。
 *       - テーマに保存した方式（選んでいなければ LLM 方式）を選んだ状態で表示すること
 *       - 方式を変えるとテーマに保存し、保存が終わるまで生成ボタンを押せないこと（前の方式で作り直さないため）
 *       - 保存に失敗したら、エラーを表示して選択を元に戻すこと
 *       - 管理者が対処できる理由で生成できなかったとき（422）は、サーバーが返した理由を表示すること
 *   意見の散布図の置き場所（issue #301・#277）: 散布図を、下書きを公開するかを判断する材料として置くことを検証する。
 *       - 下書きがあるときは「下書きの確認」の中に出すこと
 *       - 下書きが無いときは、論点の一覧の下に閉じた形で置くこと
 *       - 論点を生成して一覧を読み直したら、散布図も読み直すこと
 *   使われるモデル（Issue #568）: 選んだ生成方法で使うモデルだけを、決まった場所と一緒に表示することを検証する。
 *   テーマの切り替え: 前のテーマの応答や再読み込みで、新しいテーマの一覧を上書きしないことを検証する。
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type {
  Question,
  QuestionClusterMap,
  QuestionGenerationMethod,
  ResolvedModel,
  Theme,
  ThemeModelSettings,
} from "../../services/api/types";
import SharpQuestionsPanel from "./SharpQuestionsPanel";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getQuestionsByTheme: vi.fn(),
    getThemeModelSettings: vi.fn(),
    getQuestionLikeCounts: vi.fn(),
    getDebateAnalysisSummaries: vi.fn(),
    getQuestionClusterMap: vi.fn(),
    generateQuestions: vi.fn(),
    generateVisualReport: vi.fn(),
    generateDebateAnalysis: vi.fn(),
    publishDraftQuestions: vi.fn(),
    discardDraftQuestions: vi.fn(),
    publishQuestion: vi.fn(),
    discardQuestion: vi.fn(),
    withdrawQuestion: vi.fn(),
    redactQuestion: vi.fn(),
    restoreQuestion: vi.fn(),
    updateTheme: vi.fn(),
  },
}));

const theme: Theme = {
  _id: "650000000000000000000001",
  title: "働き方の見直し",
  description: "これからの働き方について意見を集めます。",
  status: "active",
};

/** 生成したばかりで、まだ公開していない論点 */
const workStyleQuestion: Question = {
  _id: "650000000000000000000011",
  themeId: theme._id,
  tagLine: "在宅と出社の両立",
  questionText: "在宅勤務と出社をどう両立させればよいだろうか？",
  status: "draft",
  createdAt: "2026-11-10T09:00:00.000Z",
  updatedAt: "2026-11-10T09:00:00.000Z",
};
/** 公開中の論点 */
const evaluationQuestion: Question = {
  _id: "650000000000000000000012",
  themeId: theme._id,
  tagLine: "評価への納得感",
  questionText: "評価への納得感を高めるにはどうすればよいだろうか？",
  status: "published",
  createdAt: "2026-11-11T09:00:00.000Z",
  updatedAt: "2026-11-11T09:00:00.000Z",
};

/**
 * パネルを表示する
 *
 * @param questionGenerationMethod - テーマに保存した生成方法（省略時は選んでいないテーマ）
 */
const renderPanel = (questionGenerationMethod?: QuestionGenerationMethod) =>
  render(
    <MemoryRouter>
      <SharpQuestionsPanel
        themeId={theme._id}
        questionGenerationMethod={questionGenerationMethod}
      />
    </MemoryRouter>
  );

/**
 * 押せる状態になった生成ボタンを探す
 *
 * 注意: 論点一覧を読み込むまでは、生成ボタンを押せない（issue #293）
 */
const findEnabledGenerateButton = async (
  name: "生成する" | "作り直す" | "さらに生成する"
) => {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
};

/** 論点の見出しから、その論点の行を探す */
const findQuestionRow = async (tagLine: string) => {
  const cell = await screen.findByText(tagLine);
  const row = cell.closest("tr");
  if (!row) throw new Error(`「${tagLine}」の行が見つかりません`);
  return row;
};

/** 論点の生成に関係する処理で使われるモデル */
const modelSettings: ThemeModelSettings = {
  stages: [
    { id: "question_generation", model: "一括生成のモデル", source: "default" },
    { id: "cluster_stance", model: "立場の判定のモデル", source: "system" },
    {
      id: "question_generation_cluster",
      model: "クラスタごとの生成のモデル",
      source: "theme",
    },
    { id: "linking", model: "紐付けのモデル", source: "system" },
  ].map((stage) => ({
    ...(stage as { id: string } & ResolvedModel),
    inherited: { model: "標準のモデル", source: "system" },
  })),
  embedding: {
    model: "埋め込みのモデル",
    source: "system",
    inherited: { model: "埋め込みのモデル", source: "system" },
    selectableInTheme: false,
    searchableModels: [],
    needsRebuild: false,
  },
};

beforeEach(() => {
  vi.mocked(apiClient.getThemeModelSettings).mockResolvedValue(
    ok(modelSettings)
  );
  vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
    ok([workStyleQuestion, evaluationQuestion])
  );
  vi.mocked(apiClient.getDebateAnalysisSummaries).mockResolvedValue(ok({}));
  // 散布図の記録は無い（LLM 方式で作った論点だけ）。散布図のセクションの中身は QuestionClusterMapSection.test.tsx で検証する
  vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(ok(null));
});

describe("SharpQuestionsPanel の重要論点一覧の「気になる」", () => {
  test("論点ごとに「気になる」の数を表示する", async () => {
    // 前提: 在宅と出社の論点に3件、評価の論点には0件
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(
      ok({ [workStyleQuestion._id]: 3, [evaluationQuestion._id]: 0 })
    );

    renderPanel();

    // 検証: 一覧に「気になる」の列があり、各行に論点の数が出る
    expect(
      await screen.findByRole("columnheader", { name: "気になる" })
    ).toBeInTheDocument();
    const workStyleRow = await findQuestionRow("在宅と出社の両立");
    expect(await within(workStyleRow).findByText("3")).toBeInTheDocument();
    const evaluationRow = await findQuestionRow("評価への納得感");
    expect(await within(evaluationRow).findByText("0")).toBeInTheDocument();
    expect(apiClient.getQuestionLikeCounts).toHaveBeenCalledWith(theme._id);
  });

  test("前の読み込みの応答が後から届いても、新しい読み込みの数を表示し続ける", async () => {
    // 前提: 別のテーマ（福利厚生）に切り替える。前のテーマ（働き方）の数の応答は、
    //       切り替え後のテーマの応答より遅れて届く
    const benefitsTheme: Theme = {
      _id: "650000000000000000000002",
      title: "福利厚生の見直し",
      status: "active",
    };
    const lunchQuestion: Question = {
      _id: "650000000000000000000021",
      themeId: benefitsTheme._id,
      tagLine: "社員食堂",
      questionText:
        "社員食堂をもっと使いやすくするにはどうすればよいだろうか？",
      createdAt: "2026-11-12T09:00:00.000Z",
      updatedAt: "2026-11-12T09:00:00.000Z",
    };
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(
          themeId === benefitsTheme._id ? [lunchQuestion] : [workStyleQuestion]
        )
    );
    let resolveStaleLikeCounts: (counts: Record<string, number>) => void =
      () => {};
    vi.mocked(apiClient.getQuestionLikeCounts).mockImplementation(
      async (themeId) => {
        if (themeId === benefitsTheme._id) {
          return ok({ [lunchQuestion._id]: 7 });
        }
        return ok(
          await new Promise<Record<string, number>>((resolve) => {
            resolveStaleLikeCounts = resolve;
          })
        );
      }
    );

    const { rerender } = renderPanel();
    await screen.findByText("在宅と出社の両立");
    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsTheme._id} />
      </MemoryRouter>
    );
    const lunchRow = await findQuestionRow("社員食堂");
    expect(await within(lunchRow).findByText("7")).toBeInTheDocument();

    // 前のテーマの応答が、ここで遅れて届く
    await act(async () => {
      resolveStaleLikeCounts({ [workStyleQuestion._id]: 3 });
    });

    // 検証: 切り替え後のテーマの数（7）が残る
    expect(within(lunchRow).getByText("7")).toBeInTheDocument();
  });

  test("数の読み込みに失敗したときは、エラーを表示する", async () => {
    // 前提: 「気になる」の数の取得がサーバーエラーで失敗する
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );

    renderPanel();

    // 検証: エラーを表示し、論点の行に 0 を出さない
    expect(
      await screen.findByText("「気になる」の数の読み込みに失敗しました。")
    ).toBeInTheDocument();
    const workStyleRow = await findQuestionRow("在宅と出社の両立");
    expect(within(workStyleRow).queryByText("0")).not.toBeInTheDocument();
    // 検証: 数が無いので、数での並べ替えは選べない
    expect(screen.getByLabelText("並べ替え")).toBeDisabled();
  });

  test("「気になる」の多い順に並べ替え、既定の順に戻せる", async () => {
    // 前提: API が返す順（在宅と出社、評価）と、「気になる」の多い順が逆になっている
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(
      ok({ [workStyleQuestion._id]: 2, [evaluationQuestion._id]: 10 })
    );
    const user = userEvent.setup();
    renderPanel();
    /** 一覧の論点の見出しを、上から順に集める */
    const listedTagLines = () =>
      screen
        .getAllByText(/^(在宅と出社の両立|評価への納得感)$/)
        .map((element) => element.textContent);
    const sortSelect = await screen.findByLabelText("並べ替え");
    await waitFor(() => expect(sortSelect).toBeEnabled());

    // 検証: 最初は API が返した順のまま
    expect(listedTagLines()).toEqual(["在宅と出社の両立", "評価への納得感"]);

    await user.selectOptions(sortSelect, "「気になる」の多い順");
    expect(listedTagLines()).toEqual(["評価への納得感", "在宅と出社の両立"]);

    await user.selectOptions(sortSelect, "作成日時の新しい順");
    expect(listedTagLines()).toEqual(["在宅と出社の両立", "評価への納得感"]);
  });

  test("「気になる」の多い順を選んだ後の読み直しで数を読めなければ、既定の順に戻り、選択の表示もそれに合わせる", async () => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValueOnce(
      ok({ [workStyleQuestion._id]: 2, [evaluationQuestion._id]: 10 })
    );
    const user = userEvent.setup();
    const { rerender } = renderPanel();
    const sortSelect = await screen.findByLabelText("並べ替え");
    await waitFor(() => expect(sortSelect).toBeEnabled());
    await user.selectOptions(sortSelect, "「気になる」の多い順");
    expect(sortSelect).toHaveDisplayValue("「気になる」の多い順");

    // 前提: テーマを切り替えて読み直し、今度は数の読み込みに失敗する
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValueOnce(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId="650000000000000000000002" />
      </MemoryRouter>
    );

    await waitFor(() => expect(sortSelect).toBeDisabled());
    expect(sortSelect).toHaveDisplayValue("作成日時の新しい順");
  });
});

describe("SharpQuestionsPanel の論点ごとの生成ボタン", () => {
  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    vi.mocked(apiClient.generateVisualReport).mockResolvedValue(
      ok({ message: "生成を開始しました" })
    );
    vi.mocked(apiClient.generateDebateAnalysis).mockResolvedValue(
      ok({ message: "生成を開始しました" })
    );
  });

  test("どの行も選ばずにイラストまとめを押すと、押した行の論点について生成する", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(
      await screen.findByRole("button", {
        name: "「評価への納得感」のイラストまとめを更新する",
      })
    );

    // 検証: 押した行（評価への納得感）の論点で生成を始める
    expect(apiClient.generateVisualReport).toHaveBeenCalledTimes(1);
    expect(apiClient.generateVisualReport).toHaveBeenCalledWith(
      theme._id,
      evaluationQuestion._id
    );
  });

  test("別の行を選んでいても、押した行の論点について生成する", async () => {
    // 前提: 先に「在宅と出社の両立」の行を選んでおく
    const user = userEvent.setup();
    renderPanel();
    await user.click(await findQuestionRow("在宅と出社の両立"));

    await user.click(
      screen.getByRole("button", {
        name: "「評価への納得感」のイラストまとめを更新する",
      })
    );

    // 検証: 選んでいた行ではなく、押した行の論点で生成を始める
    expect(apiClient.generateVisualReport).toHaveBeenCalledWith(
      theme._id,
      evaluationQuestion._id
    );
  });

  test("行の中のボタンは、キーボードの Enter でも押せる", async () => {
    const user = userEvent.setup();
    renderPanel();

    // 前提: 論点まとめのボタンにフォーカスを移す
    const debateButton = await screen.findByRole("button", {
      name: "「評価への納得感」の論点まとめを更新する",
    });
    debateButton.focus();
    await user.keyboard("{Enter}");

    // 検証: ボタンの操作として、その論点の論点まとめの生成を始める
    expect(apiClient.generateDebateAnalysis).toHaveBeenCalledWith(
      theme._id,
      evaluationQuestion._id
    );
  });

  test("下書きの論点では、イラストまとめ・論点まとめ・市民意見レポートを生成できない", async () => {
    renderPanel();
    const row = await findQuestionRow("在宅と出社の両立");

    // 検証: 下書きの論点の生成ボタンはすべて押せない（公開してから生成する）
    for (const name of ["イラストまとめ", "論点まとめ", "市民意見レポート"]) {
      expect(
        within(row).getByRole("button", {
          name: `「在宅と出社の両立」の${name}を更新する`,
        })
      ).toBeDisabled();
    }
  });
});

describe("SharpQuestionsPanel の論点まとめの結果", () => {
  const emptySummary = {
    isEmpty: true,
    opinionCount: 3,
    createdAt: "2026-12-27T17:50:00.000Z",
  };

  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
  });

  test("空のまとめには、意見の数と作った日時を添えて「空」と出し、理由を説明する", async () => {
    vi.mocked(apiClient.getDebateAnalysisSummaries).mockResolvedValue(
      ok({ [evaluationQuestion._id]: emptySummary })
    );
    renderPanel();

    const row = await findQuestionRow("評価への納得感");
    expect(
      await within(row).findByText("空（合意点・対立点なし）")
    ).toBeInTheDocument();
    // 日時は日本時間で出す
    expect(
      within(row).getByText("意見 3 件・12月28日 02:50")
    ).toBeInTheDocument();
    expect(
      screen.getByText(/意見が少ないうちは空になりやすい/)
    ).toBeInTheDocument();
    // まとめをまだ作っていない論点は、空とは分けて出す
    expect(
      within(await findQuestionRow("在宅と出社の両立")).getByText(
        "まだありません"
      )
    ).toBeInTheDocument();
  });

  test("中身のあるまとめは「作成済み」と出し、空の説明は出さない", async () => {
    vi.mocked(apiClient.getDebateAnalysisSummaries).mockResolvedValue(
      ok({ [evaluationQuestion._id]: { ...emptySummary, isEmpty: false } })
    );
    renderPanel();

    const row = await findQuestionRow("評価への納得感");
    expect(await within(row).findByText("作成済み")).toBeInTheDocument();
    expect(screen.queryByText(/空になりやすい/)).not.toBeInTheDocument();
  });

  test("再読み込みを押すと、論点一覧は読み直さずに、新しい結果を出す", async () => {
    const user = userEvent.setup();
    renderPanel();
    const row = await findQuestionRow("評価への納得感");
    expect(await within(row).findByText("まだありません")).toBeInTheDocument();

    vi.mocked(apiClient.getDebateAnalysisSummaries).mockResolvedValue(
      ok({ [evaluationQuestion._id]: emptySummary })
    );
    vi.mocked(apiClient.getQuestionsByTheme).mockClear();
    await user.click(
      screen.getByRole("button", { name: "論点まとめの結果を再読み込み" })
    );

    expect(
      await within(row).findByText("空（合意点・対立点なし）")
    ).toBeInTheDocument();
    expect(apiClient.getQuestionsByTheme).not.toHaveBeenCalled();
  });

  test("読み込みに失敗したら、エラーを出し、「まだありません」とは出さない", async () => {
    vi.mocked(apiClient.getDebateAnalysisSummaries).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    renderPanel();

    expect(
      await screen.findByText("論点まとめの結果の読み込みに失敗しました。")
    ).toBeInTheDocument();
    await findQuestionRow("評価への納得感");
    expect(screen.queryByText("まだありません")).not.toBeInTheDocument();
  });
});

describe("SharpQuestionsPanel のテーマの切り替え", () => {
  /** 福利厚生の見直しのテーマ（切り替え先） */
  const benefitsThemeId = "650000000000000000000002";
  const lunchQuestion: Question = {
    _id: "650000000000000000000021",
    themeId: benefitsThemeId,
    tagLine: "社員食堂",
    questionText: "社員食堂をもっと使いやすくするにはどうすればよいだろうか？",
    createdAt: "2026-11-12T09:00:00.000Z",
    updatedAt: "2026-11-12T09:00:00.000Z",
  };

  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("前のテーマの論点一覧が後から届いても、切り替え後のテーマの一覧を表示し続ける", async () => {
    // 前提: 働き方のテーマの一覧は、切り替え後のテーマの一覧より遅れて届く
    let resolveStaleQuestions: (questions: Question[]) => void = () => {};
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) => {
        if (themeId === benefitsThemeId) return ok([lunchQuestion]);
        return ok(
          await new Promise<Question[]>((resolve) => {
            resolveStaleQuestions = resolve;
          })
        );
      }
    );

    const { rerender } = renderPanel();
    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} />
      </MemoryRouter>
    );
    expect(await screen.findByText("社員食堂")).toBeInTheDocument();

    // 前のテーマの一覧が、ここで遅れて届く
    await act(async () => {
      resolveStaleQuestions([workStyleQuestion]);
    });

    // 検証: 切り替え後のテーマの一覧が残り、前のテーマの論点は出ない
    expect(screen.getByText("社員食堂")).toBeInTheDocument();
    expect(screen.queryByText("在宅と出社の両立")).not.toBeInTheDocument();
  });

  test("作り直しの応答が別のテーマに切り替えた後に届いたら、前のテーマを読み直さない", async () => {
    // 前提: 働き方のテーマには公開中の論点だけがあり（確認ダイアログを出さずに作り直す）、
    //       作り直しの応答は、別のテーマに切り替えた後に届く
    let resolveGeneration: () => void = () => {};
    vi.mocked(apiClient.generateQuestions).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveGeneration = () =>
            resolve(
              ok({
                message: "作り直しました",
                savedCount: 1,
                replacedDraftCount: 0,
              })
            );
        })
    );
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(themeId === benefitsThemeId ? [lunchQuestion] : [evaluationQuestion])
    );
    const countWorkStyleFetches = () =>
      vi
        .mocked(apiClient.getQuestionsByTheme)
        .mock.calls.filter(([themeId]) => themeId === theme._id).length;
    const user = userEvent.setup();

    const { rerender } = renderPanel();
    await user.click(await findEnabledGenerateButton("さらに生成する"));
    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} />
      </MemoryRouter>
    );
    await screen.findByText("社員食堂");
    await act(async () => {
      resolveGeneration();
    });

    // 検証: 前のテーマの読み直しは増えず（最初の1回だけ）、切り替え後のテーマの一覧と画面が残る
    expect(countWorkStyleFetches()).toBe(1);
    expect(screen.getByText("社員食堂")).toBeInTheDocument();
    expect(screen.queryByText(/作り直しました/)).not.toBeInTheDocument();
  });
});

describe("SharpQuestionsPanel の論点の状態の表示（issue #272）", () => {
  /** 管理者が取り下げた論点 */
  const withdrawnQuestion: Question = {
    _id: "650000000000000000000013",
    themeId: theme._id,
    tagLine: "評価面談の廃止",
    questionText: "評価面談を廃止するべきだろうか？",
    status: "withdrawn",
    withdrawal: {
      reason: "ほかの論点と内容が重なっているため",
      // 日本時間の 2026年12月1日 10時
      withdrawnAt: "2026-12-01T01:00:00.000Z",
    },
    createdAt: "2026-11-12T09:00:00.000Z",
    updatedAt: "2026-12-01T01:00:00.000Z",
  };

  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
  });

  test("論点ごとに、下書きか公開中かを表示する", async () => {
    renderPanel();

    expect(
      within(await findQuestionRow("在宅と出社の両立")).getByText("下書き")
    ).toBeInTheDocument();
    expect(
      within(await findQuestionRow("評価への納得感")).getByText("公開中")
    ).toBeInTheDocument();
  });

  test("状態を持たない以前の論点は、公開中として表示する", async () => {
    // 前提: 下書きの仕組みより前に生成した論点（状態を持たない）
    const { status: _status, ...legacyQuestion } = evaluationQuestion;
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([legacyQuestion])
    );
    renderPanel();

    expect(
      within(await findQuestionRow("評価への納得感")).getByText("公開中")
    ).toBeInTheDocument();
  });

  test("下書きには公開・破棄、公開中の論点には取り下げのボタンだけを出す（Issue #593）", async () => {
    renderPanel();
    const draftRow = within(await findQuestionRow("在宅と出社の両立"));
    const activeRow = within(await findQuestionRow("評価への納得感"));
    const actionNames = (row: typeof draftRow) =>
      row
        .getAllByRole("button")
        .map((button) => button.textContent)
        .filter((name) => name !== "更新する");

    expect(actionNames(draftRow)).toEqual(["公開する", "破棄する"]);
    expect(actionNames(activeRow)).toEqual(["取り下げる"]);
  });

  test("一覧の見出しに、公開中・下書き・取り下げ済みの論点の数を分けて表示する", async () => {
    // 前提: 下書き1件（在宅と出社）、公開中1件（評価）、取り下げ済み1件（評価面談）
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([workStyleQuestion, evaluationQuestion, withdrawnQuestion])
    );
    renderPanel();

    const heading = await screen.findByRole("heading", {
      name: /重要論点一覧/,
    });
    await waitFor(() =>
      expect(heading).toHaveTextContent(
        "公開中 1 件・下書き 1 件・取り下げ済み 1 件"
      )
    );
  });

  test("論点の見出しと文を1つの列にまとめ、「見出し」の列は出さない（表を見やすくするため）", async () => {
    renderPanel();
    const row = await findQuestionRow("在宅と出社の両立");

    expect(screen.queryByRole("columnheader", { name: "見出し" })).toBeNull();
    // 検証: 見出しと論点の文が、同じセルに入っている
    const cell = within(row).getByText("在宅と出社の両立").closest("td");
    expect(cell).toHaveTextContent(workStyleQuestion.questionText);
  });

  test("生成した論点が下書きになり、公開するまで参加者に表示されないことを、生成ボタンのそばで伝える", async () => {
    renderPanel();

    expect(
      await screen.findByText(
        /生成した論点は下書きになり、公開するまで参加者には表示されません/
      )
    ).toBeInTheDocument();
  });

  test("取り下げた論点は「取り下げ済み」と、取り下げの理由・日付を表示し、生成ボタンを押せない", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([workStyleQuestion, evaluationQuestion, withdrawnQuestion])
    );
    renderPanel();
    const row = await findQuestionRow("評価面談の廃止");

    expect(within(row).getByText("取り下げ済み")).toBeInTheDocument();
    expect(
      within(row).getByText(/ほかの論点と内容が重なっているため/)
    ).toBeInTheDocument();
    expect(within(row).getByText(/2026年12月1日/)).toBeInTheDocument();
    expect(
      within(row).getByRole("button", {
        name: "「評価面談の廃止」の論点まとめを更新する",
      })
    ).toBeDisabled();
  });
});

describe("SharpQuestionsPanel の重要論点の作り直し（issue #293）", () => {
  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    vi.mocked(apiClient.generateQuestions).mockReset();
    vi.mocked(apiClient.generateQuestions).mockResolvedValue(
      ok({
        message: "Sharp questions regenerated successfully.",
        savedCount: 6,
        replacedDraftCount: 1,
      })
    );
  });

  test("論点が無いときは「生成する」を出し、確認なしで生成する", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(ok([]));
    const user = userEvent.setup();
    renderPanel();

    await user.click(await findEnabledGenerateButton("生成する"));

    expect(apiClient.generateQuestions).toHaveBeenCalledWith(theme._id);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("下書きがあるときは「作り直す」だけを出し、「さらに生成する」は出さない", async () => {
    renderPanel();

    expect(
      await screen.findByRole("button", { name: "作り直す" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "さらに生成する" })
    ).not.toBeInTheDocument();
  });

  test("下書きがあるときは、置き換わる下書きの数を確認ダイアログで伝えてから作り直し、一覧を読み直す", async () => {
    // 前提: 下書き1件（在宅と出社）と公開中1件（評価）がある。作り直すと新しい下書きに置き換わる
    const regeneratedQuestion: Question = {
      ...workStyleQuestion,
      _id: "650000000000000000000031",
      tagLine: "出社日の決め方",
      questionText: "出社する日を、チームでどう決めればよいだろうか？",
    };
    const user = userEvent.setup();
    renderPanel();
    await user.click(await findEnabledGenerateButton("作り直す"));

    // 検証: 生成する前に、下書き1件が置き換わり、公開中の論点は残ることを伝える
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/下書き 1 件/)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/公開中の論点はそのまま残ります/)
    ).toBeInTheDocument();
    expect(apiClient.generateQuestions).not.toHaveBeenCalled();

    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([regeneratedQuestion, evaluationQuestion])
    );
    await user.click(within(dialog).getByRole("button", { name: "作り直す" }));

    // 検証: 作り直した後、ダイアログを閉じ、読み直した一覧で古い下書きが新しい論点に置き換わる
    expect(apiClient.generateQuestions).toHaveBeenCalledWith(theme._id);
    expect(await screen.findByText("出社日の決め方")).toBeInTheDocument();
    expect(screen.queryByText("在宅と出社の両立")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByText(/新しい論点 6 件.*置き換えた下書き 1 件/)
    ).toBeInTheDocument();
  });

  test("確認ダイアログで「キャンセル」を押すと、作り直さない", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(await findEnabledGenerateButton("作り直す"));
    const dialog = await screen.findByRole("dialog");

    await user.click(
      within(dialog).getByRole("button", { name: "キャンセル" })
    );

    expect(apiClient.generateQuestions).not.toHaveBeenCalled();
  });

  test("論点一覧を読み込むまでは、生成ボタンを押せない", async () => {
    // 前提: 論点一覧の応答がまだ届いていない
    vi.mocked(apiClient.getQuestionsByTheme).mockReturnValue(
      new Promise(() => {})
    );
    renderPanel();

    expect(
      await screen.findByRole("button", { name: "生成する" })
    ).toBeDisabled();
  });

  test("論点一覧の読み込みに失敗したら、生成ボタンを押せない", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    renderPanel();

    await screen.findByText("重要論点の読み込みに失敗しました。");
    expect(screen.getByRole("button", { name: "生成する" })).toBeDisabled();
  });

  test("生成中に別のテーマへ切り替えたら、切り替え後のテーマの生成ボタンを押せる", async () => {
    // 前提: 働き方のテーマの生成は、応答がまだ届いていない
    const benefitsThemeId = "650000000000000000000002";
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(themeId === benefitsThemeId ? [] : [evaluationQuestion])
    );
    vi.mocked(apiClient.generateQuestions).mockReturnValue(
      new Promise(() => {})
    );
    const user = userEvent.setup();
    const { rerender } = renderPanel();
    await user.click(await findEnabledGenerateButton("さらに生成する"));
    expect(screen.getByRole("button", { name: /生成中/ })).toBeDisabled();

    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} />
      </MemoryRouter>
    );

    // 検証: 切り替え後のテーマ（論点なし）の「生成する」が押せる
    expect(await findEnabledGenerateButton("生成する")).toBeEnabled();
  });

  test("下書きが無く公開中の論点だけのときは「さらに生成する」を出し、確認なしで生成する", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([evaluationQuestion])
    );
    const user = userEvent.setup();
    renderPanel();

    await user.click(await findEnabledGenerateButton("さらに生成する"));

    expect(apiClient.generateQuestions).toHaveBeenCalledWith(theme._id);
  });

  test("ほかの生成が進行中で断られたとき（409）は、サーバーが返した理由を表示する", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([evaluationQuestion])
    );
    vi.mocked(apiClient.generateQuestions).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "このテーマの重要論点を生成中です。生成が終わってからやり直してください。",
          409
        )
      )
    );
    const user = userEvent.setup();
    renderPanel();

    await user.click(await findEnabledGenerateButton("さらに生成する"));

    expect(
      await screen.findByText(
        "このテーマの重要論点を生成中です。生成が終わってからやり直してください。"
      )
    ).toBeInTheDocument();
  });

  test("管理者が対処できる理由で生成できなかったとき（422）は、サーバーが返した理由を表示する（issue #296）", async () => {
    // 前提: クラスタリング方式で、課題が少なく論点を作れない
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([evaluationQuestion])
    );
    vi.mocked(apiClient.generateQuestions).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "課題が4件未満のため、クラスタに分けられません（3件）",
          422
        )
      )
    );
    const user = userEvent.setup();
    renderPanel("clustering");

    await user.click(await findEnabledGenerateButton("さらに生成する"));

    expect(
      await screen.findByText(
        "課題が4件未満のため、クラスタに分けられません（3件）"
      )
    ).toBeInTheDocument();
  });

  test("生成に失敗したときは、失敗したことを表示する", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([evaluationQuestion])
    );
    vi.mocked(apiClient.generateQuestions).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    const user = userEvent.setup();
    renderPanel();

    await user.click(await findEnabledGenerateButton("さらに生成する"));

    expect(
      await screen.findByText(/重要論点の生成に失敗しました。/)
    ).toBeInTheDocument();
  });
});

describe("SharpQuestionsPanel の下書きのセットのまとめての公開と破棄（issue #293）", () => {
  /** 作り直した2件目の下書き */
  const scheduleQuestion: Question = {
    ...workStyleQuestion,
    _id: "650000000000000000000031",
    tagLine: "出社日の決め方",
    questionText: "出社する日を、チームでどう決めればよいだろうか？",
  };

  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    vi.mocked(apiClient.publishDraftQuestions).mockReset();
    vi.mocked(apiClient.publishDraftQuestions).mockResolvedValue(
      ok({
        message: "Draft questions published successfully",
        publishedCount: 2,
        withdrawnCount: 1,
      })
    );
    vi.mocked(apiClient.discardDraftQuestions).mockReset();
    vi.mocked(apiClient.discardDraftQuestions).mockResolvedValue(
      ok({
        message: "Draft questions discarded successfully",
        discardedCount: 2,
      })
    );
    // 前提: 下書きのセット2件（在宅と出社・出社日）と、公開中の論点1件（評価）がある
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([workStyleQuestion, scheduleQuestion, evaluationQuestion])
    );
  });

  test("下書きが無ければ、まとめて公開・破棄のボタンを出さない", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([evaluationQuestion])
    );
    renderPanel();
    await findQuestionRow("評価への納得感");

    expect(
      screen.queryByRole("button", { name: "下書きをまとめて公開" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "下書きをまとめて破棄" })
    ).toBeNull();
  });

  test("「入れ替える」を選ぶと、公開中の論点の件数と、取り下げの理由の欄を出す", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(
      await screen.findByRole("button", { name: "下書きをまとめて公開" })
    );

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/下書き 2 件をまとめて公開/)
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/いま公開中の論点 1 件/)
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: /入れ替える/ }));
    // 検証: 取り下げの理由には、既定の文が入っている
    expect(within(dialog).getByLabelText("取り下げの理由")).toHaveValue(
      "論点を作り直したため"
    );
  });

  test("「入れ替える」を選んで公開すると、書いた理由で公開中の論点を取り下げ、一覧を読み直す", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(
      await screen.findByRole("button", { name: "下書きをまとめて公開" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("radio", { name: /入れ替える/ }));
    const reasonInput = within(dialog).getByLabelText("取り下げの理由");
    await user.clear(reasonInput);
    await user.type(reasonInput, "意見の集まり方が変わったため");
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([
        { ...workStyleQuestion, status: "published" },
        { ...scheduleQuestion, status: "published" },
        { ...evaluationQuestion, status: "withdrawn" },
      ])
    );

    await user.click(within(dialog).getByRole("button", { name: "公開する" }));

    expect(apiClient.publishDraftQuestions).toHaveBeenCalledWith(
      theme._id,
      "replace",
      "意見の集まり方が変わったため"
    );
    expect(
      await within(await findQuestionRow("出社日の決め方")).findByText("公開中")
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("入れ替えるときは、理由が空白だけなら「公開する」を押せない", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(
      await screen.findByRole("button", { name: "下書きをまとめて公開" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("radio", { name: /入れ替える/ }));

    await user.clear(within(dialog).getByLabelText("取り下げの理由"));
    await user.type(within(dialog).getByLabelText("取り下げの理由"), "   ");

    expect(
      within(dialog).getByRole("button", { name: "公開する" })
    ).toBeDisabled();
  });

  test("公開中の論点が無いとき（最初の公開）は、理由を求めずに公開する", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([workStyleQuestion, scheduleQuestion])
    );
    const user = userEvent.setup();
    renderPanel();
    await user.click(
      await screen.findByRole("button", { name: "下書きをまとめて公開" })
    );
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).queryByLabelText("取り下げの理由")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "公開する" }));

    expect(apiClient.publishDraftQuestions).toHaveBeenCalledWith(
      theme._id,
      "add"
    );
  });

  test("選ばずに公開すると、公開中の論点を残して追加する（元に戻せない取り下げを、選ばないと起こさないため）", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(
      await screen.findByRole("button", { name: "下書きをまとめて公開" })
    );
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByRole("radio", { name: /残して/ })).toBeChecked();
    expect(within(dialog).queryByLabelText("取り下げの理由")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "公開する" }));

    expect(apiClient.publishDraftQuestions).toHaveBeenCalledWith(
      theme._id,
      "add"
    );
  });

  test("公開がサーバーの決まりで断られたとき（409）は、ダイアログにサーバーが返した理由を表示する", async () => {
    vi.mocked(apiClient.publishDraftQuestions).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "このテーマの重要論点の作り直し・公開・破棄のいずれかが進行中です。終わってからやり直してください。",
          409
        )
      )
    );
    const user = userEvent.setup();
    renderPanel();
    await user.click(
      await screen.findByRole("button", { name: "下書きをまとめて公開" })
    );
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "公開する" }));

    expect(
      await within(dialog).findByText(
        /作り直し・公開・破棄のいずれかが進行中です/
      )
    ).toBeInTheDocument();
  });

  test("公開に失敗したときは、ダイアログにエラーを表示する", async () => {
    vi.mocked(apiClient.publishDraftQuestions).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    const user = userEvent.setup();
    renderPanel();
    await user.click(
      await screen.findByRole("button", { name: "下書きをまとめて公開" })
    );
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "公開する" }));

    expect(
      await within(dialog).findByText(/重要論点の公開に失敗しました。/)
    ).toBeInTheDocument();
  });

  test("「破棄する」を押すと、下書きのセットを破棄して一覧を読み直す。元に戻せないことと公開中の論点は残ることを伝える", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(
      await screen.findByRole("button", { name: "下書きをまとめて破棄" })
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/下書き 2 件を破棄/)).toBeInTheDocument();
    expect(within(dialog).getByText(/元に戻せません/)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/公開中の論点はそのまま残ります/)
    ).toBeInTheDocument();
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([evaluationQuestion])
    );

    await user.click(within(dialog).getByRole("button", { name: "破棄する" }));

    expect(apiClient.discardDraftQuestions).toHaveBeenCalledWith(theme._id);
    await waitFor(() =>
      expect(screen.queryByText("在宅と出社の両立")).not.toBeInTheDocument()
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("確認ダイアログで「キャンセル」を押すと、公開も破棄もしない", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(
      await screen.findByRole("button", { name: "下書きをまとめて破棄" })
    );
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "キャンセル",
      })
    );

    expect(apiClient.discardDraftQuestions).not.toHaveBeenCalled();
    expect(apiClient.publishDraftQuestions).not.toHaveBeenCalled();
  });

  test("確認ダイアログを開いたまま別のテーマに切り替えると、ダイアログを閉じる", async () => {
    const benefitsThemeId = "650000000000000000000002";
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(
          themeId === benefitsThemeId
            ? []
            : [workStyleQuestion, evaluationQuestion]
        )
    );
    const user = userEvent.setup();
    const { rerender } = renderPanel();
    await user.click(
      await screen.findByRole("button", { name: "下書きをまとめて公開" })
    );
    await screen.findByRole("dialog");

    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} />
      </MemoryRouter>
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
  });

  test("公開の応答が別のテーマに切り替えた後に届いても、前のテーマを読み直さない", async () => {
    const benefitsThemeId = "650000000000000000000002";
    let resolvePublication: () => void = () => {};
    vi.mocked(apiClient.publishDraftQuestions).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePublication = () =>
            resolve(
              ok({
                message: "Draft questions published successfully",
                publishedCount: 1,
                withdrawnCount: 1,
              })
            );
        })
    );
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(
          themeId === benefitsThemeId
            ? []
            : [workStyleQuestion, evaluationQuestion]
        )
    );
    const countWorkStyleFetches = () =>
      vi
        .mocked(apiClient.getQuestionsByTheme)
        .mock.calls.filter(([themeId]) => themeId === theme._id).length;
    const user = userEvent.setup();
    const { rerender } = renderPanel();
    await user.click(
      await screen.findByRole("button", { name: "下書きをまとめて公開" })
    );
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "公開する",
      })
    );

    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} />
      </MemoryRouter>
    );
    await act(async () => {
      resolvePublication();
    });

    expect(countWorkStyleFetches()).toBe(1);
  });
});

describe("SharpQuestionsPanel の1件ずつの公開・破棄・取り下げ（Issue #593）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([workStyleQuestion, evaluationQuestion])
    );
    const done = ok({ message: "Question updated successfully" });
    vi.mocked(apiClient.publishQuestion).mockResolvedValue(done);
    vi.mocked(apiClient.discardQuestion).mockResolvedValue(done);
    vi.mocked(apiClient.withdrawQuestion).mockResolvedValue(done);
  });

  /** 行のボタンを押して、確認ダイアログを開く */
  const openDialog = async (buttonName: string) => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole("button", { name: buttonName }));
    return { user, dialog: within(await screen.findByRole("dialog")) };
  };

  test("下書きを1件だけ公開し、一覧を読み直す", async () => {
    const { user, dialog } = await openDialog("「在宅と出社の両立」を公開する");
    expect(apiClient.publishQuestion).not.toHaveBeenCalled();

    await user.click(dialog.getByRole("button", { name: "公開する" }));

    expect(apiClient.publishQuestion).toHaveBeenCalledWith(
      theme._id,
      workStyleQuestion._id
    );
    expect(
      await screen.findByText("「在宅と出社の両立」を公開しました。")
    ).toBeInTheDocument();
    expect(apiClient.getQuestionsByTheme).toHaveBeenCalledTimes(2);
    expect(apiClient.publishDraftQuestions).not.toHaveBeenCalled();
  });

  test("下書きを1件だけ破棄する。元に戻せないことを伝える", async () => {
    const { user, dialog } = await openDialog("「在宅と出社の両立」を破棄する");
    expect(dialog.getByText(/元に戻せません/)).toBeInTheDocument();

    await user.click(dialog.getByRole("button", { name: "破棄する" }));

    expect(apiClient.discardQuestion).toHaveBeenCalledWith(
      theme._id,
      workStyleQuestion._id
    );
    expect(apiClient.discardDraftQuestions).not.toHaveBeenCalled();
  });

  test("公開中の論点は、理由を書くまで取り下げられず、理由が参加者に見えることを伝える", async () => {
    const { user, dialog } = await openDialog("「評価への納得感」を取り下げる");
    expect(dialog.getByText(/参加者にも表示します/)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "取り下げる" })).toBeDisabled();

    await user.type(
      dialog.getByLabelText("取り下げの理由"),
      " ほかの論点と重なるため "
    );
    await user.click(dialog.getByRole("button", { name: "取り下げる" }));

    expect(apiClient.withdrawQuestion).toHaveBeenCalledWith(
      theme._id,
      evaluationQuestion._id,
      "ほかの論点と重なるため"
    );
  });

  test("サーバーの決まりで断られたとき（409）は、ダイアログに理由を表示する", async () => {
    vi.mocked(apiClient.publishQuestion).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "この論点は下書きではありません。一覧を読み直してください。",
          409
        )
      )
    );
    const { user, dialog } = await openDialog("「在宅と出社の両立」を公開する");

    await user.click(dialog.getByRole("button", { name: "公開する" }));

    expect(
      await dialog.findByText(/この論点は下書きではありません/)
    ).toBeInTheDocument();
  });
});

describe("SharpQuestionsPanel の取り下げた論点の文を伏せる操作（Issue #596）", () => {
  const withdrawnQuestion: Question = {
    ...evaluationQuestion,
    status: "withdrawn",
    withdrawal: {
      reason: "内容を見直すため",
      withdrawnAt: "2026-12-01T01:00:00.000Z",
    },
  };
  const redaction = {
    reason: "個人を特定できる内容が含まれていたため",
    // 日本時間の 2026年12月2日 10時
    redactedAt: "2026-12-02T01:00:00.000Z",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    const done = ok({ message: "Question updated successfully" });
    vi.mocked(apiClient.redactQuestion).mockResolvedValue(done);
    vi.mocked(apiClient.restoreQuestion).mockResolvedValue(done);
  });

  const renderWith = async (question: Question) => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(ok([question]));
    const user = userEvent.setup();
    renderPanel();
    const row = within(await findQuestionRow("評価への納得感"));
    return { user, row };
  };

  test("理由を書くまで伏せられず、理由に伏せたい内容を書かないよう伝える", async () => {
    const { user, row } = await renderWith(withdrawnQuestion);
    await user.click(
      row.getByRole("button", { name: "「評価への納得感」の文を伏せる" })
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByText(/伏せたい内容は書かないでください/)
    ).toBeInTheDocument();
    const confirm = dialog.getByRole("button", { name: "文を伏せる" });
    expect(confirm).toBeDisabled();

    await user.type(
      dialog.getByLabelText("伏せる理由"),
      ` ${redaction.reason} `
    );
    await user.click(confirm);

    expect(apiClient.redactQuestion).toHaveBeenCalledWith(
      theme._id,
      withdrawnQuestion._id,
      redaction.reason
    );
    expect(
      await screen.findByText("「評価への納得感」の文を伏せました。")
    ).toBeInTheDocument();
    expect(apiClient.getQuestionsByTheme).toHaveBeenCalledTimes(2);
  });

  test("伏せた論点には、文を残したまま、伏せた日付と理由を出し、元に戻せる", async () => {
    const { user, row } = await renderWith({ ...withdrawnQuestion, redaction });
    expect(row.getByText(evaluationQuestion.questionText)).toBeInTheDocument();
    expect(row.getByText("文を伏せています")).toBeInTheDocument();
    expect(row.getByText(/2026年12月2日/)).toHaveTextContent(redaction.reason);
    expect(row.queryByRole("button", { name: /文を伏せる/ })).toBeNull();

    await user.click(
      row.getByRole("button", { name: "「評価への納得感」の文を元に戻す" })
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByRole("textbox")).toBeNull();
    await user.click(dialog.getByRole("button", { name: "元に戻す" }));

    expect(apiClient.restoreQuestion).toHaveBeenCalledWith(
      theme._id,
      withdrawnQuestion._id
    );
  });

  test("元に戻した論点は、伏せていない論点として表示する", async () => {
    const { row } = await renderWith({
      ...withdrawnQuestion,
      redaction: { ...redaction, restoredAt: "2026-12-03T01:00:00.000Z" },
    });

    expect(row.queryByText("文を伏せています")).toBeNull();
    expect(
      row.getByRole("button", { name: "「評価への納得感」の文を伏せる" })
    ).toBeInTheDocument();
  });
});

describe("SharpQuestionsPanel の生成方法の選択（issue #296）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([workStyleQuestion])
    );
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
  });

  test("生成方法を選んでいないテーマでは、LLM 方式を選んだ状態で表示する", async () => {
    renderPanel();

    expect(
      await screen.findByRole("combobox", { name: "生成方法" })
    ).toHaveValue("llm");
  });

  test("テーマに保存した生成方法を選んだ状態で表示し、その方式の向き・不向きを伝える", async () => {
    renderPanel("clustering");

    expect(
      await screen.findByRole("combobox", { name: "生成方法" })
    ).toHaveValue("clustering");
    // クラスタリング方式は、課題が少ないと論点を作れないことを伝える
    expect(screen.getByText(/課題が4件未満/)).toBeInTheDocument();
  });

  test("生成方法を変えると、テーマに保存する", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(
      ok({ ...theme, questionGenerationMethod: "clustering" })
    );
    renderPanel();

    await user.selectOptions(
      await screen.findByRole("combobox", { name: "生成方法" }),
      "clustering"
    );

    // 検証: 選んだ方式だけをテーマに保存する
    expect(apiClient.updateTheme).toHaveBeenCalledWith(theme._id, {
      questionGenerationMethod: "clustering",
    });
    expect(
      await screen.findByText("生成方法を保存しました。")
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "生成方法" })).toHaveValue(
      "clustering"
    );
  });

  test("生成方法の保存が終わるまでは、生成ボタンを押せない（前の方式で作り直さないため）", async () => {
    const user = userEvent.setup();
    let resolveUpdate: () => void = () => {};
    vi.mocked(apiClient.updateTheme).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpdate = () =>
            resolve(ok({ ...theme, questionGenerationMethod: "clustering" }));
        })
    );
    renderPanel();
    const generateButton = await findEnabledGenerateButton("作り直す");

    await user.selectOptions(
      screen.getByRole("combobox", { name: "生成方法" }),
      "clustering"
    );

    // 検証: 保存中は押せず、保存が終わると押せる
    expect(generateButton).toBeDisabled();
    await act(async () => {
      resolveUpdate();
    });
    await waitFor(() => expect(generateButton).toBeEnabled());
  });

  test("生成方法の保存に失敗したら、エラーを表示し、選択を元に戻す", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    renderPanel();

    await user.selectOptions(
      await screen.findByRole("combobox", { name: "生成方法" }),
      "clustering"
    );

    expect(
      await screen.findByText("生成方法の保存に失敗しました。")
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "生成方法" })).toHaveValue(
      "llm"
    );
  });

  test("別のテーマに切り替えたら、切り替え後のテーマの生成方法を表示する", async () => {
    const { rerender } = renderPanel("clustering");
    await screen.findByRole("combobox", { name: "生成方法" });

    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId="650000000000000000000002" />
      </MemoryRouter>
    );

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "生成方法" })).toHaveValue(
        "llm"
      )
    );
  });
});

describe("SharpQuestionsPanel の意見の散布図（issue #301・#277）", () => {
  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
  });

  /** 下書きの論点（在宅と出社）を作ったときの散布図の記録 */
  const draftClusterMap: QuestionClusterMap = {
    createdAt: "2026-11-10T09:00:00.000Z",
    embeddingModel: "openai/text-embedding-3-small",
    threshold: { kind: "opinions", min: 3 },
    clusters: [
      {
        label: 0,
        problemCount: 3,
        writerCount: 3,
        question: {
          kind: "exists",
          id: workStyleQuestion._id,
          questionText: workStyleQuestion.questionText,
          tagLine: "在宅と出社の両立",
          status: "draft",
        },
        // この検証では立場の判定を扱わない
        stance: null,
      },
    ],
    points: [
      {
        x: 0,
        y: 0,
        label: 0,
        text: "出社日が急に決まって困る。",
        visibility: "public",
      },
      {
        x: 1,
        y: 0,
        label: 0,
        text: "在宅だと相談しにくい。",
        visibility: "public",
      },
      {
        x: 0,
        y: 1,
        label: 0,
        text: "通勤の時間がもったいない。",
        visibility: "public",
      },
    ],
  };

  test("下書きがあるとき、公開を判断する「下書きの確認」の中に、下書きのまとまりの散布図を出す", async () => {
    // 前提: 一覧に下書き（在宅と出社）と公開中の論点がある
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      ok(draftClusterMap)
    );
    renderPanel("clustering");

    const draftReview = await screen.findByRole("region", {
      name: "下書きの確認",
    });
    expect(
      await within(draftReview).findByRole("img", { name: /散布図/ })
    ).toBeInTheDocument();
    expect(apiClient.getQuestionClusterMap).toHaveBeenCalledWith(theme._id);
  });

  test("下書きが無いとき、論点の一覧の下に、閉じた形で散布図を置く", async () => {
    // 前提: 一覧には公開中の論点だけがある
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([evaluationQuestion])
    );
    renderPanel("clustering");

    const heading = await screen.findByRole("heading", {
      name: "意見の散布図（クラスタリング方式）",
    });
    const details = heading.closest("details");
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(
      screen.queryByRole("region", { name: "下書きの確認" })
    ).not.toBeInTheDocument();
  });

  test("論点を生成して一覧を読み直したら、散布図も読み直す", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(ok([]));
    vi.mocked(apiClient.generateQuestions).mockResolvedValue(
      ok({
        message: "Sharp questions regenerated successfully.",
        savedCount: 2,
        replacedDraftCount: 0,
      })
    );
    const user = userEvent.setup();
    renderPanel("clustering");
    await waitFor(() =>
      expect(apiClient.getQuestionClusterMap).toHaveBeenCalledTimes(1)
    );

    // 前提: 最初の一覧の読み込みでは、散布図を1回だけ読む
    expect(apiClient.getQuestionClusterMap).toHaveBeenCalledTimes(1);

    await user.click(await findEnabledGenerateButton("生成する"));

    await waitFor(() =>
      expect(apiClient.getQuestionClusterMap).toHaveBeenCalledTimes(2)
    );
  });
});

describe("使われるモデルの表示（Issue #568）", () => {
  beforeEach(() => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(ok([]));
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
  });

  test("LLM 方式では、課題をまとめて渡すモデルと、紐付けのモデルを表示する", async () => {
    renderPanel("llm");

    const list = await screen.findByRole("list", {
      name: "この生成方法で使われるモデル",
    });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual([
      "重要論点生成: 一括生成のモデル（既定）",
      "リンキング判定（生成の後に自動で実行）: 紐付けのモデル（システム設定）",
    ]);
  });

  test("クラスタリング方式では、埋め込み・立場の判定・クラスタごとの生成・紐付けのモデルを表示する", async () => {
    renderPanel("clustering");

    const list = await screen.findByRole("list", {
      name: "この生成方法で使われるモデル",
    });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual([
      "埋め込み（意見をまとまりに分ける）: 埋め込みのモデル（システム設定）",
      "立場の判定（クラスタごと）: 立場の判定のモデル（システム設定）",
      "重要論点生成（クラスタごと）: クラスタごとの生成のモデル（このテーマの設定）",
      "リンキング判定（生成の後に自動で実行）: 紐付けのモデル（システム設定）",
    ]);
  });

  test("取得できなければ、取得できなかったと伝える", async () => {
    vi.mocked(apiClient.getThemeModelSettings).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    renderPanel("clustering");

    expect(
      await screen.findByText(/使われるモデルを取得できませんでした/)
    ).toBeInTheDocument();
  });
});
