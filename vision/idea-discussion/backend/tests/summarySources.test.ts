/**
 * まとめの項目と、もとの意見の対応のテスト
 *
 * 目的: 意見が 10 件以上あるとき（番号が 2 桁になるとき）も、LLM が返した番号を読めることを確かめる。
 *       読めないと、もとの意見がある項目まで、まとめから落ちてしまう。
 */
import { describe, expect, it } from "vitest";
import { numberOpinions, readSources } from "../services/summarySources.js";

describe("readSources", () => {
  const texts = Array.from({ length: 12 }, (_, i) => `意見${i + 1}`);
  const { ids, problems } = numberOpinions(texts, texts);

  it("2 桁の番号を、1 桁の番号と取り違えずに読む", () => {
    expect(problems[11]).toBe("[P12] 意見12");
    expect(readSources({ sources: ["P12", "[S10]"] }, ids)).toEqual([
      "P12",
      "S10",
    ]);
  });

  it("渡していない番号は落とす", () => {
    expect(readSources({ sources: ["P13", "P120", "P1"] }, ids)).toEqual([
      "P1",
    ]);
  });
});
