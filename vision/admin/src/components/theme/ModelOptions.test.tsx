/**
 * ModelOptions のテスト
 *
 * 目的: AIパイプラインのモデル選択欄に、次の選択肢が出ることを確かめる。
 *       - 2026年12月時点の新しいモデル（安価な後継モデルを含む）
 *       - パイプラインの既定モデル（プレビュー版を含む）。既定値が「(カスタム)」扱いにならないようにするため
 *       - 一覧にないモデルを選択中の場合は、そのモデルを「(カスタム)」として先頭に出す
 *       - 選択肢の表示に、100万トークンあたりの入力・出力の単価を出す。同じ単価で費用の目安を計算できる（issue #273）
 */
import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, test } from "vitest";
import ModelOptions, { findModelPricing } from "./ModelOptions";

/**
 * ModelOptions を <select> の中に描画し、選択肢の value 一覧を返す
 *
 * @param currentModel - 選択中のモデルID
 * @returns 描画された <option> の value（表示順）
 */
const renderOptionValues = (currentModel: string): string[] => {
  render(
    <select aria-label="モデル" value={currentModel} onChange={() => {}}>
      <ModelOptions currentModel={currentModel} />
    </select>
  );
  return screen
    .getAllByRole("option")
    .map((option) => option.getAttribute("value") ?? "");
};

describe("ModelOptions", () => {
  test("新しいモデルを選択肢に含む", () => {
    const values = renderOptionValues("google/gemini-3.1-flash-lite");

    expect(values).toEqual(
      expect.arrayContaining([
        "google/gemini-3.1-flash-lite",
        "google/gemini-3.8-flash",
        "google/gemini-4-hydrogen",
        "anthropic/claude-haiku-5.5",
        "anthropic/claude-sonnet-5.5",
        "anthropic/claude-opus-5.5",
        "openai/gpt-6-luna",
        "openai/gpt-6.1-terra",
        "openai/gpt-6.2-sol",
      ])
    );
  });

  test("パイプラインの既定モデルは、カスタム扱いにならず一覧に含まれる", () => {
    // pipelineStages.ts の defaultModel で使われているモデル
    const defaultModels = [
      "google/gemini-3.1-flash-lite",
      "google/gemini-3.8-flash",
      "openai/gpt-6-luna",
    ];

    for (const model of defaultModels) {
      const { unmount } = render(
        <select aria-label="モデル" value={model} onChange={() => {}}>
          <ModelOptions currentModel={model} />
        </select>
      );
      expect(screen.queryByText(/\(カスタム\)/)).not.toBeInTheDocument();
      expect(
        screen.getAllByRole("option").map((o) => o.getAttribute("value"))
      ).toContain(model);
      unmount();
    }
  });

  test("後継モデルに置き換えた古いモデルは一覧に出さない", () => {
    const values = renderOptionValues("google/gemini-3.1-flash-lite");

    expect(values).not.toContain("google/gemini-3-flash-preview");
    expect(values).not.toContain("anthropic/claude-opus-4.6");
    expect(values).not.toContain("openai/gpt-5.4-mini");
    expect(values).not.toContain("openai/gpt-5.4");
  });

  test("一覧から外したモデルを選択中の場合は、「システム設定に従う」のすぐ下にカスタムとして出して設定を失わない", () => {
    const values = renderOptionValues("openai/gpt-5.4");

    expect(values.slice(0, 2)).toEqual(["", "openai/gpt-5.4"]);
    expect(screen.getByText("openai/gpt-5.4 (カスタム)")).toBeInTheDocument();
  });
});

describe("モデルの単価（issue #273）", () => {
  test("選択肢に、100万トークンあたりの入力・出力の単価とコンテキスト長を表示する", () => {
    renderOptionValues("google/gemini-3.1-flash-lite");

    expect(
      screen.getByRole("option", {
        name: "Gemini 3.1 Flash Lite ($0.25/$1.50/M, 1Mctx)",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", {
        name: "Gemini 3.8 Flash ($0.825/$4.125/M, 1Mctx)",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", {
        name: "Claude Sonnet 5.5 ($2/$10/M, 1Mctx)",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "GPT-6 Luna ($0.10/$0.50/M, 1Mctx)" })
    ).toBeInTheDocument();
  });

  test("一覧のモデルは、表示と同じ100万トークンあたりの単価を返す", () => {
    expect(findModelPricing("google/gemini-3.8-flash")).toEqual({
      name: "Gemini 3.8 Flash",
      inputUsdPerMillionTokens: 0.825,
      outputUsdPerMillionTokens: 4.125,
    });
  });

  test("一覧にないモデルの単価は分からないため null を返す", () => {
    expect(findModelPricing("openai/gpt-5.4")).toBeNull();
  });
});
