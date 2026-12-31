/**
 * テーマの編集フォーム（ThemeForm）のテスト
 *
 * 目的: 編集フォームの振る舞いを検証する。
 *       - AIパイプラインを扱わない（編集ページの「AIパイプライン」タブで別に保存するため）。
 *         更新のときにパイプライン設定を送ると、タブで保存した新しい設定を古い値で上書きしてしまう
 *       - 「AIで下書きを作る」で、入力中のタイトル・説明・タグ、参考資料、「参加者に聞きたいこと」から、
 *         タイトル・説明・タグの下書きを AI に作らせられる（issue #201, #241）。どのステータスでも使える。
 *         今の内容と並べて確認してから反映し、反映してもテーマは保存しない
 *       - 「取り下げた論点を参加者に見せる」（issue #272）を、どのステータスでも切り替えて保存できる。
 *         設定の無い以前のテーマでは、見せる（チェックあり）として表示する
 *       - ステータスは、保存済みのステータスから移れるものだけを選べる。「終了」は「公開中」に戻せる
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type { Theme } from "../../services/api/types";
import ThemeForm from "./ThemeForm";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    updateTheme: vi.fn(),
    generateThemeDraft: vi.fn(),
  },
}));

/** 抽出ステージのプロンプトを変えてある下書きのテーマ */
const draftTheme: Theme = {
  _id: "650000000000000000000001",
  title: "働き方の見直し",
  description: "これからの働き方について意見を集めます。",
  status: "draft",
  pipelineConfig: {
    extraction: { prompt: "会話から課題だけを抜き出してください。" },
  },
};

const renderForm = (props: { theme: Theme }) =>
  render(
    <MemoryRouter>
      <ThemeForm {...props} />
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ThemeForm の編集", () => {
  test("AIパイプラインを表示せず、更新のときもパイプライン設定を送らない", async () => {
    // 前提: タイトルだけを書き換えて更新する
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(ok(draftTheme));
    renderForm({ theme: draftTheme });

    const titleInput = await screen.findByLabelText(/タイトル/);
    await user.clear(titleInput);
    await user.type(titleInput, "働き方と休み方の見直し");
    await user.click(screen.getByRole("button", { name: "更新" }));

    // 検証: AIパイプラインの区分はない
    expect(
      screen.queryByRole("heading", { name: "AIパイプライン" })
    ).not.toBeInTheDocument();
    // 検証: 書き換えたタイトルを送り、パイプライン設定は送らない
    expect(apiClient.updateTheme).toHaveBeenCalledTimes(1);
    const [themeId, payload] = vi.mocked(apiClient.updateTheme).mock.calls[0];
    expect(themeId).toBe(draftTheme._id);
    expect(payload.title).toBe("働き方と休み方の見直し");
    expect(payload).not.toHaveProperty("pipelineConfig");
  });
});

describe("ThemeForm の参加者への約束と返事（Issue #638）", () => {
  test.each(["draft", "active", "closed"] as const)(
    "%s のテーマで、保存済みの使い道を表示し、返事を書いて保存できる",
    async (status) => {
      const user = userEvent.setup();
      vi.mocked(apiClient.updateTheme).mockResolvedValue(ok(draftTheme));
      renderForm({
        theme: { ...draftTheme, status, resultUsage: "総務課が読みます。" },
      });

      expect(screen.getByLabelText("結果の使い道")).toHaveValue(
        "総務課が読みます。"
      );
      await user.type(
        screen.getByLabelText("主催者からの返事"),
        "会議を隔週にします。"
      );
      await user.click(screen.getByRole("button", { name: "更新" }));

      expect(apiClient.updateTheme).toHaveBeenCalledWith(
        draftTheme._id,
        expect.objectContaining({
          resultUsage: "総務課が読みます。",
          hostReply: "会議を隔週にします。",
        })
      );
    }
  );
});

describe("ThemeForm の、取り込んだテーマに残る返事（Issue #638）", () => {
  test.each([
    ["draft", "前の会の返事です。", true],
    ["draft", "", false],
    ["closed", "この会の返事です。", false],
  ] as const)(
    "%s のテーマで返事が「%s」のとき、消し忘れの注意を出すか: %s",
    (status, hostReply, expected) => {
      renderForm({ theme: { ...draftTheme, status, hostReply } });
      expect(screen.queryAllByText(/別の会に使い回すとき/)).toHaveLength(
        expected ? 1 : 0
      );
    }
  );
});

describe("ThemeForm のステータス", () => {
  test.each([
    ["draft", ["下書き（現在）", "公開中"]],
    ["active", ["公開中（現在）", "終了"]],
    ["closed", ["終了（現在）", "公開中", "アーカイブ"]],
    ["archived", ["アーカイブ（現在）", "終了"]],
  ] as const)("%s のテーマで選べるステータス", (status, expected) => {
    renderForm({ theme: { ...draftTheme, status } });

    const options = within(screen.getByLabelText("ステータス"))
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(expected);
  });

  test("終了したテーマを「公開中」に戻して保存できる", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(ok(draftTheme));
    renderForm({ theme: { ...draftTheme, status: "closed" } });

    await user.selectOptions(screen.getByLabelText("ステータス"), "公開中");
    await user.click(screen.getByRole("button", { name: "更新" }));

    expect(apiClient.updateTheme).toHaveBeenCalledWith(
      draftTheme._id,
      expect.objectContaining({ status: "active" })
    );
  });
});

describe("ThemeForm のタグ入力（issue #243）", () => {
  test("日本語入力の変換中の Enter ではタグを追加せず、変換確定後の Enter で追加する", async () => {
    // 前提: タグ欄に変換中の文字列「働き方」が入っている
    renderForm({ theme: draftTheme });
    const tagInput = await screen.findByPlaceholderText(
      "タグを入力してEnterまたはカンマで追加"
    );
    fireEvent.change(tagInput, { target: { value: "働き方" } });

    // 操作: 変換を確定するための Enter（isComposing: true）を押す
    fireEvent.keyDown(tagInput, { key: "Enter", isComposing: true });

    // 検証: タグは追加されず、入力中の文字列も残る
    expect(
      screen.queryByRole("button", { name: "タグ「働き方」を削除" })
    ).not.toBeInTheDocument();
    expect(tagInput).toHaveValue("働き方");

    // 操作: 変換確定後に、もう一度 Enter を押す
    fireEvent.keyDown(tagInput, { key: "Enter", isComposing: false });

    // 検証: タグが追加され、入力欄は空になる
    expect(
      screen.getByRole("button", { name: "タグ「働き方」を削除" })
    ).toBeInTheDocument();
    expect(tagInput).toHaveValue("");
  });

  test("keyCode 229（変換中を示す古い値）の Enter でもタグを追加しない", async () => {
    renderForm({ theme: draftTheme });
    const tagInput = await screen.findByPlaceholderText(
      "タグを入力してEnterまたはカンマで追加"
    );
    fireEvent.change(tagInput, { target: { value: "休み方" } });

    fireEvent.keyDown(tagInput, { key: "Enter", keyCode: 229 });

    expect(
      screen.queryByRole("button", { name: "タグ「休み方」を削除" })
    ).not.toBeInTheDocument();
  });
});

describe("ThemeForm の「AIで下書きを作る」（issue #201, #241）", () => {
  /** 参考資料から AI が作った下書き */
  const aiDraft = {
    title: "在宅勤務の制度の見直し",
    description:
      "在宅勤務の日数や申請の方法について、働き方の実情に合っているかを話し合います。",
    tags: ["働き方", "在宅勤務"],
  };

  /** 下書きのテーマ（タグ「人事」つき）の編集フォームを開き、ダイアログで下書きを作る */
  const openDialogAndGenerate = async (purpose?: string) => {
    const user = userEvent.setup();
    renderForm({ theme: { ...draftTheme, tags: ["人事"] } });
    await user.click(
      await screen.findByRole("button", { name: "AIで下書きを作る" })
    );
    const dialog = await screen.findByRole("dialog");
    if (purpose !== undefined) {
      await user.type(
        within(dialog).getByLabelText(/参加者に聞きたいこと/),
        purpose
      );
    }
    await user.click(
      within(dialog).getByRole("button", { name: "下書きを作る" })
    );
    return { user, dialog };
  };

  test("フォームに入力中の内容と、書いた「参加者に聞きたいこと」を添えて、このテーマの下書きを頼む", async () => {
    // 前提: 保存前にタイトルを書き換えてから、下書きを頼む
    const user = userEvent.setup();
    vi.mocked(apiClient.generateThemeDraft).mockResolvedValue(ok(aiDraft));
    renderForm({ theme: { ...draftTheme, tags: ["人事"] } });
    const titleInput = await screen.findByRole("textbox", { name: /タイトル/ });
    await user.clear(titleInput);
    await user.type(titleInput, "在宅勤務の見直し");
    await user.click(screen.getByRole("button", { name: "AIで下書きを作る" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText(/参加者に聞きたいこと/),
      "在宅勤務の日数の上限を変えるべきか聞きたい"
    );
    await user.click(
      within(dialog).getByRole("button", { name: "下書きを作る" })
    );

    // 検証: 保存済みの値ではなく、入力中の値を今の内容として送る
    expect(apiClient.generateThemeDraft).toHaveBeenCalledWith(draftTheme._id, {
      current: {
        title: "在宅勤務の見直し",
        description: "これからの働き方について意見を集めます。",
        tags: ["人事"],
      },
      purpose: "在宅勤務の日数の上限を変えるべきか聞きたい",
    });
  });

  test("項目ごとに今の内容と AI の下書きを並べて表示し、反映するまでフォームは変えない", async () => {
    vi.mocked(apiClient.generateThemeDraft).mockResolvedValue(ok(aiDraft));

    const { dialog } = await openDialogAndGenerate();

    // 検証: タイトル・説明・タグのそれぞれで、今の内容と下書きを並べる
    const titleRow = await within(dialog).findByRole("group", {
      name: "タイトル",
    });
    expect(titleRow).toHaveTextContent("働き方の見直し");
    expect(titleRow).toHaveTextContent("在宅勤務の制度の見直し");
    expect(
      within(dialog).getByRole("group", { name: "説明" })
    ).toHaveTextContent("在宅勤務の日数や申請の方法について");
    const tagsRow = within(dialog).getByRole("group", { name: "タグ" });
    expect(tagsRow).toHaveTextContent("人事");
    expect(tagsRow).toHaveTextContent("働き方、在宅勤務");
    // 検証: まだフォームは変わっていない
    expect(
      screen.getByLabelText(/^タイトル/, { selector: "input" })
    ).toHaveValue("働き方の見直し");
  });

  test("反映すると、フォームのタイトル・説明・タグを下書きで更新し、保存はしない。更新を押すと下書きの内容を保存する", async () => {
    vi.mocked(apiClient.generateThemeDraft).mockResolvedValue(ok(aiDraft));
    vi.mocked(apiClient.updateTheme).mockResolvedValue(ok(draftTheme));

    const { user, dialog } = await openDialogAndGenerate();
    await user.click(
      await within(dialog).findByRole("button", { name: "反映する" })
    );

    // 検証: ダイアログを閉じ、フォームの内容を下書きで置き換える。テーマはまだ保存しない
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByLabelText(/^タイトル/, { selector: "input" })
    ).toHaveValue("在宅勤務の制度の見直し");
    expect(screen.getByLabelText("説明")).toHaveValue(aiDraft.description);
    expect(
      screen.getByRole("button", { name: "タグ「働き方」を削除" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "タグ「人事」を削除" })
    ).not.toBeInTheDocument();
    expect(apiClient.updateTheme).not.toHaveBeenCalled();

    // 検証: 「更新」を押すと、下書きの内容を保存する
    await user.click(screen.getByRole("button", { name: "更新" }));
    expect(apiClient.updateTheme).toHaveBeenCalledWith(
      draftTheme._id,
      expect.objectContaining({
        title: aiDraft.title,
        description: aiDraft.description,
        tags: aiDraft.tags,
      })
    );
  });

  test("反映せずに閉じると、フォームの内容は変わらない", async () => {
    vi.mocked(apiClient.generateThemeDraft).mockResolvedValue(ok(aiDraft));

    const { user, dialog } = await openDialogAndGenerate();
    await within(dialog).findByRole("group", { name: "タイトル" });
    await user.click(
      within(dialog).getByRole("button", { name: "反映しない" })
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByLabelText(/^タイトル/, { selector: "input" })
    ).toHaveValue("働き方の見直し");
  });

  test("下書きを作れなかったときは、理由をダイアログに表示し、反映できない", async () => {
    vi.mocked(apiClient.generateThemeDraft).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "参考資料を添付してから、下書きを作ってください。",
          409
        )
      )
    );

    const { dialog } = await openDialogAndGenerate();

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "参考資料を添付してから、下書きを作ってください。"
    );
    expect(
      within(dialog).queryByRole("button", { name: "反映する" })
    ).not.toBeInTheDocument();
  });

  test("意見募集中のテーマでも使え、説明の変更がチャットAIの振る舞いを変えることを示す", async () => {
    const user = userEvent.setup();
    renderForm({ theme: { ...draftTheme, status: "active" } });

    await user.click(
      await screen.findByRole("button", { name: "AIで下書きを作る" })
    );

    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "意見募集中のテーマです。説明を変えて保存すると、参加者と対話するAIの振る舞いも変わります。"
    );
  });

  test("下書きのテーマでは、意見募集中の注意を出さない", async () => {
    const user = userEvent.setup();
    renderForm({ theme: draftTheme });

    await user.click(
      await screen.findByRole("button", { name: "AIで下書きを作る" })
    );

    expect(await screen.findByRole("dialog")).not.toHaveTextContent(
      "意見募集中のテーマです。"
    );
  });
});

describe("ThemeForm の公開時の確認（issue #273）", () => {
  test("ソースガイドが無い資料があり公開を断られたときは、理由をフォームの上に表示し、画面を移らない", async () => {
    // 前提: 準備中のテーマを公開しようとしたが、参考資料のソースガイドが作成されていない
    const user = userEvent.setup();
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(apiClient.updateTheme).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "参考資料のソースガイドが作成されていないため、公開できません。参考資料の欄でソースガイドを作成してから公開してください: 制度要領.pdf（未作成）",
          409
        )
      )
    );
    renderForm({ theme: draftTheme });

    await user.click(await screen.findByRole("button", { name: "更新" }));

    // 検証: ブラウザのダイアログではなく、フォームの中に理由を出す（どの資料かを読みながら直せるように）
    expect(
      await screen.findByText(/制度要領\.pdf（未作成）/)
    ).toBeInTheDocument();
    expect(alertSpy).not.toHaveBeenCalled();
  });
});

describe("ThemeForm の意見の公開のしかた（Issue #512）", () => {
  const selectBox = () => screen.getByLabelText("意見の公開");

  test("設定の無い前からのテーマは「すぐに公開する」と表示し、選び直さなければ送らない", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(ok(draftTheme));
    renderForm({ theme: draftTheme });

    expect(selectBox()).toHaveValue("automatic");
    await user.click(screen.getByRole("button", { name: "更新" }));

    const [, payload] = vi.mocked(apiClient.updateTheme).mock.calls[0];
    expect(payload.opinionPublicationMode).toBeUndefined();
  });

  test("公開中のテーマでも切り替えて保存できる", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(ok(draftTheme));
    renderForm({ theme: { ...draftTheme, status: "active" } });

    await user.selectOptions(selectBox(), "管理者が確かめてから公開する");
    expect(
      screen.getByText(/すでに公開した意見は、公開のままです/)
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "更新" }));

    expect(apiClient.updateTheme).toHaveBeenCalledWith(
      draftTheme._id,
      expect.objectContaining({ opinionPublicationMode: "after_review" })
    );
  });

  test("すぐに公開する設定に戻すとき、確認待ちの意見は公開されないと伝える", async () => {
    const user = userEvent.setup();
    renderForm({
      theme: { ...draftTheme, opinionPublicationMode: "after_review" },
    });

    expect(selectBox()).toHaveValue("after_review");
    await user.selectOptions(selectBox(), "すぐに公開する");

    expect(
      screen.getByText(/いま確認待ちの意見は、自動では公開されません/)
    ).toBeInTheDocument();
  });
});
