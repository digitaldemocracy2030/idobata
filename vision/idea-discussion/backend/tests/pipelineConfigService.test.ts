/**
 * pipelineConfigService のユニットテスト
 *
 * 目的: resolveStageConfig 関数のフォールバックロジックおよび変数置換を検証する。
 *       優先度: pipelineConfig > customPrompt（chatステージのみ）> デフォルト値
 *       {{theme_title}} / {{theme_description}} 変数が実値に置換されることも検証する。
 * 注意: Theme モデルおよび pipelineStages 定数をモックして外部依存を排除している。
 */

import { beforeEach, describe, expect, test, vi } from "vitest";

// pipelineStages.js のモック
vi.mock("../constants/pipelineStages.js", () => ({
  getPipelineStageById: vi.fn((stageId: string) => {
    const stages: Record<
      string,
      { id: string; tier: string; defaultModel: string; defaultPrompt: string }
    > = {
      chat: {
        id: "chat",
        tier: "standard",
        defaultModel: "デフォルトモデル/chat",
        defaultPrompt: "チャットのデフォルトプロンプトです。",
      },
      question_generation: {
        id: "question_generation",
        tier: "standard",
        defaultModel: "デフォルトモデル/question_generation",
        defaultPrompt: "重要論点生成のデフォルトプロンプトです。",
      },
      linking: {
        id: "linking",
        tier: "pro",
        defaultModel: "デフォルトモデル/linking",
        defaultPrompt: "リンキングのデフォルトプロンプトです。",
      },
    };
    return stages[stageId];
  }),
}));

// 段のモデルの解決のモック。既定は、OpenRouter で段のモデルを登録していない状態（ステージの既定モデルを返す）
vi.mock("../services/llmConnectionService.js", async (importOriginal) => ({
  // エラーの型は本物を使う
  LlmModelNotConfiguredError: (
    await importOriginal<typeof import("../services/llmConnectionService.js")>()
  ).LlmModelNotConfiguredError,
  resolveTierModel: vi.fn(),
}));

// Theme モデルのモック
vi.mock("../models/Theme.js", () => ({
  default: {
    findById: vi.fn(),
  },
}));

import Theme from "../models/Theme.js";
import {
  LlmModelNotConfiguredError,
  resolveTierModel,
} from "../services/llmConnectionService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";

/**
 * pipelineConfig の Map をシミュレートするヘルパー
 */
const createMockTheme = (
  overrides: {
    title?: string;
    description?: string;
    customPrompt?: string | null;
    pipelineConfig?: Record<string, { model?: string; prompt?: string }>;
  } = {}
) => {
  const pipelineConfigMap = new Map(
    Object.entries(overrides.pipelineConfig || {})
  );
  return {
    _id: "テーマID001",
    title: overrides.title ?? "若者の就職支援",
    // description が明示的に undefined で渡された場合は undefined のままにする
    description:
      "description" in overrides
        ? overrides.description
        : "若者の就労機会を拡大するための政策を議論します。",
    customPrompt: overrides.customPrompt ?? null,
    pipelineConfig: {
      get: (key: string) => pipelineConfigMap.get(key),
    },
  };
};

describe("resolveStageConfig", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveTierModel).mockImplementation(
      async (_tier, openRouterDefault) => openRouterDefault
    );
  });

  describe("接続先の段のモデル（Issue #552）", () => {
    test("テーマで上書きしていなければ、ステージの段に登録したモデルを使う", async () => {
      // 前提: 管理画面で、上位の段（pro）にモデルを登録している
      vi.mocked(resolveTierModel).mockImplementation(async (tier, def) =>
        tier === "pro" ? "gpt-4.1" : def
      );
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme()
      );

      const result = await resolveStageConfig("テーマID001", "linking");

      expect(result.model).toBe("gpt-4.1");
      expect(resolveTierModel).toHaveBeenCalledWith(
        "pro",
        "デフォルトモデル/linking"
      );
    });

    test("テーマでモデルを上書きしていれば、段のモデルより優先する", async () => {
      vi.mocked(resolveTierModel).mockResolvedValue("gpt-4.1");
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({
          pipelineConfig: { linking: { model: "テーマのモデル" } },
        })
      );

      const result = await resolveStageConfig("テーマID001", "linking");

      expect(result.model).toBe("テーマのモデル");
    });

    test("段のモデルが未登録（OpenRouter 以外）なら、既定のモデルにせずエラーをそのまま投げる", async () => {
      vi.mocked(resolveTierModel).mockRejectedValue(
        new LlmModelNotConfiguredError("pro")
      );
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme()
      );

      await expect(
        resolveStageConfig("テーマID001", "linking")
      ).rejects.toBeInstanceOf(LlmModelNotConfiguredError);
    });
  });

  describe("デフォルト値へのフォールバック", () => {
    test("pipelineConfig が空でカスタム設定なし → デフォルト値を返す", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme()
      );

      const result = await resolveStageConfig(
        "テーマID001",
        "question_generation"
      );

      expect(result.model).toBe("デフォルトモデル/question_generation");
      expect(result.prompt).toBe("重要論点生成のデフォルトプロンプトです。");
    });

    test("未知のステージID → エラーをスロー", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme()
      );

      await expect(
        resolveStageConfig("テーマID001", "unknown_stage")
      ).rejects.toThrow("unknown_stage");
    });

    test("pipelineConfig で model を空文字にオーバーライドした場合 → エラーをスロー", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({
          pipelineConfig: {
            linking: { model: "" },
          },
        })
      );

      await expect(
        resolveStageConfig("テーマID001", "linking")
      ).rejects.toThrow("model");
    });

    test("テーマが存在しない → デフォルト値を返す", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(null);

      const result = await resolveStageConfig("存在しないID", "chat");

      expect(result.model).toBe("デフォルトモデル/chat");
      expect(result.prompt).toBe("チャットのデフォルトプロンプトです。");
    });

    test("DB エラー発生時 → デフォルト値を返す", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("MongoDBエラー")
      );

      const result = await resolveStageConfig("テーマID001", "linking");

      expect(result.model).toBe("デフォルトモデル/linking");
      expect(result.prompt).toBe("リンキングのデフォルトプロンプトです。");
    });
  });

  describe("カスタム pipelineConfig の優先", () => {
    test("pipelineConfig にモデルとプロンプトが設定されている → カスタム値を返す", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({
          pipelineConfig: {
            question_generation: {
              model: "カスタムモデル",
              prompt: "カスタム重要論点プロンプト",
            },
          },
        })
      );

      const result = await resolveStageConfig(
        "テーマID001",
        "question_generation"
      );

      expect(result.model).toBe("カスタムモデル");
      expect(result.prompt).toBe("カスタム重要論点プロンプト");
    });

    test("pipelineConfig にモデルのみ設定 → モデルはカスタム、プロンプトはデフォルト", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({
          pipelineConfig: {
            linking: { model: "カスタムリンキングモデル" },
          },
        })
      );

      const result = await resolveStageConfig("テーマID001", "linking");

      expect(result.model).toBe("カスタムリンキングモデル");
      expect(result.prompt).toBe("リンキングのデフォルトプロンプトです。");
    });

    test("pipelineConfig にプロンプトのみ設定 → プロンプトはカスタム、モデルはデフォルト", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({
          pipelineConfig: {
            linking: { prompt: "カスタムリンキングプロンプト" },
          },
        })
      );

      const result = await resolveStageConfig("テーマID001", "linking");

      expect(result.prompt).toBe("カスタムリンキングプロンプト");
      expect(result.model).toBe("デフォルトモデル/linking");
    });
  });

  describe("プロンプトテンプレート変数置換", () => {
    test("{{theme_title}} がテーマのタイトルに置換される", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({
          title: "地域コミュニティの活性化",
          pipelineConfig: {
            chat: { prompt: "テーマ「{{theme_title}}」についての対話です。" },
          },
        })
      );

      const result = await resolveStageConfig("テーマID001", "chat");

      expect(result.prompt).toBe(
        "テーマ「地域コミュニティの活性化」についての対話です。"
      );
    });

    test("{{theme_description}} がテーマの説明文に置換される", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({
          description: "地方の過疎化を防ぐための施策を議論します。",
          pipelineConfig: {
            chat: { prompt: "概要: {{theme_description}}" },
          },
        })
      );

      const result = await resolveStageConfig("テーマID001", "chat");

      expect(result.prompt).toBe(
        "概要: 地方の過疎化を防ぐための施策を議論します。"
      );
    });

    test("テーマの題名と説明を、エスケープして一緒に返す", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({ title: "A<B>", description: "C & D" })
      );

      const result = await resolveStageConfig("テーマID001", "chat");

      expect(result.theme).toEqual({
        title: "A&lt;B&gt;",
        description: "C &amp; D",
      });
    });

    test("description が undefined のとき {{theme_description}} は空文字に置換される", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({
          title: "教育改革",
          description: undefined,
          pipelineConfig: {
            chat: { prompt: "{{theme_title}} / {{theme_description}}" },
          },
        })
      );

      const result = await resolveStageConfig("テーマID001", "chat");

      expect(result.prompt).toBe("教育改革 / ");
    });

    test("変数を含まないプロンプトはそのまま返される", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({
          pipelineConfig: {
            chat: { prompt: "変数なしのプロンプトです。" },
          },
        })
      );

      const result = await resolveStageConfig("テーマID001", "chat");

      expect(result.prompt).toBe("変数なしのプロンプトです。");
    });

    test("テーマが null のとき変数置換はスキップされデフォルトプロンプトをそのまま返す", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(null);

      const result = await resolveStageConfig("存在しないID", "chat");

      expect(result.prompt).toBe("チャットのデフォルトプロンプトです。");
    });

    test("DBエラー発生時は変数置換なしでデフォルトプロンプトを返す", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("MongoDBエラー")
      );

      const result = await resolveStageConfig("テーマID001", "chat");

      expect(result.prompt).toBe("チャットのデフォルトプロンプトです。");
    });
  });

  describe("chat ステージの customPrompt 後方互換性", () => {
    test("pipelineConfig なし + customPrompt あり → customPrompt を返す", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({ customPrompt: "従来のカスタムプロンプト" })
      );

      const result = await resolveStageConfig("テーマID001", "chat");

      expect(result.prompt).toBe("従来のカスタムプロンプト");
      expect(result.model).toBe("デフォルトモデル/chat");
    });

    test("pipelineConfig.chat.prompt あり + customPrompt あり → pipelineConfig が優先", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({
          customPrompt: "従来のカスタムプロンプト",
          pipelineConfig: {
            chat: { prompt: "新しいパイプライン設定プロンプト" },
          },
        })
      );

      const result = await resolveStageConfig("テーマID001", "chat");

      expect(result.prompt).toBe("新しいパイプライン設定プロンプト");
    });

    test("chat 以外のステージは customPrompt を参照しない", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme({ customPrompt: "従来のカスタムプロンプト" })
      );

      const result = await resolveStageConfig(
        "テーマID001",
        "question_generation"
      );

      expect(result.prompt).toBe("重要論点生成のデフォルトプロンプトです。");
    });
  });
});
