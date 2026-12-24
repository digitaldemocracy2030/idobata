/**
 * モデルの選択欄（ModelPicker）のテスト（Issue #568）
 *
 * 目的: 接続先の種類に合わせて、モデルを迷わず選べることを検証する。
 *       - OpenRouter: 開くと推奨だけを出し、残りは名前・ID で検索する。一覧に無い ID も手で入力できる
 *       - OpenAI 互換: 接続先が返した一覧を候補にし、推奨は出さない
 *       - Azure OpenAI: デプロイ名の手入力を主にし、一覧は参考として見せる（候補にも警告にも使わない）
 *       - 提供終了の予定と、一覧に無いモデルを知らせる
 *       - キーボードで選べ、日本語入力の変換を確定する Enter では選ばない
 */
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { useState } from "react";
import { describe, expect, test, vi } from "vitest";
import type { LlmProviderKind } from "../../services/api/types";
import type { ModelListResult } from "../../utils/modelList";
import ModelPicker from "./ModelPicker";

const detail = (name: string, override = {}) => ({
  name,
  inputUsdPerMillionTokens: 0.825,
  outputUsdPerMillionTokens: 4.125,
  contextLength: 1000000,
  expirationDate: null,
  isCandidate: true,
  ...override,
});

/** OpenRouter の一覧: 推奨1件、ほかの候補2件、候補にしない1件 */
const openRouterList: ModelListResult = {
  kind: "loaded",
  models: ["example/image", "example/news", "google/flash", "mistral/large"],
  details: {
    "google/flash": detail("Google: Flash"),
    "mistral/large": detail("Mistral: Large"),
    "example/news": detail("Example: News", { expirationDate: "2027-01-28" }),
    "example/image": detail("Example: Image", { isCandidate: false }),
  },
  recommended: [{ id: "google/flash", usage: "費用と質のバランス" }],
};

const gatewayList: ModelListResult = {
  kind: "loaded",
  models: ["社内-上位モデル", "社内-標準モデル"],
};

/** 値を持つ親の中に選択欄を置く */
const Harness = ({
  providerKind,
  list,
  initialValue = "",
}: {
  providerKind: LlmProviderKind | null;
  list: ModelListResult;
  initialValue?: string;
}) => {
  const [value, setValue] = useState(initialValue);
  return (
    <>
      <label htmlFor="model">モデル</label>
      <ModelPicker
        id="model"
        value={value}
        onChange={setValue}
        providerKind={providerKind}
        list={list}
        emptyLabel="システム設定に従う"
      />
    </>
  );
};

const optionNames = () =>
  screen
    .queryAllByRole("option")
    .map((option) => option.getAttribute("data-model"));

describe("OpenRouter", () => {
  test("開くと推奨だけを、用途・単価と一緒に出し、残りの件数を伝える", async () => {
    const user = userEvent.setup();
    render(<Harness providerKind="openrouter" list={openRouterList} />);
    await user.click(screen.getByLabelText("モデル"));

    expect(screen.getByRole("group", { name: "推奨" })).toBeInTheDocument();
    expect(optionNames()).toEqual(["google/flash"]);
    expect(screen.getByRole("option")).toHaveTextContent("費用と質のバランス");
    expect(screen.getByRole("option")).toHaveTextContent("$0.825");
    // 検証: 候補が長くてもスクロールせずに読めるよう、案内は候補より前に出す
    expect(
      screen
        .getByText("ほかの 2 件は、名前か ID を入力して探せます。")
        .compareDocumentPosition(screen.getByRole("listbox"))
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  test("名前・ID で検索して選べる。候補にしないモデルは検索にも出ない", async () => {
    const user = userEvent.setup();
    render(<Harness providerKind="openrouter" list={openRouterList} />);
    const input = screen.getByLabelText("モデル");

    await user.type(input, "example");
    expect(optionNames()).toEqual(["example/news"]);
    await user.clear(input);
    await user.type(input, "MISTRAL: la");
    expect(optionNames()).toEqual(["mistral/large"]);
    await user.click(screen.getByRole("option"));

    expect(input).toHaveValue("mistral/large");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  test("選んだモデルの提供終了の予定日を知らせる", () => {
    render(
      <Harness
        providerKind="openrouter"
        list={openRouterList}
        initialValue="example/news"
      />
    );
    expect(
      screen.getByText(/2027-01-28 に提供が終わる予定です/)
    ).toBeInTheDocument();
  });

  test.each([
    ["一覧に無い ID", "example/typo", true],
    ["候補にしないが、一覧にある ID", "example/image", false],
    ["一覧にあるモデルの派生版", "google/flash:nitro", false],
  ])("%s を手で入力したときの警告", (_name, value, isWarned) => {
    render(
      <Harness
        providerKind="openrouter"
        list={openRouterList}
        initialValue={value}
      />
    );
    expect(screen.getByLabelText("モデル")).toHaveValue(value);
    expect(screen.queryAllByText(/一覧に無いモデルです/)).toHaveLength(
      isWarned ? 1 : 0
    );
  });

  test("constructor など、オブジェクトが元から持つ名前を入力しても表示が壊れない", () => {
    render(
      <Harness
        providerKind="openrouter"
        list={openRouterList}
        initialValue="constructor"
      />
    );
    expect(screen.getByText(/一覧に無いモデルです/)).toBeInTheDocument();
  });

  test("選択を消して、システム設定に従う状態に戻せる", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        providerKind="openrouter"
        list={openRouterList}
        initialValue="google/flash"
      />
    );
    await user.click(
      screen.getByRole("button", { name: "システム設定に従う" })
    );

    expect(screen.getByLabelText("モデル")).toHaveValue("");
    expect(
      screen.queryByRole("button", { name: "システム設定に従う" })
    ).not.toBeInTheDocument();
  });
});

describe("キーボード", () => {
  test("矢印キーと Enter で選び、Esc で閉じる", async () => {
    const user = userEvent.setup();
    render(<Harness providerKind="openai-compatible" list={gatewayList} />);
    const input = screen.getByLabelText("モデル");
    await user.click(input);
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(input).toHaveAttribute(
      "aria-activedescendant",
      screen.getByRole("option", { selected: true }).id
    );
    await user.keyboard("{Enter}");
    expect(input).toHaveValue("社内-標準モデル");

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  test("選んでいる途中で候補が減っても、Enter で無い候補を選ばない", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const props = {
      id: "model",
      value: "",
      onChange,
      providerKind: "openai-compatible",
    } as const;
    const { rerender } = render(<ModelPicker {...props} list={gatewayList} />);
    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{ArrowDown}{ArrowDown}");
    rerender(
      <ModelPicker
        {...props}
        list={{ kind: "loaded", models: ["社内-上位モデル"] }}
      />
    );
    await user.keyboard("{Enter}");

    expect(onChange).not.toHaveBeenCalled();
  });

  test("候補を選ばずに Enter を押すと（フォームの送信）、候補を閉じる", async () => {
    const user = userEvent.setup();
    render(<Harness providerKind="openai-compatible" list={gatewayList} />);
    await user.click(screen.getByLabelText("モデル"));
    await user.keyboard("{Enter}");

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  test("日本語入力の変換を確定する Enter では、候補を選ばない", async () => {
    const user = userEvent.setup();
    render(<Harness providerKind="openai-compatible" list={gatewayList} />);
    const input = screen.getByLabelText("モデル");
    await user.click(input);
    await user.keyboard("{ArrowDown}");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });

    expect(input).toHaveValue("");
  });
});

describe("OpenAI 互換", () => {
  test("接続先が返した一覧を候補にし、推奨は出さない", async () => {
    const user = userEvent.setup();
    render(<Harness providerKind="openai-compatible" list={gatewayList} />);
    await user.click(screen.getByLabelText("モデル"));

    expect(optionNames()).toEqual(["社内-上位モデル", "社内-標準モデル"]);
    expect(
      screen.queryByRole("group", { name: "推奨" })
    ).not.toBeInTheDocument();
  });

  test("一覧を取れなくても、理由を伝えて手で入力できる", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        providerKind="openai-compatible"
        list={{ kind: "failed", message: "接続できませんでした。" }}
      />
    );
    await user.type(screen.getByLabelText("モデル"), "社内-標準モデル");

    expect(screen.getByLabelText("モデル")).toHaveValue("社内-標準モデル");
    expect(
      screen.getByText(/一覧を取得できませんでした.*手で入力してください/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/一覧に無いモデルです/)).not.toBeInTheDocument();
  });
});

describe("Azure OpenAI", () => {
  test("デプロイ名を手で入力し、一覧は参考として見せる。候補にも警告にも使わない", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        providerKind="azure-openai"
        list={{ kind: "loaded", models: ["gpt-6-luna"] }}
      />
    );
    const input = screen.getByLabelText("モデル");
    await user.type(input, "opinion-extract");

    expect(input).toHaveValue("opinion-extract");
    expect(input).toHaveAttribute("placeholder", "システム設定に従う");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.queryByText(/一覧に無いモデルです/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/デプロイ名を入力してください/)
    ).toBeInTheDocument();
    expect(screen.getByText(/デプロイ名とは限りません/)).toBeInTheDocument();
    expect(screen.getByText("gpt-6-luna")).toBeInTheDocument();
  });

  test("編集できない欄には、入力の案内を出さない", () => {
    render(
      <ModelPicker
        id="model"
        value="opinion-extract"
        onChange={() => {}}
        providerKind="azure-openai"
        list={{ kind: "loaded", models: ["gpt-6-luna"] }}
        disabled
      />
    );
    expect(
      screen.queryByText(/デプロイ名を入力してください/)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/デプロイ名とは限りません/)
    ).not.toBeInTheDocument();
  });
});
