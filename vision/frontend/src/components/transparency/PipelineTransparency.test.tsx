/**
 * PipelineTransparency のテスト
 *
 * 目的: 透明性欄に、プロンプトの変更履歴に加えて参考資料の変更履歴
 *       （日時・資料名・変更の種類の日本語ラベル・理由）が表示されることを検証する。
 * 注意: apiClient をモックし、API応答だけを差し替えて表示を確かめる。
 */

import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TransparencyResponse } from "../../services/api/apiClient";

const { getThemeTransparency } = vi.hoisted(() => ({
  getThemeTransparency: vi.fn(),
}));

vi.mock("../../services/api/apiClient", () => ({
  apiClient: { getThemeTransparency },
}));

import { PipelineTransparency } from "./PipelineTransparency";

/** 成功結果（isOk と value を持つ最小のモック）を作る */
const okResult = (value: TransparencyResponse) => ({
  isOk: () => true,
  value,
});

describe("PipelineTransparency の参考資料の変更履歴", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    root?.unmount();
    document.body.removeChild(container);
    vi.clearAllMocks();
  });

  async function renderWith(response: TransparencyResponse) {
    getThemeTransparency.mockResolvedValue(okResult(response));
    await act(async () => {
      root = createRoot(container);
      root.render(<PipelineTransparency themeId="テーマID001" />);
    });
  }

  it("資料名・変更の種類（日本語）・理由・日時を表示する", async () => {
    await renderWith({
      showTransparency: true,
      stages: [],
      documentChangeLogs: [
        {
          action: "add",
          fileName: "市の総合計画.pdf",
          reason: "議論の前提として追加したため",
          changedAt: "2026-04-01T09:00:00.000Z",
        },
        {
          action: "update",
          fileName: "市の総合計画.pdf",
          reason: "最新版に差し替えたため",
          changedAt: "2026-04-02T09:00:00.000Z",
        },
        {
          action: "delete",
          fileName: "古い議事録.txt",
          reason: "内容が古くなったため",
          changedAt: "2026-04-03T09:00:00.000Z",
        },
        {
          action: "update_source_guide",
          fileName: "市の総合計画.pdf",
          reason: "要約の誤りを直したため",
          changedAt: "2026-04-04T09:00:00.000Z",
        },
      ],
    });

    const text = container.textContent ?? "";
    expect(text).toContain("参考資料の変更履歴");
    expect(text).toContain("市の総合計画.pdf");
    expect(text).toContain("古い議事録.txt");
    expect(text).toContain("理由: 最新版に差し替えたため");
    expect(text).toContain("追加");
    expect(text).toContain("更新");
    expect(text).toContain("削除");
    expect(text).toContain("ソースガイドの更新");
    // 生の識別子は画面に出さない
    expect(text).not.toContain("update_source_guide");
    expect(text).toContain(
      new Date("2026-04-01T09:00:00.000Z").toLocaleString("ja-JP")
    );
  });

  it("参考資料の変更履歴が空のときは見出しを表示しない", async () => {
    await renderWith({
      showTransparency: true,
      stages: [],
      documentChangeLogs: [],
    });

    expect(container.textContent).not.toContain("参考資料の変更履歴");
  });

  it("システム設定からのモデルの変更は、1 回の変更を 1 件に、前後のモデルが同じ処理を 1 行にまとめる", async () => {
    const stage = (id: string, name: string) => ({
      id,
      name,
      description: "",
      order: 1,
      defaultModel: "",
      defaultPrompt: "",
      sourceFile: "",
    });
    const change = {
      origin: "system" as const,
      reason: "システム設定のモデルを変更したため",
      changedAt: "2026-04-01T09:00:00.000Z",
    };
    await renderWith({
      showTransparency: true,
      stages: [
        stage("chat", "AIチャット"),
        stage("report", "レポート生成"),
        stage("linking", "結び付け"),
      ],
      changeLogs: [
        { ...change, stageId: "chat", previousModel: "前", newModel: "後" },
        { ...change, stageId: "report", previousModel: "前", newModel: "後" },
        { ...change, stageId: "linking", previousModel: "前" },
        {
          stageId: "chat",
          reason: "誤字を直した",
          changedAt: change.changedAt,
        },
      ],
    });

    const text = container.textContent ?? "";
    expect(text.split(change.reason)).toHaveLength(2);
    expect(text).toContain("前 → 後（AIチャット、レポート生成）");
    expect(text).toContain("前 → モデル未設定（結び付け）");
    // 緊急修正にも、処理の ID ではなく名前を出す
    expect(text).toContain("] AIチャット理由: 誤字を直した");
  });
});
