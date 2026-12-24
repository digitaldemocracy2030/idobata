/**
 * テーマ編集ページの「AIパイプライン」タブ（ThemePipelinePanel）のテスト
 *
 * 目的: AIパイプラインの設定を、テーマの他の設定とは別に保存・修正できることを検証する。
 *       - 下書きのテーマでは、ステージのプロンプトを変えて保存でき、送るのはパイプライン設定だけである
 *       - 保存に失敗したときは、エラーを表示する
 *       - 公開中のテーマでは通常の編集と保存はできず、緊急修正で変更できる
 *       - 既定値の読み込みに失敗したときは、エラーを表示し、保存できないようにする
 *       - 保存中は編集できない（保存した内容と画面の内容を食い違わせないため）
 *       - 緊急修正はダイアログで行い、送信中は二重送信も閉じることもできない
 *       - 緊急修正に失敗した後に入力を直すと、前のエラーを消す
 *       - 使われるモデルと決まった場所を表示し、テーマの選択を消してシステム設定に従う状態に戻せる（Issue #568）
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import type { ApiResult } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type {
  PipelineStageDefault,
  ResolvedModel,
  Theme,
} from "../../services/api/types";
import type { ProviderModelsState } from "../model/useProviderModels";
import ThemePipelinePanel from "./ThemePipelinePanel";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getPipelineDefaults: vi.fn(),
    getThemeModelSettings: vi.fn(),
    updateTheme: vi.fn(),
    emergencyUpdatePipelineConfig: vi.fn(),
  },
}));

/** 意見の抽出を行うステージの既定値 */
const extractionStage: PipelineStageDefault = {
  id: "extraction",
  name: "意見の抽出",
  description: "会話から課題と解決策を抜き出します",
  defaultModel: "google/gemini-3-flash-preview",
  defaultPrompt: "会話から課題と解決策を抜き出してください。",
  order: 1,
};

/** 下書きのテーマ。AIパイプラインを自由に編集できる */
const draftTheme: Theme = {
  _id: "650000000000000000000001",
  title: "働き方の見直し",
  description: "これからの働き方について意見を集めます。",
  status: "draft",
};

/** 公開中のテーマ。AIパイプラインは緊急修正でだけ変更できる */
const activeTheme: Theme = { ...draftTheme, status: "active" };

const revisedPrompt = "会話から課題と解決策を漏れなく抜き出してください。";

/** 抽出ステージの設定欄を開き、プロンプト欄を返す */
const openExtractionStage = async (
  user: ReturnType<typeof userEvent.setup>
) => {
  await user.click(await screen.findByRole("button", { name: /意見の抽出/ }));
  return screen.getByLabelText("プロンプト");
};

/** 接続先は OpenAI 互換で、一覧に2つのモデルがある */
const providerModels: ProviderModelsState = {
  providerKind: "openai-compatible",
  list: { kind: "loaded", models: ["社内-上位モデル", "社内-標準モデル"] },
};

/** 抽出ステージで、テーマで選ばなかったときに使われるモデルを差し替える */
const mockInheritedModel = (inherited: ResolvedModel) => {
  vi.mocked(apiClient.getThemeModelSettings).mockResolvedValue(
    ok({
      stages: [{ id: "extraction", ...inherited, inherited }],
      embedding: {
        model: "社内-埋め込みモデル",
        source: "system",
        inherited: { model: "社内-埋め込みモデル", source: "system" },
        selectableInTheme: false,
        searchableModels: [],
        needsRebuild: false,
      },
    })
  );
};

beforeEach(() => {
  mockInheritedModel({ model: "社内-上位モデル", source: "system" });
  vi.mocked(apiClient.getPipelineDefaults).mockResolvedValue(
    ok({ stages: [extractionStage] })
  );
});

describe("ThemePipelinePanel", () => {
  test("下書きのテーマでは、プロンプトを変えて保存でき、パイプライン設定だけを送る", async () => {
    // 前提: 下書きのテーマで、抽出ステージのプロンプトを書き換える
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(
      ok({
        ...draftTheme,
        pipelineConfig: { extraction: { prompt: revisedPrompt } },
      })
    );
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={draftTheme} />
    );

    const promptInput = await openExtractionStage(user);
    await user.clear(promptInput);
    await user.type(promptInput, revisedPrompt);
    await user.click(
      screen.getByRole("button", { name: "AIパイプラインを保存" })
    );

    // 検証: 既定値と違うプロンプトだけを送り、タイトルなど他の設定は送らない
    expect(apiClient.updateTheme).toHaveBeenCalledWith(draftTheme._id, {
      pipelineConfig: { extraction: { prompt: revisedPrompt } },
    });
    // 検証: 画面に留まり、保存できたことを表示する
    expect(
      await screen.findByText("AIパイプライン設定を保存しました。")
    ).toBeInTheDocument();
  });

  test("保存に失敗したときは、エラーを表示する", async () => {
    // 前提: テーマの更新がサーバーエラーで失敗する
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={draftTheme} />
    );

    const promptInput = await openExtractionStage(user);
    await user.clear(promptInput);
    await user.type(promptInput, revisedPrompt);
    await user.click(
      screen.getByRole("button", { name: "AIパイプラインを保存" })
    );

    // 検証: 失敗したことを表示し、保存できたとは表示しない
    expect(
      await screen.findByText("AIパイプライン設定の保存に失敗しました。")
    ).toBeInTheDocument();
    expect(
      screen.queryByText("AIパイプライン設定を保存しました。")
    ).not.toBeInTheDocument();
  });

  test("公開中のテーマでは、通常の編集と保存はできない", async () => {
    const user = userEvent.setup();
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={activeTheme} />
    );

    const promptInput = await openExtractionStage(user);

    // 検証: プロンプト欄は編集できず、保存ボタンもない
    expect(promptInput).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "AIパイプラインを保存" })
    ).not.toBeInTheDocument();
  });

  test("公開中のテーマで緊急修正に成功したときは、完了したことを表示する", async () => {
    // 前提: 公開中のテーマで、抽出ステージのプロンプトの誤字を緊急修正する
    const user = userEvent.setup();
    vi.mocked(apiClient.emergencyUpdatePipelineConfig).mockResolvedValue(
      ok({
        ...activeTheme,
        pipelineConfig: { extraction: { prompt: revisedPrompt } },
      })
    );
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={activeTheme} />
    );

    await openExtractionStage(user);
    // プロンプト欄の横の「緊急修正」（2つ目）を押す
    const [, promptEmergencyButton] = screen.getAllByRole("button", {
      name: "緊急修正",
    });
    await user.click(promptEmergencyButton);
    await user.type(
      screen.getByLabelText(/変更理由/),
      "プロンプトの誤字を修正"
    );
    await user.click(screen.getByRole("button", { name: "修正を適用" }));

    // 検証: 選んだステージと理由を送り、完了したことを表示する
    expect(apiClient.emergencyUpdatePipelineConfig).toHaveBeenCalledWith(
      activeTheme._id,
      expect.objectContaining({
        stageId: "extraction",
        reason: "プロンプトの誤字を修正",
      })
    );
    expect(
      await screen.findByText(
        "緊急修正が完了しました。変更はログに記録されました。"
      )
    ).toBeInTheDocument();
  });

  test("既定値の読み込みに失敗したときは、エラーを表示する", async () => {
    // 前提: 既定値の取得がサーバーエラーで失敗する
    vi.mocked(apiClient.getPipelineDefaults).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );

    render(
      <ThemePipelinePanel providerModels={providerModels} theme={draftTheme} />
    );

    expect(
      await screen.findByText(
        "パイプライン設定の読み込みに失敗しました。ページを再読み込みしてください。"
      )
    ).toBeInTheDocument();
  });
});

describe("ThemePipelinePanel の保存中・読み込み失敗", () => {
  test("保存中は、プロンプトを編集できない", async () => {
    // 前提: 保存の応答がまだ届いていない
    const user = userEvent.setup();
    let resolveUpdate: (result: ApiResult<Theme>) => void = () => {};
    vi.mocked(apiClient.updateTheme).mockReturnValue(
      new Promise((resolve) => {
        resolveUpdate = resolve;
      })
    );
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={draftTheme} />
    );

    const promptInput = await openExtractionStage(user);
    await user.type(promptInput, "追記");
    await user.click(
      screen.getByRole("button", { name: "AIパイプラインを保存" })
    );

    // 検証: 応答が届くまでは編集できない
    expect(promptInput).toBeDisabled();

    await act(async () => {
      resolveUpdate(ok(draftTheme));
    });
    // 検証: 応答が届いたら、また編集できる
    expect(promptInput).toBeEnabled();
  });

  test("既定値の読み込みに失敗したときは、保存できない", async () => {
    vi.mocked(apiClient.getPipelineDefaults).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );

    render(
      <ThemePipelinePanel providerModels={providerModels} theme={draftTheme} />
    );
    await screen.findByText(
      "パイプライン設定の読み込みに失敗しました。ページを再読み込みしてください。"
    );

    expect(
      screen.getByRole("button", { name: "AIパイプラインを保存" })
    ).toBeDisabled();
  });
});

describe("ThemePipelinePanel の緊急修正ダイアログ", () => {
  /** 抽出ステージのプロンプトの緊急修正ダイアログを開き、そのダイアログを返す */
  const openPromptEmergencyDialog = async (
    user: ReturnType<typeof userEvent.setup>
  ) => {
    await openExtractionStage(user);
    // プロンプト欄の横の「緊急修正」（2つ目）を押す
    const [, promptEmergencyButton] = screen.getAllByRole("button", {
      name: "緊急修正",
    });
    await user.click(promptEmergencyButton);
    return screen.getByRole("dialog", { name: "緊急修正" });
  };

  test("緊急修正はダイアログで開き、Esc キーで閉じられる", async () => {
    const user = userEvent.setup();
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={activeTheme} />
    );

    const dialog = await openPromptEmergencyDialog(user);
    expect(dialog).toBeInTheDocument();

    await user.keyboard("{Escape}");

    // 検証: 送信していなければ Esc で閉じられる
    expect(
      screen.queryByRole("dialog", { name: "緊急修正" })
    ).not.toBeInTheDocument();
  });

  test("送信中は、二重に送ることも、ダイアログを閉じることもできない", async () => {
    // 前提: 緊急修正の応答がまだ届いていない
    const user = userEvent.setup();
    let resolveEmergency: (result: ApiResult<Theme>) => void = () => {};
    vi.mocked(apiClient.emergencyUpdatePipelineConfig).mockReturnValue(
      new Promise((resolve) => {
        resolveEmergency = resolve;
      })
    );
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={activeTheme} />
    );

    const dialog = await openPromptEmergencyDialog(user);
    await user.type(
      within(dialog).getByLabelText(/変更理由/),
      "プロンプトの誤字を修正"
    );
    await user.click(
      within(dialog).getByRole("button", { name: "修正を適用" })
    );

    // 検証: 送信中は適用もキャンセルも押せず、Esc でも閉じない
    expect(
      within(dialog).getByRole("button", { name: "適用中..." })
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "キャンセル" })
    ).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(
      screen.getByRole("dialog", { name: "緊急修正" })
    ).toBeInTheDocument();
    expect(apiClient.emergencyUpdatePipelineConfig).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveEmergency(
        ok({
          ...activeTheme,
          pipelineConfig: { extraction: { prompt: revisedPrompt } },
        })
      );
    });

    // 検証: 応答が届いたらダイアログを閉じ、完了を表示する
    expect(
      screen.queryByRole("dialog", { name: "緊急修正" })
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("緊急修正が完了しました。変更はログに記録されました。")
    ).toBeInTheDocument();
  });

  test("失敗した後に変更理由を直すと、前のエラーを消す", async () => {
    // 前提: 緊急修正がサーバーエラーで失敗する
    const user = userEvent.setup();
    vi.mocked(apiClient.emergencyUpdatePipelineConfig).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={activeTheme} />
    );

    const dialog = await openPromptEmergencyDialog(user);
    const reasonInput = within(dialog).getByLabelText(/変更理由/);
    await user.type(reasonInput, "誤字を修正");
    await user.click(
      within(dialog).getByRole("button", { name: "修正を適用" })
    );
    expect(
      await within(dialog).findByText(/緊急修正に失敗しました/)
    ).toBeInTheDocument();

    await user.type(reasonInput, "（再送）");

    // 検証: 入力を直したら、前のエラーは消える
    expect(
      within(dialog).queryByText(/緊急修正に失敗しました/)
    ).not.toBeInTheDocument();
  });
});

describe("ThemePipelinePanel の使われるモデル（Issue #568）", () => {
  const themeWithModel: Theme = {
    ...draftTheme,
    pipelineConfig: { extraction: { model: "テーマで選んだモデル" } },
  };

  test("テーマで選んでいなければ、コードの既定ではなく、システム設定のモデルを表示する", async () => {
    const user = userEvent.setup();
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={draftTheme} />
    );
    await openExtractionStage(user);

    expect(
      await screen.findByText("使われるモデル: 社内-上位モデル（システム設定）")
    ).toBeInTheDocument();
    expect(screen.getByLabelText("モデル")).toHaveValue("");
    expect(screen.queryByText("カスタム設定")).not.toBeInTheDocument();
  });

  test("テーマで選んだモデルを表示し、「システム設定に従う」に戻して保存すると、選択を送らない", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(ok(draftTheme));
    render(
      <ThemePipelinePanel
        providerModels={providerModels}
        theme={themeWithModel}
      />
    );
    await openExtractionStage(user);
    expect(
      await screen.findByText(
        "使われるモデル: テーマで選んだモデル（このテーマの設定）"
      )
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "システム設定に従う" })
    );
    expect(
      screen.getByText("使われるモデル: 社内-上位モデル（システム設定）")
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "AIパイプラインを保存" })
    );

    expect(apiClient.updateTheme).toHaveBeenCalledWith(draftTheme._id, {
      pipelineConfig: {},
    });
  });

  test("空白だけの入力は、保存するときと同じく、選んでいないものとして表示する", async () => {
    const user = userEvent.setup();
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={draftTheme} />
    );
    await openExtractionStage(user);
    await screen.findByText(/使われるモデル/);
    await user.type(screen.getByLabelText("モデル"), "  ");

    expect(
      screen.getByText("使われるモデル: 社内-上位モデル（システム設定）")
    ).toBeInTheDocument();
    expect(screen.queryByText("カスタム設定")).not.toBeInTheDocument();
  });

  test("候補からモデルを選んで保存できる", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(ok(draftTheme));
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={draftTheme} />
    );
    await openExtractionStage(user);
    await user.click(screen.getByLabelText("モデル"));
    await user.click(screen.getByRole("option", { name: "社内-標準モデル" }));
    await user.click(
      screen.getByRole("button", { name: "AIパイプラインを保存" })
    );

    expect(apiClient.updateTheme).toHaveBeenCalledWith(draftTheme._id, {
      pipelineConfig: { extraction: { model: "社内-標準モデル" } },
    });
  });

  test("緊急修正で候補を開いているときの Esc は、候補だけを閉じる", async () => {
    const user = userEvent.setup();
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={activeTheme} />
    );
    await openExtractionStage(user);
    await user.click(screen.getAllByRole("button", { name: "緊急修正" })[0]);
    await user.click(screen.getByLabelText(/新しいモデル/));
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "緊急修正" })
    ).toBeInTheDocument();
  });

  test("モデルが未登録なら、処理がエラーになることと、登録する場所を伝える", async () => {
    const user = userEvent.setup();
    mockInheritedModel({ model: null, source: "unset" });
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={draftTheme} />
    );
    await openExtractionStage(user);

    expect(
      await screen.findByText(
        /使われるモデル: 未登録.*システム設定の「用途ごとのモデル」/
      )
    ).toBeInTheDocument();
  });

  test("使われるモデルを取得できなければ、既定のモデルを出さず、取得できなかったと伝える", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.getThemeModelSettings).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    render(
      <ThemePipelinePanel providerModels={providerModels} theme={draftTheme} />
    );
    await openExtractionStage(user);

    expect(
      await screen.findByText(/使われるモデルを取得できませんでした/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/^使われるモデル: /)).not.toBeInTheDocument();
  });

  test("公開中のテーマは、緊急修正で「システム設定に従う」に戻せる", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.emergencyUpdatePipelineConfig).mockResolvedValue(
      ok(activeTheme)
    );
    render(
      <ThemePipelinePanel
        providerModels={providerModels}
        theme={{ ...themeWithModel, status: "active" }}
      />
    );
    await openExtractionStage(user);
    await user.click(screen.getAllByRole("button", { name: "緊急修正" })[0]);
    await user.click(
      screen.getByRole("button", { name: "システム設定に従う" })
    );
    await user.type(screen.getByLabelText(/変更理由/), "接続先を変えたため");
    await user.click(screen.getByRole("button", { name: "修正を適用" }));

    expect(apiClient.emergencyUpdatePipelineConfig).toHaveBeenCalledWith(
      activeTheme._id,
      {
        stageId: "extraction",
        model: null,
        reason: "接続先を変えたため",
      }
    );
  });
});
