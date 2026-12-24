/**
 * ThemeDocumentsPanel コンポーネントのユニットテスト（issue #200）
 *
 * 目的: テーマ編集画面の「参考資料」パネルの振る舞いを検証する。
 *       - 開いたときに資料の一覧（ファイル名・文字数）と、合計文字数・上限を表示すること
 *       - 下書きのテーマでは、理由なしで資料の添付・テキストの編集・削除ができること
 *       - 意見募集中のテーマでは、変更理由を入力するまで変更できず、入力した理由を送ること
 *       - 意見募集を終えたテーマでは、資料を閲覧できるが変更できないこと
 *       - 操作に失敗したときは、バックエンドが返した理由を表示すること
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type {
  ThemeDocument,
  ThemeDocumentList,
} from "../../services/api/types";
import type { ModelListResult } from "../../utils/modelList";
import ThemeDocumentsPanel from "./ThemeDocumentsPanel";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getThemeDocuments: vi.fn(),
    uploadThemeDocument: vi.fn(),
    updateThemeDocument: vi.fn(),
    deleteThemeDocument: vi.fn(),
    updateThemeDocumentSourceGuide: vi.fn(),
    regenerateThemeDocumentSourceGuide: vi.fn(),
    generateThemeDocumentSourceGuides: vi.fn(),
  },
}));

const THEME_ID = "650000000000000000000001";

/** 登録済みの参考資料（就業規則） */
const workRulesDocument: ThemeDocument = {
  _id: "650000000000000000000101",
  fileName: "就業規則.md",
  fileType: "md",
  text: "担当者: 山田太郎\n在宅勤務は週2日まで認められています。",
  charCount: 28,
  sourceGuide: {
    summary: "在宅勤務の日数を定めた規程です。",
    topics: ["在宅勤務の日数", "担当者"],
  },
  sourceGuideStatus: "ready",
  sourceGuideEstimate: { llmCalls: 1, inputTokens: 28, outputTokens: 1000 },
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
};

/** 資料の一覧の応答を作る */
const listOf = (documents: ThemeDocument[]): ThemeDocumentList => ({
  documents,
  totalChars: documents.reduce((total, doc) => total + doc.charCount, 0),
  maxTotalChars: 1000000,
  sourceGuideModel: "google/gemini-3.1-flash-lite",
});

/** 添付する Markdown ファイル（昨年度の経緯） */
const historyFile = new File(
  ["# 経緯\n在宅勤務手当は予算の都合で見送られました。"],
  "昨年度の経緯.md",
  { type: "text/markdown" }
);

const validationError = (message: string, status: number) =>
  new ApiError(ApiErrorType.VALIDATION_ERROR, message, status);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
    ok(listOf([workRulesDocument]))
  );
});

/** 接続先のモデルの一覧。ソースガイドの作成に使うモデルの単価を含む */
const MODEL_LIST: ModelListResult = {
  kind: "loaded",
  models: ["google/gemini-3.1-flash-lite"],
  details: {
    "google/gemini-3.1-flash-lite": {
      name: "Gemini 3.1 Flash Lite",
      inputUsdPerMillionTokens: 0.25,
      outputUsdPerMillionTokens: 1.5,
      contextLength: 1048576,
      expirationDate: null,
      isCandidate: true,
    },
  },
};

describe("一覧の表示", () => {
  test("資料のファイル名・文字数と、合計文字数・上限を表示すること", async () => {
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );

    expect(await screen.findByText("就業規則.md")).toBeInTheDocument();
    expect(screen.getByText("28字")).toBeInTheDocument();
    expect(screen.getByText("合計 28 / 1,000,000 字")).toBeInTheDocument();
    expect(apiClient.getThemeDocuments).toHaveBeenCalledWith(THEME_ID);
  });

  test("資料が無いときは、その旨を表示すること", async () => {
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(ok(listOf([])));

    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );

    expect(
      await screen.findByText("参考資料はまだ登録されていません。")
    ).toBeInTheDocument();
  });

  test("読み込みに失敗したときは、エラーを表示すること", async () => {
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "Internal Server Error"))
    );

    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "参考資料の読み込みに失敗しました。"
    );
  });
});

describe("下書きのテーマ", () => {
  test("ファイルを選んで追加すると、理由なしで添付し、一覧を読み直すこと", async () => {
    const user = userEvent.setup();
    const addedDocument: ThemeDocument = {
      ...workRulesDocument,
      _id: "650000000000000000000102",
      fileName: "昨年度の経緯.md",
      charCount: 26,
    };
    vi.mocked(apiClient.uploadThemeDocument).mockResolvedValue(
      ok(addedDocument)
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");
    // 準備: 添付後の一覧には、追加した資料が含まれる
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok(listOf([workRulesDocument, addedDocument]))
    );

    await user.upload(screen.getByLabelText("追加する資料"), historyFile);
    await user.click(screen.getByRole("button", { name: "資料を追加" }));

    expect(apiClient.uploadThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      historyFile,
      undefined
    );
    expect(await screen.findByText("昨年度の経緯.md")).toBeInTheDocument();
  });

  test("ファイルを選ぶまで「資料を追加」は押せないこと", async () => {
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    expect(screen.getByRole("button", { name: "資料を追加" })).toBeDisabled();
  });

  test("添付に失敗したときは、バックエンドが返した理由を表示すること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.uploadThemeDocument).mockResolvedValue(
      err(
        validationError(
          "資料から文字を取り出せませんでした。画像だけの PDF（スキャンした資料など）には対応していません。",
          400
        )
      )
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    await user.upload(screen.getByLabelText("追加する資料"), historyFile);
    await user.click(screen.getByRole("button", { name: "資料を追加" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "資料から文字を取り出せませんでした。"
    );
  });

  test("テキストを編集して保存すると、理由なしで保存し、一覧を読み直すこと", async () => {
    const user = userEvent.setup();
    const editedText =
      "担当者: （削除）\n在宅勤務は週2日まで認められています。";
    vi.mocked(apiClient.updateThemeDocument).mockResolvedValue(
      ok({ ...workRulesDocument, text: editedText })
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のテキストを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    const textArea = within(dialog).getByLabelText("資料のテキスト");
    expect(textArea).toHaveValue(workRulesDocument.text);
    await user.clear(textArea);
    await user.type(textArea, editedText);
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(apiClient.updateThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id,
      { text: editedText }
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
    expect(apiClient.getThemeDocuments).toHaveBeenCalledTimes(2);
  });

  test("編集の保存が他の操作と競合したときは、ダイアログに理由を表示し、閉じないこと", async () => {
    const user = userEvent.setup();
    const conflictMessage =
      "参考資料が他の操作で変更または削除されました。読み込み直してから編集してください。";
    vi.mocked(apiClient.updateThemeDocument).mockResolvedValue(
      err(new ApiError(ApiErrorType.UNKNOWN_ERROR, conflictMessage, 409))
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のテキストを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("資料のテキスト"), "追記");
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      conflictMessage
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  test("削除を確認すると、理由なしで削除し、一覧を読み直すこと", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.deleteThemeDocument).mockResolvedValue(ok(undefined));
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");
    // 準備: 削除後の一覧は空になる
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(ok(listOf([])));

    await user.click(
      screen.getByRole("button", { name: "就業規則.md を削除" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "削除する" }));

    expect(apiClient.deleteThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id,
      undefined
    );
    expect(
      await screen.findByText("参考資料はまだ登録されていません。")
    ).toBeInTheDocument();
  });
});

describe("意見募集中のテーマ", () => {
  test("変更理由を入力するまで「資料を追加」は押せず、入力した理由を送ること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.uploadThemeDocument).mockResolvedValue(
      ok(workRulesDocument)
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="active"
      />
    );
    await screen.findByText("就業規則.md");

    await user.upload(screen.getByLabelText("追加する資料"), historyFile);
    expect(screen.getByRole("button", { name: "資料を追加" })).toBeDisabled();

    await user.type(
      screen.getByLabelText(/^追加の理由/),
      "手当の経緯を前提として共有するため"
    );
    await user.click(screen.getByRole("button", { name: "資料を追加" }));

    expect(apiClient.uploadThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      historyFile,
      "手当の経緯を前提として共有するため"
    );
  });

  test("テキストの編集では、変更理由を入力するまで保存できず、入力した理由を送ること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateThemeDocument).mockResolvedValue(
      ok(workRulesDocument)
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="active"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のテキストを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("資料のテキスト"), "追記");
    expect(within(dialog).getByRole("button", { name: "保存" })).toBeDisabled();

    await user.type(
      within(dialog).getByLabelText(/^変更理由/),
      "担当者名を公開しないため"
    );
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(apiClient.updateThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id,
      {
        text: `${workRulesDocument.text}追記`,
        reason: "担当者名を公開しないため",
      }
    );
  });

  test("削除では、変更理由を入力するまで削除できず、入力した理由を送ること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.deleteThemeDocument).mockResolvedValue(ok(undefined));
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="active"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md を削除" })
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("button", { name: "削除する" })
    ).toBeDisabled();

    await user.type(
      within(dialog).getByLabelText(/^変更理由/),
      "古い規程を参照させないため"
    );
    await user.click(within(dialog).getByRole("button", { name: "削除する" }));

    expect(apiClient.deleteThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id,
      "古い規程を参照させないため"
    );
  });
});

describe.each(["closed", "archived"] as const)(
  "意見募集を終えたテーマ（%s）",
  (themeStatus) => {
    test("資料のテキストは閲覧できるが、追加・編集・削除はできないこと", async () => {
      const user = userEvent.setup();
      render(
        <ThemeDocumentsPanel
          modelList={MODEL_LIST}
          themeId={THEME_ID}
          themeStatus={themeStatus}
        />
      );
      await screen.findByText("就業規則.md");

      expect(
        screen.getByText("意見募集を終えたテーマの参考資料は変更できません。")
      ).toBeInTheDocument();
      expect(screen.queryByLabelText("追加する資料")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "就業規則.md を削除" })
      ).not.toBeInTheDocument();

      await user.click(
        screen.getByRole("button", { name: "就業規則.md のテキストを表示" })
      );
      const dialog = await screen.findByRole("dialog");
      const textArea = within(dialog).getByLabelText("資料のテキスト");
      expect(textArea).toHaveValue(workRulesDocument.text);
      expect(textArea).toHaveAttribute("readonly");
      expect(
        within(dialog).queryByRole("button", { name: "保存" })
      ).not.toBeInTheDocument();
    });
  }
);

describe("処理中の操作", () => {
  /** 後から結果を返せる Promise（処理中の状態を作るため） */
  const deferred = <T,>() => {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };

  test("添付の処理中は、ファイルと理由を選び直せないこと（別のファイルを黙って捨てないため）", async () => {
    const user = userEvent.setup();
    const pendingUpload =
      deferred<Awaited<ReturnType<typeof apiClient.uploadThemeDocument>>>();
    vi.mocked(apiClient.uploadThemeDocument).mockReturnValue(
      pendingUpload.promise
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="active"
      />
    );
    await screen.findByText("就業規則.md");

    await user.upload(screen.getByLabelText("追加する資料"), historyFile);
    await user.type(screen.getByLabelText(/^追加の理由/), "経緯を共有するため");
    await user.click(screen.getByRole("button", { name: "資料を追加" }));

    expect(screen.getByLabelText("追加する資料")).toBeDisabled();
    expect(screen.getByLabelText(/^追加の理由/)).toBeDisabled();
    pendingUpload.resolve(ok(workRulesDocument));
    await waitFor(() =>
      expect(screen.getByLabelText("追加する資料")).toBeEnabled()
    );
  });

  test("先に始めた一覧の読み込みが後から返っても、新しい一覧を古い一覧で上書きしないこと", async () => {
    const user = userEvent.setup();
    const addedDocument: ThemeDocument = {
      ...workRulesDocument,
      _id: "650000000000000000000102",
      fileName: "昨年度の経緯.md",
    };
    // 準備: 画面を開いたときの読み込み（添付前の一覧）は、添付の後まで返らない
    const initialLoad =
      deferred<Awaited<ReturnType<typeof apiClient.getThemeDocuments>>>();
    vi.mocked(apiClient.getThemeDocuments)
      .mockReturnValueOnce(initialLoad.promise)
      .mockResolvedValue(ok(listOf([workRulesDocument, addedDocument])));
    vi.mocked(apiClient.uploadThemeDocument).mockResolvedValue(
      ok(addedDocument)
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );

    await user.upload(screen.getByLabelText("追加する資料"), historyFile);
    await user.click(screen.getByRole("button", { name: "資料を追加" }));
    expect(await screen.findByText("昨年度の経緯.md")).toBeInTheDocument();

    initialLoad.resolve(ok(listOf([workRulesDocument])));
    // 古い一覧の応答を処理し終えるまで待ってから、表示を確かめる
    await waitFor(() =>
      expect(screen.getByText("就業規則.md")).toBeInTheDocument()
    );
    expect(screen.getByText("昨年度の経緯.md")).toBeInTheDocument();
  });

  test("保存の処理中は、テキストと理由を書き換えられず、ダイアログを閉じられないこと", async () => {
    const user = userEvent.setup();
    const pendingSave =
      deferred<Awaited<ReturnType<typeof apiClient.updateThemeDocument>>>();
    vi.mocked(apiClient.updateThemeDocument).mockReturnValue(
      pendingSave.promise
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="active"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のテキストを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("資料のテキスト"), "追記");
    await user.type(
      within(dialog).getByLabelText(/^変更理由/),
      "担当者名を公開しないため"
    );
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(within(dialog).getByLabelText("資料のテキスト")).toHaveAttribute(
      "readonly"
    );
    expect(within(dialog).getByLabelText(/^変更理由/)).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "キャンセル" })
    ).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    pendingSave.resolve(ok(workRulesDocument));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
  });

  test("削除の処理中は、理由を書き換えられず、ダイアログを閉じられないこと", async () => {
    const user = userEvent.setup();
    const pendingDelete =
      deferred<Awaited<ReturnType<typeof apiClient.deleteThemeDocument>>>();
    vi.mocked(apiClient.deleteThemeDocument).mockReturnValue(
      pendingDelete.promise
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="active"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md を削除" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText(/^変更理由/),
      "古い規程を参照させないため"
    );
    await user.click(within(dialog).getByRole("button", { name: "削除する" }));

    expect(within(dialog).getByLabelText(/^変更理由/)).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "キャンセル" })
    ).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    pendingDelete.resolve(ok(undefined));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
  });
});

describe("ソースガイド（issue #200）", () => {
  /** ソースガイドの状態を変えた就業規則 */
  const withGuide = (overrides: Partial<ThemeDocument>): ThemeDocument => ({
    ...workRulesDocument,
    ...overrides,
  });

  test("注意書きで、資料のテキストとソースガイドが参加者に公開されることを伝えること", async () => {
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    expect(
      screen.getByText(/資料のテキストとソースガイドは、参加者にも公開されます/)
    ).toBeInTheDocument();
  });

  test("生成済みのソースガイドの要約と主なトピックを表示すること", async () => {
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );

    expect(
      await screen.findByText("在宅勤務の日数を定めた規程です。")
    ).toBeInTheDocument();
    expect(screen.getByText("在宅勤務の日数")).toBeInTheDocument();
    expect(screen.getByText("担当者")).toBeInTheDocument();
  });

  test.each([
    ["generating", "ソースガイドを生成しています。"],
    ["failed", "ソースガイドの生成に失敗しました。"],
    ["none", "ソースガイドはまだ作成していません。"],
    [
      "stale",
      "本文を編集したため、ソースガイドが古くなっています（参加者には表示されません）。",
    ],
  ] as const)(
    "生成済みでない（%s）ときは、その状態を表示すること",
    async (sourceGuideStatus, message) => {
      vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
        ok(listOf([withGuide({ sourceGuide: null, sourceGuideStatus })]))
      );

      render(
        <ThemeDocumentsPanel
          modelList={MODEL_LIST}
          themeId={THEME_ID}
          themeStatus="draft"
        />
      );

      expect(await screen.findByText(message)).toBeInTheDocument();
    }
  );

  test("生成中の資料は、ソースガイドの編集も再生成もできないこと", async () => {
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok(
        listOf([
          withGuide({ sourceGuide: null, sourceGuideStatus: "generating" }),
        ])
      )
    );

    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    expect(
      screen.getByRole("button", { name: "就業規則.md のソースガイドを編集" })
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", {
        name: "就業規則.md のソースガイドを再生成",
      })
    ).not.toBeInTheDocument();
  });

  test("「再読み込み」で一覧を取り直し、生成が終わった結果を表示すること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValueOnce(
      ok(
        listOf([
          withGuide({ sourceGuide: null, sourceGuideStatus: "generating" }),
        ])
      )
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("ソースガイドを生成しています。");

    await user.click(screen.getByRole("button", { name: "再読み込み" }));

    expect(
      await screen.findByText("在宅勤務の日数を定めた規程です。")
    ).toBeInTheDocument();
  });

  test("下書きのテーマでは「再生成」で生成をやり直し、一覧を読み直すこと", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.regenerateThemeDocumentSourceGuide).mockResolvedValue(
      ok(withGuide({ sourceGuideStatus: "generating" }))
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok(listOf([withGuide({ sourceGuideStatus: "generating" })]))
    );

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のソースガイドを再生成" })
    );

    expect(apiClient.regenerateThemeDocumentSourceGuide).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id
    );
    expect(
      await screen.findByText("ソースガイドを生成しています。")
    ).toBeInTheDocument();
  });

  test("再生成に失敗したときは、バックエンドが返した理由を表示すること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.regenerateThemeDocumentSourceGuide).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "ソースガイドを生成しています。生成が終わってから操作してください。",
          409
        )
      )
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のソースガイドを再生成" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "生成が終わってから操作してください。"
    );
  });

  test("意見募集中のテーマでは、公開中のソースガイドは再生成できず、まだないときだけ再生成できること", async () => {
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok(
        listOf([
          workRulesDocument,
          withGuide({
            _id: "650000000000000000000102",
            fileName: "昨年度の経緯.md",
            sourceGuide: null,
            sourceGuideStatus: "failed",
          }),
        ])
      )
    );

    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="active"
      />
    );
    await screen.findByText("就業規則.md");

    expect(
      screen.queryByRole("button", {
        name: "就業規則.md のソースガイドを再生成",
      })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "昨年度の経緯.md のソースガイドを再生成",
      })
    ).toBeEnabled();
  });

  test("下書きのテーマでは、要約とトピック（1行に1つ）を編集して理由なしで保存し、一覧を読み直すこと", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateThemeDocumentSourceGuide).mockResolvedValue(
      ok(workRulesDocument)
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のソースガイドを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    const summary = within(dialog).getByLabelText("要約");
    const topics = within(dialog).getByLabelText(/^主なトピック/);
    expect(summary).toHaveValue("在宅勤務の日数を定めた規程です。");
    expect(topics).toHaveValue("在宅勤務の日数\n担当者");
    await user.clear(summary);
    await user.type(summary, "在宅勤務の日数と申請の期限を定めた規程です。");
    await user.clear(topics);
    // 空の行は無視する
    await user.type(topics, "在宅勤務の日数{Enter}{Enter}申請の期限");
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(apiClient.updateThemeDocumentSourceGuide).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id,
      {
        summary: "在宅勤務の日数と申請の期限を定めた規程です。",
        topics: ["在宅勤務の日数", "申請の期限"],
      }
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
    expect(apiClient.getThemeDocuments).toHaveBeenCalledTimes(2);
  });

  test("意見募集中のテーマでは、変更理由を入力するまでソースガイドを保存できず、入力した理由を送ること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateThemeDocumentSourceGuide).mockResolvedValue(
      ok(workRulesDocument)
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="active"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のソースガイドを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("要約"), "追記");
    expect(within(dialog).getByRole("button", { name: "保存" })).toBeDisabled();

    await user.type(
      within(dialog).getByLabelText(/^変更理由/),
      "担当者名をトピックから外すため"
    );
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(apiClient.updateThemeDocumentSourceGuide).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id,
      {
        summary: "在宅勤務の日数を定めた規程です。追記",
        topics: ["在宅勤務の日数", "担当者"],
        reason: "担当者名をトピックから外すため",
      }
    );
  });

  test("要約が空、またはトピックが1つもないときは保存できないこと", async () => {
    const user = userEvent.setup();
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のソースガイドを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.clear(within(dialog).getByLabelText(/^主なトピック/));

    expect(within(dialog).getByRole("button", { name: "保存" })).toBeDisabled();
  });

  test("意見募集を終えたテーマでは、ソースガイドを表示するが、編集も再生成もできないこと", async () => {
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="closed"
      />
    );

    expect(
      await screen.findByText("在宅勤務の日数を定めた規程です。")
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "就業規則.md のソースガイドを編集" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "就業規則.md のソースガイドを再生成",
      })
    ).not.toBeInTheDocument();
  });

  test("再生成の処理中は「再生成」を押せないこと（二重に送って失敗と表示しないため）", async () => {
    const user = userEvent.setup();
    let resolveRegenerate: (value: unknown) => void = () => {};
    vi.mocked(apiClient.regenerateThemeDocumentSourceGuide).mockReturnValue(
      new Promise((resolve) => {
        resolveRegenerate = resolve;
      }) as never
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のソースガイドを再生成" })
    );

    expect(
      screen.getByRole("button", { name: "就業規則.md のソースガイドを再生成" })
    ).toBeDisabled();
    expect(apiClient.regenerateThemeDocumentSourceGuide).toHaveBeenCalledTimes(
      1
    );
    resolveRegenerate(ok(withGuide({ sourceGuideStatus: "generating" })));
  });

  test("同じトピックを重ねて書いたときは、1つにまとめて保存すること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateThemeDocumentSourceGuide).mockResolvedValue(
      ok(workRulesDocument)
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のソースガイドを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    const topics = within(dialog).getByLabelText(/^主なトピック/);
    await user.clear(topics);
    await user.type(
      topics,
      "在宅勤務の日数{Enter}申請の期限{Enter} 在宅勤務の日数"
    );
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(apiClient.updateThemeDocumentSourceGuide).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id,
      {
        summary: "在宅勤務の日数を定めた規程です。",
        topics: ["在宅勤務の日数", "申請の期限"],
      }
    );
  });
});

describe("ソースガイドの一括作成（issue #273）", () => {
  /** ソースガイドがまだない、長い制度要領（100万字。21回の呼び出しで作る見積もり） */
  const longGuidelineDocument: ThemeDocument = {
    ...workRulesDocument,
    _id: "650000000000000000000103",
    fileName: "制度要領.pdf",
    fileType: "pdf",
    charCount: 1_000_000,
    sourceGuide: null,
    sourceGuideStatus: "none",
    sourceGuideEstimate: {
      llmCalls: 21,
      inputTokens: 1_020_000,
      outputTokens: 21_000,
    },
  };

  test("未作成・古い資料の件数と、作成に使うモデルの単価で計算した費用の目安を表示すること", async () => {
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok(listOf([workRulesDocument, longGuidelineDocument]))
    );

    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );

    // Gemini 3.1 Flash Lite（入力 $0.25・出力 $1.50 / 100万トークン）:
    // 1.02 × 0.25 + 0.021 × 1.5 = 0.2865 → 約 $0.29
    expect(
      await screen.findByRole("button", { name: "ソースガイドを作成（1件）" })
    ).toBeEnabled();
    const estimate = screen.getByText(/費用の目安/);
    expect(estimate).toHaveTextContent("約 $0.29");
    expect(estimate).toHaveTextContent("Gemini 3.1 Flash Lite");
    expect(estimate).toHaveTextContent("AI の呼び出し 21 回");
  });

  test("費用の目安が1セント未満のときは「$0.01 未満」と表示すること", async () => {
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok(
        listOf([
          {
            ...workRulesDocument,
            sourceGuideStatus: "stale",
            sourceGuideEstimate: {
              llmCalls: 1,
              inputTokens: 28,
              outputTokens: 1000,
            },
          },
        ])
      )
    );

    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );

    expect(await screen.findByText(/費用の目安/)).toHaveTextContent(
      "$0.01 未満"
    );
  });

  test("作成に使うモデルの単価が分からないときは、金額ではなくトークン数の目安を表示すること", async () => {
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok({
        ...listOf([longGuidelineDocument]),
        sourceGuideModel: "example/unlisted-model",
      })
    );

    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );

    const estimate = await screen.findByText(/費用の目安/);
    expect(estimate).toHaveTextContent("入力 約1,020,000 トークン");
    expect(estimate).toHaveTextContent("出力 約21,000 トークン");
    expect(estimate).toHaveTextContent("example/unlisted-model");
    expect(estimate).not.toHaveTextContent("$");
  });

  test("ボタンを押すと一括作成を始め、一覧を読み直すこと", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok(listOf([longGuidelineDocument]))
    );
    const generating = {
      ...longGuidelineDocument,
      sourceGuideStatus: "generating" as const,
    };
    vi.mocked(apiClient.generateThemeDocumentSourceGuides).mockResolvedValue(
      ok({ documents: [generating] })
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    const button = await screen.findByRole("button", {
      name: "ソースガイドを作成（1件）",
    });
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok(listOf([generating]))
    );

    await user.click(button);

    expect(apiClient.generateThemeDocumentSourceGuides).toHaveBeenCalledWith(
      THEME_ID
    );
    expect(
      await screen.findByText("ソースガイドを生成しています。")
    ).toBeInTheDocument();
    // 作成が必要な資料がなくなったので、ボタンは消える
    expect(
      screen.queryByRole("button", { name: /ソースガイドを作成/ })
    ).not.toBeInTheDocument();
  });

  test("一括作成に失敗したときは、バックエンドが返した理由を表示すること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok(listOf([longGuidelineDocument]))
    );
    vi.mocked(apiClient.generateThemeDocumentSourceGuides).mockResolvedValue(
      err(
        validationError(
          "ソースガイドを作成する必要がある資料はありません。",
          400
        )
      )
    );
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );

    await user.click(
      await screen.findByRole("button", { name: "ソースガイドを作成（1件）" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "ソースガイドを作成する必要がある資料はありません。"
    );
  });

  test("すべての資料のソースガイドが作成済みなら、一括作成のボタンを出さないこと", async () => {
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    expect(
      screen.queryByRole("button", { name: /ソースガイドを作成/ })
    ).not.toBeInTheDocument();
  });

  test("意見募集を終えたテーマでは、一括作成のボタンを出さないこと", async () => {
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok(listOf([longGuidelineDocument]))
    );

    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="closed"
      />
    );
    await screen.findByText("制度要領.pdf");

    expect(
      screen.queryByRole("button", { name: /ソースガイドを作成/ })
    ).not.toBeInTheDocument();
  });

  test("公開前にソースガイドが必要なことを、説明で伝えること", async () => {
    render(
      <ThemeDocumentsPanel
        modelList={MODEL_LIST}
        themeId={THEME_ID}
        themeStatus="draft"
      />
    );
    await screen.findByText("就業規則.md");

    expect(
      screen.getByText(/公開するには、すべての資料のソースガイドが必要です/)
    ).toBeInTheDocument();
  });
});
