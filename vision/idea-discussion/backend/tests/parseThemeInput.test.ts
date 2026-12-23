/**
 * parseThemeInput（テーマ作成・更新リクエストボディの検証）のユニットテスト
 *
 * 目的: issue #149 の対応として、テーマの作成・更新 API が受け取る値を、
 *       更新クエリに入れる前に型で検証することを確認する。
 *       オブジェクトなど想定外の型の値は、そのまま MongoDB のクエリに入ると
 *       演算子（$ で始まるキー）として解釈されうるため、エラーにする。
 * 前提: 送られていないフィールド（undefined）は「変更しない」を表し、結果にも含めない。
 */
import { describe, expect, test } from "vitest";
import { parseThemeInput } from "../utils/parseThemeInput.js";

describe("parseThemeInput - 正常な入力", () => {
  test("管理画面が送る形のボディを、そのまま検証済みの値として返すこと", () => {
    const result = parseThemeInput({
      title: "新人研修 2026 春",
      description: "職場の困りごとを話し合うテーマ",
      status: "active",
      customPrompt: "参加者の話を丁寧に聞き返してください",
      tags: ["研修", "職場環境"],
      pipelineConfig: {
        chat: { model: "openai/gpt-5.4", prompt: "やさしく問いかけてください" },
        linking: { model: "openai/gpt-5.4-mini" },
      },
    });

    expect(result._unsafeUnwrap()).toEqual({
      title: "新人研修 2026 春",
      description: "職場の困りごとを話し合うテーマ",
      status: "active",
      customPrompt: "参加者の話を丁寧に聞き返してください",
      tags: ["研修", "職場環境"],
      pipelineConfig: {
        chat: { model: "openai/gpt-5.4", prompt: "やさしく問いかけてください" },
        linking: { model: "openai/gpt-5.4-mini" },
      },
    });
  });

  test("送られていないフィールドは結果に含めないこと", () => {
    const result = parseThemeInput({ title: "地域の防災を考える" });

    expect(result._unsafeUnwrap()).toEqual({ title: "地域の防災を考える" });
  });

  test("tags が null の場合は空配列として扱うこと（従来の挙動）", () => {
    const result = parseThemeInput({ tags: null });

    expect(result._unsafeUnwrap()).toEqual({ tags: [] });
  });

  test.each([5, null, 1, "5"])(
    "廃止した最小寄与人数（minContributors）は、値が %s でも受け取らずに捨てること",
    (minContributors) => {
      // 以前の管理画面はテーマの保存のたびに minContributors を送っていたため、エラーにはしない
      const result = parseThemeInput({
        title: "地域の防災を考える",
        minContributors,
      });

      expect(result._unsafeUnwrap()).toEqual({ title: "地域の防災を考える" });
    }
  );

  test("embeddingModel（埋め込みモデル、issue #291）が許可されたモデルなら受け付けること", () => {
    const result = parseThemeInput({
      embeddingModel: "openai/text-embedding-3-large",
    });

    expect(result._unsafeUnwrap()).toEqual({
      embeddingModel: "openai/text-embedding-3-large",
    });
  });

  test.each(["llm", "clustering"])(
    "questionGenerationMethod（重要論点の生成方法、issue #296）が %s の場合は受け付けること",
    (questionGenerationMethod) => {
      const result = parseThemeInput({ questionGenerationMethod });

      expect(result._unsafeUnwrap()).toEqual({ questionGenerationMethod });
    }
  );

  test.each([true, false])(
    "showWithdrawnQuestions（取り下げた論点の表示、issue #272）が %s の場合は受け付けること",
    (showWithdrawnQuestions) => {
      const result = parseThemeInput({ showWithdrawnQuestions });

      expect(result._unsafeUnwrap()).toEqual({ showWithdrawnQuestions });
    }
  );

  test("ボディが undefined（空のリクエスト）の場合は、何も変更しない入力として扱うこと", () => {
    const result = parseThemeInput(undefined);

    expect(result._unsafeUnwrap()).toEqual({});
  });
});

describe("parseThemeInput - 不正な入力", () => {
  test.each([
    ["title がオブジェクト（クエリ演算子）", { title: { $ne: "" } }],
    [
      "description がオブジェクト",
      { description: { $set: { status: "draft" } } },
    ],
    ["customPrompt が数値", { customPrompt: 123 }],
    [
      "embeddingModel が許可されていないモデル",
      { embeddingModel: "openai/unknown-embedding" },
    ],
    ["embeddingModel がオブジェクト", { embeddingModel: { $ne: "" } }],
    ["embeddingModel が null", { embeddingModel: null }],
    [
      "questionGenerationMethod が定義にない方式",
      { questionGenerationMethod: "auto" },
    ],
    [
      "questionGenerationMethod がオブジェクト",
      { questionGenerationMethod: { $ne: "" } },
    ],
    ["questionGenerationMethod が null", { questionGenerationMethod: null }],
    ["status が定義にない値", { status: "deleted" }],
    ["status がオブジェクト", { status: { $ne: "draft" } }],
    ["tags が文字列", { tags: "研修" }],
    ["tags にオブジェクトが含まれる", { tags: ["研修", { $gt: "" }] }],
    ["pipelineConfig が配列", { pipelineConfig: [] }],
    [
      "pipelineConfig に存在しないステージがある",
      { pipelineConfig: { unknown_stage: { model: "openai/gpt-5.4" } } },
    ],
    [
      "pipelineConfig の model がオブジェクト",
      { pipelineConfig: { chat: { model: { $ne: "" } } } },
    ],
    [
      "pipelineConfig の prompt が数値",
      { pipelineConfig: { chat: { prompt: 1 } } },
    ],
    [
      "pipelineConfig のステージ設定が文字列",
      { pipelineConfig: { chat: "openai/gpt-5.4" } },
    ],
    ["showWithdrawnQuestions が文字列", { showWithdrawnQuestions: "true" }],
    ["showWithdrawnQuestions が null", { showWithdrawnQuestions: null }],
    ["ボディが配列", []],
  ])("%s の場合はエラーを返すこと", (_label, body) => {
    const result = parseThemeInput(body);

    expect(result.isErr()).toBe(true);
  });
});
