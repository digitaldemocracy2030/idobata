/**
 * themeExportService ユニットテスト
 *
 * 目的: buildExportData 関数の動作を検証する。
 *       - 全関連データが正しく収集される
 *       - _exportId が正しいプレフィックスで割り当てられる
 *       - ObjectID 参照が _exportId に置換される
 *       - 除外フィールド（clusteringResults, embeddingGeneratedCollections 等）が含まれない
 *       - includeLikes オプションが正しく動作する
 *       - テーマが存在しない場合は err を返す
 *       - 「その他の意見」（OtherOpinions）の版とグループが、材料の課題の参照ごとエクスポートされる
 */
import type { Types } from "mongoose";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// --- Mongoose モデルのモック ---
vi.mock("../models/Theme.js", () => ({
  default: { findById: vi.fn() },
}));
vi.mock("../models/ChatThread.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/ImportedItem.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/Problem.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/Solution.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/PipelineConfigChangeLog.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/PolicyDraft.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/DigestDraft.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/DebateAnalysis.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/QuestionVisualReport.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/QuestionLink.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/ReportExample.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/Like.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/OtherOpinions.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../models/ThemeDocument.js", () => ({
  default: { find: vi.fn() },
}));

import ChatThread from "../models/ChatThread.js";
import DebateAnalysis from "../models/DebateAnalysis.js";
import DigestDraft from "../models/DigestDraft.js";
import ImportedItem from "../models/ImportedItem.js";
import Like from "../models/Like.js";
import OtherOpinions from "../models/OtherOpinions.js";
import PipelineConfigChangeLog from "../models/PipelineConfigChangeLog.js";
import PolicyDraft from "../models/PolicyDraft.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import QuestionVisualReport from "../models/QuestionVisualReport.js";
import ReportExample from "../models/ReportExample.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import ThemeDocument from "../models/ThemeDocument.js";
import { buildExportData } from "../services/themeExportService.js";

/**
 * テスト用のMongoose ObjectId風の文字列IDを生成するヘルパー
 */
const makeId = (num: number): string =>
  `507f1f77bcf86cd79943${String(num).padStart(4, "0")}`;

/**
 * テスト用のテーマデータを生成するヘルパー
 */
const createMockTheme = (overrides = {}) => ({
  _id: { toString: () => makeId(1) } as unknown as Types.ObjectId,
  title: "地域交通問題テーマ",
  description: "地域の交通問題について議論するテーマです",
  status: "closed",
  tags: ["交通", "地域"],
  customPrompt: null,
  pipelineConfig: new Map(),
  embeddingModel: null,
  showTransparency: null,
  // 除外対象フィールド（エクスポートには含めない）
  clusteringResults: new Map([["stage1", { result: "クラスタリング結果" }]]),
  availableEmbeddingCollections: [
    { model: "text-embedding-3-small", collectionName: "col_001" },
  ],
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-02T00:00:00.000Z"),
  ...overrides,
});

/**
 * 空のコレクションでモデルを全てモックするヘルパー
 */
const mockAllEmpty = () => {
  (ChatThread.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (ImportedItem.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (Problem.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (Solution.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (PipelineConfigChangeLog.find as ReturnType<typeof vi.fn>).mockResolvedValue(
    []
  );
  (PolicyDraft.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (DigestDraft.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (DebateAnalysis.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (QuestionVisualReport.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (QuestionLink.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (ReportExample.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (Like.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (OtherOpinions.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (ThemeDocument.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("buildExportData", () => {
  describe("正常系: テーマ基本情報", () => {
    test("テーマが存在しない場合は err を返す", async () => {
      // 準備
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(null);

      // 実行
      const result = await buildExportData(makeId(1));

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("見つかりません");
      }
    });

    test("テーマの基本情報が正しくエクスポートされる", async () => {
      // 準備
      const mockTheme = createMockTheme();
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      mockAllEmpty();

      // 実行
      const result = await buildExportData(makeId(1));

      // 検証
      expect(result.isOk()).toBe(true);
      if (result.isOk()) {
        const data = result.value;
        expect(data.version).toBe("1.0.0");
        expect(data.theme.title).toBe("地域交通問題テーマ");
        expect(data.theme.description).toBe(
          "地域の交通問題について議論するテーマです"
        );
        expect(data.theme.status).toBe("closed");
        expect(data.theme.tags).toEqual(["交通", "地域"]);
      }
    });

    test("除外フィールド（clusteringResults, availableEmbeddingCollections）がエクスポートに含まれない", async () => {
      // 準備
      const mockTheme = createMockTheme();
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      mockAllEmpty();

      // 実行
      const result = await buildExportData(makeId(1));

      // 検証
      expect(result.isOk()).toBe(true);
      if (result.isOk()) {
        const themeData = result.value.theme;
        expect(themeData).not.toHaveProperty("clusteringResults");
        expect(themeData).not.toHaveProperty("availableEmbeddingCollections");
      }
    });

    test("関連データが0件の場合、全コレクションが空配列で返される", async () => {
      // 準備
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme()
      );
      mockAllEmpty();

      // 実行
      const result = await buildExportData(makeId(1));

      // 検証
      expect(result.isOk()).toBe(true);
      if (result.isOk()) {
        const data = result.value;
        expect(data.chatThreads).toHaveLength(0);
        expect(data.importedItems).toHaveLength(0);
        expect(data.problems).toHaveLength(0);
        expect(data.solutions).toHaveLength(0);
        expect(data.sharpQuestions).toHaveLength(0);
        expect(data.pipelineConfigChangeLogs).toHaveLength(0);
        expect(data.policyDrafts).toHaveLength(0);
        expect(data.digestDrafts).toHaveLength(0);
        expect(data.debateAnalyses).toHaveLength(0);
        expect(data.questionVisualReports).toHaveLength(0);
        expect(data.questionLinks).toHaveLength(0);
        expect(data.reportExamples).toHaveLength(0);
        expect(data.likes).toHaveLength(0);
        expect(data.otherOpinions).toHaveLength(0);
        expect(data.themeDocuments).toHaveLength(0);
      }
    });
  });

  describe("正常系: _exportId 割り当てと参照置換", () => {
    test("Problem に _exportId が割り当てられ、ObjectID が _exportId に置換される", async () => {
      // 準備
      const chatThreadObjectId = makeId(100);
      const problemObjectId = makeId(200);

      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme()
      );
      mockAllEmpty();

      (ChatThread.find as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: { toString: () => chatThreadObjectId },
          userId: "ユーザー001",
          messages: [],
          extractedProblemIds: [{ toString: () => problemObjectId }],
          extractedSolutionIds: [],
          sessionId: null,
          questionId: null,
          createdAt: new Date("2026-01-01T10:00:00.000Z"),
          updatedAt: new Date("2026-01-01T10:00:00.000Z"),
        },
      ]);

      (Problem.find as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: { toString: () => problemObjectId },
          statement: "交通渋滞が深刻な問題",
          sourceOriginId: { toString: () => chatThreadObjectId },
          sourceType: "chat",
          originalSnippets: ["渋滞がひどい"],
          sourceMetadata: {},
          version: 1,
          // 除外対象フィールド
          embeddingGeneratedCollections: ["collection_001"],
          createdAt: new Date("2026-01-01T10:01:00.000Z"),
          updatedAt: new Date("2026-01-01T10:01:00.000Z"),
        },
      ]);

      // 実行
      const result = await buildExportData(makeId(1));

      // 検証: _exportId が割り当てられていること
      expect(result.isOk()).toBe(true);
      if (result.isOk()) {
        const data = result.value;

        // Problem の _exportId
        expect(data.problems).toHaveLength(1);
        expect(data.problems[0]._exportId).toMatch(/^p_/);
        expect(data.problems[0]._originalId).toBe(problemObjectId);

        // ChatThread の _exportId
        expect(data.chatThreads).toHaveLength(1);
        expect(data.chatThreads[0]._exportId).toMatch(/^ct_/);

        // Problem.sourceOriginId が ChatThread の _exportId に置換されている
        const chatExportId = data.chatThreads[0]._exportId;
        expect(data.problems[0].sourceOriginId).toBe(chatExportId);

        // ChatThread.extractedProblemIds が Problem の _exportId に置換されている
        const problemExportId = data.problems[0]._exportId;
        expect(data.chatThreads[0].extractedProblemIds).toContain(
          problemExportId
        );

        // 除外フィールドが含まれないこと
        expect(data.problems[0]).not.toHaveProperty(
          "embeddingGeneratedCollections"
        );
      }
    });

    test("SharpQuestion の sourceProblemIds が Problem の _exportId に置換される", async () => {
      // 準備
      const problemObjectId = makeId(200);
      const questionObjectId = makeId(300);

      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme()
      );
      mockAllEmpty();

      (Problem.find as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: { toString: () => problemObjectId },
          statement: "課題文",
          sourceOriginId: { toString: () => makeId(100) },
          sourceType: "import",
          originalSnippets: [],
          sourceMetadata: {},
          version: 1,
          embeddingGeneratedCollections: [],
          createdAt: new Date("2026-01-01T10:01:00.000Z"),
          updatedAt: new Date("2026-01-01T10:01:00.000Z"),
        },
      ]);

      (ImportedItem.find as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: { toString: () => makeId(100) },
          sourceType: "csv",
          content: "インポートデータ",
          metadata: {},
          status: "completed",
          extractedProblemIds: [{ toString: () => problemObjectId }],
          extractedSolutionIds: [],
          createdAt: new Date("2026-01-01T09:00:00.000Z"),
          updatedAt: new Date("2026-01-01T09:00:00.000Z"),
          processedAt: null,
          errorMessage: null,
        },
      ]);

      (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: { toString: () => questionObjectId },
          questionText: "どうすれば課題を解決できるか？",
          tagLine: null,
          tags: ["課題"],
          sourceProblemIds: [{ toString: () => problemObjectId }],
          // 除外対象フィールド
          clusteringResults: new Map(),
          createdAt: new Date("2026-01-02T00:00:00.000Z"),
          updatedAt: new Date("2026-01-02T00:00:00.000Z"),
        },
      ]);

      // 実行
      const result = await buildExportData(makeId(1));

      // 検証
      expect(result.isOk()).toBe(true);
      if (result.isOk()) {
        const data = result.value;

        // SharpQuestion の sourceProblemIds が Problem の _exportId に置換されている
        const problemExportId = data.problems[0]._exportId;
        expect(data.sharpQuestions[0].sourceProblemIds).toContain(
          problemExportId
        );

        // 除外フィールドが含まれないこと
        expect(data.sharpQuestions[0]).not.toHaveProperty("clusteringResults");
      }
    });
  });

  test("重要論点の公開状態（issue #272）をエクスポートし、状態のない古い論点は公開中として出す", async () => {
    // 準備: 下書きの論点と、公開状態を持たない古い論点がある
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockTheme()
    );
    mockAllEmpty();
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: { toString: () => makeId(301) },
        questionText: "通院のための移動手段をどう確保するか？",
        tagLine: null,
        tags: [],
        sourceProblemIds: [],
        status: "draft",
        createdAt: new Date("2026-01-02T00:00:00.000Z"),
        updatedAt: new Date("2026-01-02T00:00:00.000Z"),
      },
      {
        _id: { toString: () => makeId(302) },
        questionText: "バスの本数を増やすべきだろうか？",
        tagLine: null,
        tags: [],
        sourceProblemIds: [],
        createdAt: new Date("2026-01-02T00:00:00.000Z"),
        updatedAt: new Date("2026-01-02T00:00:00.000Z"),
      },
    ]);

    // 実行
    const result = await buildExportData(makeId(1));

    // 検証
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.sharpQuestions.map((q) => q.status)).toEqual([
        "draft",
        "published",
      ]);
    }
  });

  test("重要論点の生成方法（issue #296）をエクスポートする", async () => {
    // 準備: クラスタリング方式を選んだテーマ
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockTheme({ questionGenerationMethod: "clustering" })
    );
    mockAllEmpty();

    // 実行
    const result = await buildExportData(makeId(1));

    // 検証
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.theme.questionGenerationMethod).toBe("clustering");
    }
  });

  test("取り下げた論点の表示の設定と、論点の取り下げの記録（issue #272）をエクスポートし、取り下げた管理者は出さない", async () => {
    // 準備: 取り下げた論点を参加者に見せない設定のテーマに、取り下げた論点が1件ある
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockTheme({ showWithdrawnQuestions: false })
    );
    mockAllEmpty();
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: { toString: () => makeId(301) },
        questionText: "バスの本数を増やすべきだろうか？",
        tagLine: null,
        tags: [],
        sourceProblemIds: [],
        status: "withdrawn",
        withdrawal: {
          reason: "ほかの論点と内容が重なっているため",
          withdrawnAt: new Date("2026-12-01T01:00:00.000Z"),
          withdrawnBy: { toString: () => makeId(900) },
        },
        createdAt: new Date("2026-01-02T00:00:00.000Z"),
        updatedAt: new Date("2026-01-02T00:00:00.000Z"),
      },
    ]);

    // 実行
    const result = await buildExportData(makeId(1));

    // 検証: 管理者の ID はインポート先で意味を持たないため null にする
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.theme.showWithdrawnQuestions).toBe(false);
      expect(result.value.sharpQuestions[0].withdrawal).toEqual({
        reason: "ほかの論点と内容が重なっているため",
        withdrawnAt: "2026-12-01T01:00:00.000Z",
        withdrawnBy: null,
      });
    }
  });

  describe("正常系: includeLikes オプション", () => {
    test("includeLikes が false（デフォルト）の場合、いいねデータが空配列になる", async () => {
      // 準備
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme()
      );
      mockAllEmpty();

      // 実行（デフォルトは includeLikes: false）
      const result = await buildExportData(makeId(1));

      // 検証
      expect(result.isOk()).toBe(true);
      if (result.isOk()) {
        expect(result.value.likes).toHaveLength(0);
        // Like.find が呼ばれないこと
        expect(Like.find).not.toHaveBeenCalled();
      }
    });

    test("includeLikes が true の場合、いいねデータが含まれる", async () => {
      // 準備
      const questionObjectId = makeId(300);
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockTheme()
      );
      mockAllEmpty();

      (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: { toString: () => questionObjectId },
          questionText: "重要論点",
          tagLine: null,
          tags: [],
          sourceProblemIds: [],
          clusteringResults: new Map(),
          createdAt: new Date("2026-01-02T00:00:00.000Z"),
          updatedAt: new Date("2026-01-02T00:00:00.000Z"),
        },
      ]);

      (Like.find as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: { toString: () => makeId(400) },
          userId: "ユーザー001",
          targetId: { toString: () => questionObjectId },
          targetType: "question",
          createdAt: new Date("2026-01-03T00:00:00.000Z"),
          updatedAt: new Date("2026-01-03T00:00:00.000Z"),
        },
      ]);

      // 実行
      const result = await buildExportData(makeId(1), { includeLikes: true });

      // 検証
      expect(result.isOk()).toBe(true);
      if (result.isOk()) {
        const data = result.value;
        expect(data.likes).toHaveLength(1);
        expect(data.likes[0]._exportId).toMatch(/^lk_/);
        // Like.targetId が SharpQuestion の _exportId に置換されている
        const questionExportId = data.sharpQuestions[0]._exportId;
        expect(data.likes[0].targetId).toBe(questionExportId);
      }
    });
  });
});

describe("buildExportData: 起点の意見への参照（issue #177）", () => {
  test("発言の起点と、課題の起点への参照が _exportId に置換される", async () => {
    // 準備: 佐藤さんが鈴木さんの課題（originProblem）に反応して始め、課題（extractedProblem）が抽出された
    const threadObjectId = makeId(100);
    const originProblemObjectId = makeId(200);
    const extractedProblemObjectId = makeId(201);
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockTheme()
    );
    mockAllEmpty();
    (ChatThread.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: { toString: () => threadObjectId },
        userId: "uuid-営業部の佐藤さんの端末",
        messages: [
          {
            role: "user",
            content: "私もそう思う",
            timestamp: new Date("2026-01-01T10:00:00.000Z"),
            origin: {
              type: "problem",
              id: { toString: () => originProblemObjectId },
              reaction: "agree",
            },
          },
          {
            role: "assistant",
            content: "そう思った理由を教えてください。",
            timestamp: new Date("2026-01-01T10:00:05.000Z"),
          },
        ],
        extractedProblemIds: [{ toString: () => extractedProblemObjectId }],
        extractedSolutionIds: [],
        sessionId: null,
        questionId: null,
        createdAt: new Date("2026-01-01T10:00:00.000Z"),
        updatedAt: new Date("2026-01-01T10:00:00.000Z"),
      },
    ]);
    const problemBase = {
      sourceOriginId: { toString: () => threadObjectId },
      sourceType: "chat",
      originalSnippets: [],
      sourceMetadata: {},
      version: 1,
      createdAt: new Date("2026-01-01T10:01:00.000Z"),
      updatedAt: new Date("2026-01-01T10:01:00.000Z"),
    };
    (Problem.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        ...problemBase,
        _id: { toString: () => originProblemObjectId },
        statement: "評価面談が年1回しかない。",
      },
      {
        ...problemBase,
        _id: { toString: () => extractedProblemObjectId },
        statement: "半年前の成果が評価で忘れられている。",
        originOpinion: {
          type: "problem",
          id: { toString: () => originProblemObjectId },
        },
      },
    ]);

    // 実行
    const result = await buildExportData(makeId(1));

    // 検証
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const data = result.value;
      const originExportId = data.problems.find(
        (p) => p._originalId === originProblemObjectId
      )?._exportId;
      expect(originExportId).toMatch(/^p_/);
      expect(data.chatThreads[0].messages[0].origin).toEqual({
        type: "problem",
        id: originExportId,
        reaction: "agree",
      });
      // 起点のない発言には origin を付けない
      expect(data.chatThreads[0].messages[1]).not.toHaveProperty("origin");
      const extracted = data.problems.find(
        (p) => p._originalId === extractedProblemObjectId
      );
      expect(extracted?.originOpinion).toEqual({
        type: "problem",
        id: originExportId,
      });
      // 起点のない課題には originOpinion を付けない
      const origin = data.problems.find(
        (p) => p._originalId === originProblemObjectId
      );
      expect(origin).not.toHaveProperty("originOpinion");
    }
  });
});

describe("buildExportData: その他の意見", () => {
  test("その他の意見の版とグループに _exportId が割り当てられ、材料の課題の参照が _exportId に置換される", async () => {
    // 準備: 重要論点に拾われなかった課題が1件あり、その課題を材料にした要約のグループが1つある
    const threadObjectId = makeId(100);
    const problemObjectId = makeId(200);
    const otherOpinionsObjectId = makeId(300);
    const groupObjectId = makeId(301);
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockTheme()
    );
    mockAllEmpty();
    (Problem.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: { toString: () => problemObjectId },
        statement: "駅の駐輪場が足りず、路上に自転車があふれている。",
        sourceOriginId: { toString: () => threadObjectId },
        sourceType: "chat",
        originalSnippets: [],
        sourceMetadata: {},
        version: 1,
        createdAt: new Date("2026-01-01T10:01:00.000Z"),
        updatedAt: new Date("2026-01-01T10:01:00.000Z"),
      },
    ]);
    (ChatThread.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: { toString: () => threadObjectId },
        userId: "uuid-営業部の佐藤さんの端末",
        messages: [],
        extractedProblemIds: [{ toString: () => problemObjectId }],
        extractedSolutionIds: [],
        sessionId: null,
        questionId: null,
        createdAt: new Date("2026-01-01T10:00:00.000Z"),
        updatedAt: new Date("2026-01-01T10:00:00.000Z"),
      },
    ]);
    (OtherOpinions.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: { toString: () => otherOpinionsObjectId },
        groups: [
          {
            _id: { toString: () => groupObjectId },
            summary: "駐輪場の不足で、歩道に自転車があふれているという意見",
            problemIds: [{ toString: () => problemObjectId }],
          },
        ],
        version: 2,
        createdAt: new Date("2026-01-03T00:00:00.000Z"),
        updatedAt: new Date("2026-01-03T00:00:00.000Z"),
      },
    ]);

    // 実行
    const result = await buildExportData(makeId(1));

    // 検証
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const data = result.value;
      const problemExportId = data.problems[0]._exportId;
      expect(data.otherOpinions).toEqual([
        {
          _exportId: "oo_001",
          _originalId: otherOpinionsObjectId,
          groups: [
            {
              _exportId: "oog_001",
              _originalId: groupObjectId,
              summary: "駐輪場の不足で、歩道に自転車があふれているという意見",
              problemIds: [problemExportId],
            },
          ],
          version: 2,
          createdAt: "2026-01-03T00:00:00.000Z",
          updatedAt: "2026-01-03T00:00:00.000Z",
        },
      ]);
    }
  });
});

describe("buildExportData: 「その他の意見」を起点にした発言", () => {
  test("発言の起点が「その他の意見」のグループの _exportId に置換される", async () => {
    // 準備: 佐藤さんが「その他の意見」の要約（グループ）に反応して対話を始めた
    const threadObjectId = makeId(100);
    const groupObjectId = makeId(301);
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockTheme()
    );
    mockAllEmpty();
    (ChatThread.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: { toString: () => threadObjectId },
        userId: "uuid-営業部の佐藤さんの端末",
        messages: [
          {
            role: "user",
            content: "自分の場合は少し違う",
            timestamp: new Date("2026-01-04T10:00:00.000Z"),
            origin: {
              type: "otherOpinion",
              id: { toString: () => groupObjectId },
              reaction: "differ",
            },
          },
        ],
        extractedProblemIds: [],
        extractedSolutionIds: [],
        sessionId: null,
        questionId: null,
        createdAt: new Date("2026-01-04T10:00:00.000Z"),
        updatedAt: new Date("2026-01-04T10:00:00.000Z"),
      },
    ]);
    (OtherOpinions.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: { toString: () => makeId(300) },
        groups: [
          {
            _id: { toString: () => groupObjectId },
            summary: "在宅勤務の日は成果を伝えにくいという意見",
            problemIds: [],
          },
        ],
        version: 1,
        createdAt: new Date("2026-01-03T00:00:00.000Z"),
        updatedAt: new Date("2026-01-03T00:00:00.000Z"),
      },
    ]);

    // 実行
    const result = await buildExportData(makeId(1));

    // 検証
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.chatThreads[0].messages[0].origin).toEqual({
        type: "otherOpinion",
        id: "oog_001",
        reaction: "differ",
      });
    }
  });
});

describe("buildExportData: テーマの参考資料（issue #200）", () => {
  test("参考資料のファイル名・形式・テキスト・生成済みのソースガイド・日時をエクスポートし、内部のID（作成者を含む）は含めない", async () => {
    // 準備: 参考資料が2件登録されたテーマ
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockTheme()
    );
    mockAllEmpty();
    (ThemeDocument.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: { toString: () => makeId(400) },
        themeId: makeId(1),
        fileName: "就業規則.md",
        fileType: "md",
        text: "在宅勤務は週2日まで認められています。",
        sourceGuide: {
          summary: "在宅勤務の日数を定めた規程です。",
          topics: ["在宅勤務の日数"],
        },
        sourceGuideStatus: "ready",
        textRevision: 3,
        createdBy: makeId(500),
        createdAt: new Date("2026-12-01T09:00:00.000Z"),
        updatedAt: new Date("2026-12-02T09:00:00.000Z"),
      },
      {
        _id: { toString: () => makeId(401) },
        themeId: makeId(1),
        fileName: "昨年度の経緯.pdf",
        fileType: "pdf",
        text: "昨年度は予算の都合で見送られました。",
        // 生成に失敗した資料のソースガイドは書き出さない
        sourceGuide: { summary: "古い要約", topics: ["古いトピック"] },
        sourceGuideStatus: "failed",
        createdAt: new Date("2026-12-01T10:00:00.000Z"),
        updatedAt: new Date("2026-12-01T10:00:00.000Z"),
      },
    ]);

    // 実行
    const result = await buildExportData(makeId(1));

    // 検証
    expect(result._unsafeUnwrap().themeDocuments).toEqual([
      {
        // 引用（issue #273）から資料を指すための ID と、引用した本文の版
        _exportId: "td_001",
        textRevision: 3,
        fileName: "就業規則.md",
        fileType: "md",
        text: "在宅勤務は週2日まで認められています。",
        sourceGuide: {
          summary: "在宅勤務の日数を定めた規程です。",
          topics: ["在宅勤務の日数"],
        },
        createdAt: "2026-12-01T09:00:00.000Z",
        updatedAt: "2026-12-02T09:00:00.000Z",
      },
      {
        _exportId: "td_002",
        // 本文の版の項目がない以前の資料は 0 として書き出す
        textRevision: 0,
        fileName: "昨年度の経緯.pdf",
        fileType: "pdf",
        text: "昨年度は予算の都合で見送られました。",
        sourceGuide: null,
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:00:00.000Z",
      },
    ]);
  });
});

describe("buildExportData: AI の発言の引用（issue #273）", () => {
  test("引用が指す資料を参考資料の _exportId に置き換え、削除済みの資料を指す引用は書き出さない", async () => {
    // 準備: AI が制度要領の段落12を引用して答えた。もう1つの引用は、その後に削除した資料を指す
    const documentObjectId = makeId(400);
    const deletedDocumentObjectId = makeId(499);
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockTheme()
    );
    mockAllEmpty();
    (ThemeDocument.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: { toString: () => documentObjectId },
        themeId: makeId(1),
        fileName: "制度要領.pdf",
        fileType: "pdf",
        text: "支給の対象は市内在住の方です。",
        sourceGuide: null,
        sourceGuideStatus: "none",
        textRevision: 2,
        createdAt: new Date("2026-12-01T09:00:00.000Z"),
        updatedAt: new Date("2026-12-01T09:00:00.000Z"),
      },
    ]);
    (ChatThread.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: { toString: () => makeId(100) },
        userId: "uuid-子育て中の山田さんの端末",
        messages: [
          {
            role: "user",
            content: "支援金は誰がもらえますか",
            timestamp: new Date("2026-12-02T10:00:00.000Z"),
          },
          {
            role: "assistant",
            content:
              "市内在住の方が対象です[資料1-段落12]。申請は郵送でもできます[資料2-段落3]。",
            timestamp: new Date("2026-12-02T10:00:05.000Z"),
            referenceCitations: [
              {
                label: "資料1-段落12",
                documentId: { toString: () => documentObjectId },
                fileName: "制度要領.pdf",
                textRevision: 2,
                paragraphIndex: 12,
              },
              {
                label: "資料2-段落3",
                documentId: { toString: () => deletedDocumentObjectId },
                fileName: "削除した申請の手引き.pdf",
                textRevision: 0,
                paragraphIndex: 3,
              },
            ],
          },
        ],
        extractedProblemIds: [],
        extractedSolutionIds: [],
        sessionId: null,
        questionId: null,
        createdAt: new Date("2026-12-02T10:00:00.000Z"),
        updatedAt: new Date("2026-12-02T10:00:05.000Z"),
      },
    ]);

    // 実行
    const result = await buildExportData(makeId(1));

    // 検証: 残っている資料の引用だけを、_exportId で書き出す。引用のない発言には項目を付けない
    const [userMessage, assistantMessage] =
      result._unsafeUnwrap().chatThreads[0].messages;
    expect(userMessage).not.toHaveProperty("referenceCitations");
    expect(assistantMessage.referenceCitations).toEqual([
      {
        label: "資料1-段落12",
        documentId: "td_001",
        fileName: "制度要領.pdf",
        textRevision: 2,
        paragraphIndex: 12,
      },
    ]);
  });
});
