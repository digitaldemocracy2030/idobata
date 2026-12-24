/**
 * themeImportService ユニットテスト
 *
 * 目的: importThemeData 関数の動作を検証する。
 *       - 有効なエクスポートデータから全モデルが正しく作成される
 *       - _exportId から ObjectID への再マッピングが正しく行われる
 *       - インポートされたテーマは常に draft ステータスで作成される
 *       - テーマタイトルが重複する場合はサフィックスが付与される
 *       - DB エラー時にエラーが返される
 *       - 「その他の意見」の版とグループが、新しいテーマ・新しい課題の ObjectID に付け替えて作成される
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

// --- Mongoose モデルのモック ---
vi.mock("../models/Theme.js", () => ({
  default: {
    findOne: vi.fn(),
    create: vi.fn(),
  },
}));
vi.mock("../models/ChatThread.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/ImportedItem.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/Problem.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/Solution.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/PipelineConfigChangeLog.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/PolicyDraft.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/DigestDraft.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/DebateAnalysis.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/QuestionVisualReport.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/QuestionLink.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/ReportExample.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/Like.js", () => ({
  default: { insertMany: vi.fn() },
}));
vi.mock("../models/OtherOpinions.js", () => ({
  default: { insertMany: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock("../models/ThemeDocument.js", () => ({
  default: { insertMany: vi.fn(), deleteMany: vi.fn() },
}));

import { Types } from "mongoose";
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
import { importThemeData } from "../services/themeImportService.js";
import type { ThemeExportData } from "../types/themeExport.js";

/**
 * 全モデルの insertMany を空成功でモックするヘルパー
 */
const mockAllInsertMany = () => {
  (ChatThread.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (ImportedItem.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (Problem.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (Solution.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (SharpQuestion.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (
    PipelineConfigChangeLog.insertMany as ReturnType<typeof vi.fn>
  ).mockResolvedValue([]);
  (PolicyDraft.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (DigestDraft.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (DebateAnalysis.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (
    QuestionVisualReport.insertMany as ReturnType<typeof vi.fn>
  ).mockResolvedValue([]);
  (QuestionLink.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (ReportExample.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (Like.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (OtherOpinions.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (ThemeDocument.insertMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
};

/**
 * 最小限の有効なエクスポートデータを生成するヘルパー
 */
const createMinimalExportData = (): ThemeExportData => ({
  version: "1.0.0",
  exportedAt: "2026-01-01T00:00:00.000Z",
  theme: {
    title: "地域交通問題テーマ",
    description: "テーマの説明",
    status: "closed",
    tags: ["交通", "地域"],
    customPrompt: null,
    pipelineConfig: {},
    embeddingModel: null,
    showTransparency: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
  chatThreads: [],
  importedItems: [],
  problems: [],
  solutions: [],
  sharpQuestions: [],
  pipelineConfigChangeLogs: [],
  policyDrafts: [],
  digestDrafts: [],
  debateAnalyses: [],
  questionVisualReports: [],
  questionLinks: [],
  reportExamples: [],
  likes: [],
  otherOpinions: [],
  themeDocuments: [],
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("importThemeData", () => {
  describe("正常系: テーマ作成", () => {
    test("最小限のデータで ok を返す", async () => {
      // 準備
      const mockThemeId = new Types.ObjectId();
      (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: mockThemeId,
          title: "地域交通問題テーマ",
        },
      ]);
      mockAllInsertMany();

      const exportData = createMinimalExportData();

      // 実行
      const result = await importThemeData(exportData);

      // 検証
      expect(result.isOk()).toBe(true);
    });

    test.each([
      [
        "チャットのプロンプトが無ければ、モデルを残して移す",
        { chat: { model: "test/chat-model" } },
        {
          model: "test/chat-model",
          prompt: "交通の困りごとから聞いてください",
        },
      ],
      [
        "チャットのプロンプトがあれば、それを残す",
        { chat: { prompt: "バスの話から聞いてください" } },
        { prompt: "バスの話から聞いてください" },
      ],
    ])(
      "ファイルの customPrompt は pipelineConfig に入れる: %s",
      async (_name, pipelineConfig, expectedChat) => {
        (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
        (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([]);
        mockAllInsertMany();
        const exportData = createMinimalExportData();
        exportData.theme.customPrompt = "交通の困りごとから聞いてください";
        exportData.theme.pipelineConfig = pipelineConfig;

        const result = await importThemeData(exportData);

        expect(result.isOk()).toBe(true);
        const [[created]] = vi.mocked(Theme.create).mock
          .calls[0] as unknown as [
          [{ pipelineConfig: Map<string, unknown>; customPrompt?: string }],
        ];
        expect(created.pipelineConfig.get("chat")).toEqual(expectedChat);
        expect(created).not.toHaveProperty("customPrompt");
      }
    );

    test("インポートされたテーマは常に draft ステータスで作成される", async () => {
      // 準備: エクスポート元が closed でも、インポート先では draft になる
      const mockThemeId = new Types.ObjectId();
      (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: mockThemeId,
          title: "地域交通問題テーマ",
        },
      ]);
      mockAllInsertMany();

      // createMinimalExportData のデフォルトステータスは "closed"（エクスポート元は closed）
      const exportData = createMinimalExportData();

      // 実行
      await importThemeData(exportData);

      // 検証: Theme.create が draft ステータスで呼ばれている
      expect(Theme.create).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ status: "draft" })])
      );
    });

    test("インポート統計情報が正しく返される", async () => {
      // 準備
      const mockThemeId = new Types.ObjectId();
      (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: mockThemeId,
          title: "地域交通問題テーマ",
        },
      ]);
      mockAllInsertMany();

      const exportData: ThemeExportData = {
        ...createMinimalExportData(),
        problems: [
          {
            _exportId: "p_001",
            _originalId: "507f1f77bcf86cd799439012",
            statement: "課題文",
            sourceOriginId: "ct_001",
            sourceType: "chat",
            originalSnippets: [],
            sourceMetadata: {},
            version: 1,
            createdAt: "2026-01-01T10:01:00.000Z",
            updatedAt: "2026-01-01T10:01:00.000Z",
          },
        ],
        chatThreads: [
          {
            _exportId: "ct_001",
            _originalId: "507f1f77bcf86cd799439011",
            userId: "ユーザー001",
            messages: [],
            extractedProblemIds: ["p_001"],
            extractedSolutionIds: [],
            sessionId: null,
            questionId: null,
            createdAt: "2026-01-01T10:00:00.000Z",
            updatedAt: "2026-01-01T10:00:00.000Z",
          },
        ],
      };

      // 実行
      const result = await importThemeData(exportData);

      // 検証
      expect(result.isOk()).toBe(true);
      if (result.isOk()) {
        const stats = result.value;
        expect(stats.counts.problems).toBe(1);
        expect(stats.counts.chatThreads).toBe(1);
        expect(stats.themeTitle).toBe("地域交通問題テーマ");
      }
    });
  });

  describe("正常系: タイトル重複処理", () => {
    test("同名のテーマが既に存在する場合はサフィックスが付与される", async () => {
      // 準備: 最初の findOne は既存のテーマを返す、2回目は null（重複なし）
      (Theme.findOne as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ title: "地域交通問題テーマ" })
        .mockResolvedValueOnce(null);

      const mockThemeId = new Types.ObjectId();
      (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: mockThemeId,
          title: "地域交通問題テーマ（インポート）",
        },
      ]);
      mockAllInsertMany();

      const exportData = createMinimalExportData();

      // 実行
      const result = await importThemeData(exportData);

      // 検証: タイトルにサフィックスが付与されていること
      expect(result.isOk()).toBe(true);
      expect(Theme.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            title: expect.stringContaining("（インポート）"),
          }),
        ])
      );
    });
  });

  describe("正常系: ID再マッピング", () => {
    test("Problem.sourceOriginId が新しい ChatThread の ObjectID に再マッピングされる", async () => {
      // 準備
      const mockThemeId = new Types.ObjectId();
      (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: mockThemeId,
          title: "地域交通問題テーマ",
        },
      ]);
      mockAllInsertMany();

      const exportData: ThemeExportData = {
        ...createMinimalExportData(),
        chatThreads: [
          {
            _exportId: "ct_001",
            _originalId: "507f1f77bcf86cd799439011",
            userId: "ユーザー001",
            messages: [],
            extractedProblemIds: ["p_001"],
            extractedSolutionIds: [],
            sessionId: null,
            questionId: null,
            createdAt: "2026-01-01T10:00:00.000Z",
            updatedAt: "2026-01-01T10:00:00.000Z",
          },
        ],
        problems: [
          {
            _exportId: "p_001",
            _originalId: "507f1f77bcf86cd799439012",
            statement: "課題文",
            sourceOriginId: "ct_001",
            sourceType: "chat",
            originalSnippets: [],
            sourceMetadata: {},
            version: 1,
            createdAt: "2026-01-01T10:01:00.000Z",
            updatedAt: "2026-01-01T10:01:00.000Z",
          },
        ],
      };

      // 実行
      await importThemeData(exportData);

      // 検証: Problem.insertMany の呼び出し引数を確認
      const problemInsertCall = (Problem.insertMany as ReturnType<typeof vi.fn>)
        .mock.calls[0][0];
      expect(problemInsertCall).toHaveLength(1);

      const insertedProblem = problemInsertCall[0];
      // sourceOriginId が _exportId("ct_001") ではなく、新しい ObjectID になっている
      expect(insertedProblem.sourceOriginId).toBeInstanceOf(Types.ObjectId);
      expect(insertedProblem.sourceOriginId.toString()).not.toBe("ct_001");
      expect(insertedProblem.sourceOriginId.toString()).not.toBe(
        "507f1f77bcf86cd799439011"
      );

      // ChatThread の extractedProblemIds も新しい Problem の ObjectID になっている
      const chatInsertCall = (ChatThread.insertMany as ReturnType<typeof vi.fn>)
        .mock.calls[0][0];
      const insertedChatThread = chatInsertCall[0];
      expect(insertedChatThread.extractedProblemIds[0]).toBeInstanceOf(
        Types.ObjectId
      );
      // Problem の sourceOriginId と ChatThread の _id が一致している
      expect(insertedChatThread._id.toString()).toBe(
        insertedProblem.sourceOriginId.toString()
      );
    });
  });

  describe("異常系", () => {
    test("Theme.create がエラーをスローした場合は err を返す", async () => {
      // 準備
      (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      (Theme.create as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("MongoDB接続エラー")
      );
      mockAllInsertMany();

      const exportData = createMinimalExportData();

      // 実行
      const result = await importThemeData(exportData);

      // 検証
      expect(result.isErr()).toBe(true);
    });

    test("insertMany がエラーをスローした場合は err を返す", async () => {
      // 準備
      const mockThemeId = new Types.ObjectId();
      (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          _id: mockThemeId,
          title: "地域交通問題テーマ",
        },
      ]);
      mockAllInsertMany();
      // Problem.insertMany がエラーをスロー
      (Problem.insertMany as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("書き込みエラー")
      );

      const exportData: ThemeExportData = {
        ...createMinimalExportData(),
        problems: [
          {
            _exportId: "p_001",
            _originalId: "507f1f77bcf86cd799439012",
            statement: "課題文",
            sourceOriginId: "ct_001",
            sourceType: "chat",
            originalSnippets: [],
            sourceMetadata: {},
            version: 1,
            createdAt: "2026-01-01T10:01:00.000Z",
            updatedAt: "2026-01-01T10:01:00.000Z",
          },
        ],
        chatThreads: [
          {
            _exportId: "ct_001",
            _originalId: "507f1f77bcf86cd799439011",
            userId: "ユーザー001",
            messages: [],
            extractedProblemIds: ["p_001"],
            extractedSolutionIds: [],
            sessionId: null,
            questionId: null,
            createdAt: "2026-01-01T10:00:00.000Z",
            updatedAt: "2026-01-01T10:00:00.000Z",
          },
        ],
      };

      // 実行
      const result = await importThemeData(exportData);

      // 検証
      expect(result.isErr()).toBe(true);
    });
  });
});

describe("importThemeData: 起点の意見への参照（issue #177）", () => {
  test("発言の起点と、課題の起点への参照が新しい課題の ObjectID に再マッピングされる", async () => {
    // 準備: 佐藤さんが鈴木さんの課題（p_001）に反応して始め、課題（p_002）が抽出されたデータ
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "地域交通問題テーマ" },
    ]);
    mockAllInsertMany();
    const problemBase = {
      sourceOriginId: "ct_001",
      sourceType: "chat",
      originalSnippets: [],
      sourceMetadata: {},
      version: 1,
      createdAt: "2026-01-01T10:01:00.000Z",
      updatedAt: "2026-01-01T10:01:00.000Z",
    };
    const exportData: ThemeExportData = {
      ...createMinimalExportData(),
      chatThreads: [
        {
          _exportId: "ct_001",
          _originalId: "507f1f77bcf86cd799439011",
          userId: "uuid-営業部の佐藤さんの端末",
          messages: [
            {
              role: "user",
              content: "私もそう思う",
              timestamp: "2026-01-01T10:00:00.000Z",
              origin: { type: "problem", id: "p_001", reaction: "agree" },
            },
            {
              role: "assistant",
              content: "そう思った理由を教えてください。",
              timestamp: "2026-01-01T10:00:05.000Z",
            },
          ],
          extractedProblemIds: ["p_002"],
          extractedSolutionIds: [],
          sessionId: null,
          questionId: null,
          createdAt: "2026-01-01T10:00:00.000Z",
          updatedAt: "2026-01-01T10:00:00.000Z",
        },
      ],
      problems: [
        {
          ...problemBase,
          _exportId: "p_001",
          _originalId: "507f1f77bcf86cd799439012",
          statement: "評価面談が年1回しかない。",
        },
        {
          ...problemBase,
          _exportId: "p_002",
          _originalId: "507f1f77bcf86cd799439013",
          statement: "半年前の成果が評価で忘れられている。",
          originOpinion: { type: "problem", id: "p_001" },
        },
      ],
    };

    // 実行
    const result = await importThemeData(exportData);

    // 検証
    expect(result.isOk()).toBe(true);
    const [insertedOrigin, insertedExtracted] = (
      Problem.insertMany as ReturnType<typeof vi.fn>
    ).mock.calls[0][0];
    const [insertedThread] = (ChatThread.insertMany as ReturnType<typeof vi.fn>)
      .mock.calls[0][0];
    expect(insertedThread.messages[0].origin.type).toBe("problem");
    expect(insertedThread.messages[0].origin.reaction).toBe("agree");
    expect(insertedThread.messages[0].origin.id.toString()).toBe(
      insertedOrigin._id.toString()
    );
    expect(insertedThread.messages[1].origin).toBeUndefined();
    expect(insertedExtracted.originOpinion.type).toBe("problem");
    expect(insertedExtracted.originOpinion.id.toString()).toBe(
      insertedOrigin._id.toString()
    );
    expect(insertedOrigin.originOpinion).toBeUndefined();
  });
});

describe("importThemeData: その他の意見", () => {
  test("その他の意見の版とグループを、新しいテーマと新しい課題の ObjectID に付け替えて作成する", async () => {
    // 準備: 課題（p_001）を材料にした「その他の意見」の版が1つあるデータ
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "地域交通問題テーマ" },
    ]);
    mockAllInsertMany();
    const exportData: ThemeExportData = {
      ...createMinimalExportData(),
      chatThreads: [
        {
          _exportId: "ct_001",
          _originalId: "507f1f77bcf86cd799439011",
          userId: "uuid-営業部の佐藤さんの端末",
          messages: [],
          extractedProblemIds: ["p_001"],
          extractedSolutionIds: [],
          sessionId: null,
          questionId: null,
          createdAt: "2026-01-01T10:00:00.000Z",
          updatedAt: "2026-01-01T10:00:00.000Z",
        },
      ],
      problems: [
        {
          _exportId: "p_001",
          _originalId: "507f1f77bcf86cd799439012",
          statement: "駅の駐輪場が足りず、路上に自転車があふれている。",
          sourceOriginId: "ct_001",
          sourceType: "chat",
          originalSnippets: [],
          sourceMetadata: {},
          version: 1,
          createdAt: "2026-01-01T10:01:00.000Z",
          updatedAt: "2026-01-01T10:01:00.000Z",
        },
      ],
      otherOpinions: [
        {
          _exportId: "oo_001",
          _originalId: "507f1f77bcf86cd799439020",
          groups: [
            {
              _exportId: "oog_001",
              _originalId: "507f1f77bcf86cd799439021",
              summary: "駐輪場の不足で、歩道に自転車があふれているという意見",
              problemIds: ["p_001"],
            },
          ],
          version: 3,
          createdAt: "2026-01-03T00:00:00.000Z",
          updatedAt: "2026-01-03T00:00:00.000Z",
        },
      ],
    };

    // 実行
    const result = await importThemeData(exportData);

    // 検証
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.counts.otherOpinions).toBe(1);
    }
    const [insertedProblem] = (Problem.insertMany as ReturnType<typeof vi.fn>)
      .mock.calls[0][0];
    const [inserted] = (OtherOpinions.insertMany as ReturnType<typeof vi.fn>)
      .mock.calls[0][0];
    // インポートで作ったテーマに属する
    const [[createdTheme]] = (Theme.create as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(inserted.themeId.toString()).toBe(createdTheme._id.toString());
    expect(inserted.version).toBe(3);
    expect(inserted.createdAt).toEqual(new Date("2026-01-03T00:00:00.000Z"));
    expect(inserted.groups).toHaveLength(1);
    const [group] = inserted.groups;
    expect(group.summary).toBe(
      "駐輪場の不足で、歩道に自転車があふれているという意見"
    );
    // 材料の課題は、インポートで作った新しい課題を指す
    expect(group.problemIds.map(String)).toEqual([
      insertedProblem._id.toString(),
    ]);
    // グループにも新しい ObjectID を振り直す（元のテーマのグループと衝突させないため）
    expect(Types.ObjectId.isValid(group._id)).toBe(true);
    expect(group._id.toString()).not.toBe("507f1f77bcf86cd799439021");
  });

  test("その他の意見が無い場合は、作成しない", async () => {
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "地域交通問題テーマ" },
    ]);
    mockAllInsertMany();

    const result = await importThemeData(createMinimalExportData());

    expect(result.isOk()).toBe(true);
    expect(OtherOpinions.insertMany).not.toHaveBeenCalled();
  });
});

describe("importThemeData: 「その他の意見」を起点にした発言", () => {
  test("発言の起点が、インポートで振り直した「その他の意見」のグループの ObjectID に付け替えられる", async () => {
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "地域交通問題テーマ" },
    ]);
    mockAllInsertMany();
    const exportData: ThemeExportData = {
      ...createMinimalExportData(),
      chatThreads: [
        {
          _exportId: "ct_001",
          _originalId: "507f1f77bcf86cd799439011",
          userId: "uuid-営業部の佐藤さんの端末",
          messages: [
            {
              role: "user",
              content: "自分の場合は少し違う",
              timestamp: "2026-01-04T10:00:00.000Z",
              origin: {
                type: "otherOpinion",
                id: "oog_001",
                reaction: "differ",
              },
            },
          ],
          extractedProblemIds: [],
          extractedSolutionIds: [],
          sessionId: null,
          questionId: null,
          createdAt: "2026-01-04T10:00:00.000Z",
          updatedAt: "2026-01-04T10:00:00.000Z",
        },
      ],
      otherOpinions: [
        {
          _exportId: "oo_001",
          _originalId: "507f1f77bcf86cd799439020",
          groups: [
            {
              _exportId: "oog_001",
              _originalId: "507f1f77bcf86cd799439021",
              summary: "在宅勤務の日は成果を伝えにくいという意見",
              problemIds: [],
            },
          ],
          version: 1,
          createdAt: "2026-01-03T00:00:00.000Z",
          updatedAt: "2026-01-03T00:00:00.000Z",
        },
      ],
    };

    const result = await importThemeData(exportData);

    expect(result.isOk()).toBe(true);
    const [insertedThread] = (ChatThread.insertMany as ReturnType<typeof vi.fn>)
      .mock.calls[0][0];
    const [insertedOtherOpinions] = (
      OtherOpinions.insertMany as ReturnType<typeof vi.fn>
    ).mock.calls[0][0];
    expect(insertedThread.messages[0].origin.type).toBe("otherOpinion");
    expect(insertedThread.messages[0].origin.id.toString()).toBe(
      insertedOtherOpinions.groups[0]._id.toString()
    );
  });
});

describe("importThemeData: テーマの参考資料（issue #200）", () => {
  test("参考資料を、インポートで作ったテーマの資料として、日時を保ったまま作成する", async () => {
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "地域交通問題テーマ" },
    ]);
    mockAllInsertMany();
    const exportData: ThemeExportData = {
      ...createMinimalExportData(),
      themeDocuments: [
        {
          fileName: "交通計画.pdf",
          fileType: "pdf",
          text: "駅前の駐輪場は2027年度に増設する予定です。",
          sourceGuide: {
            summary: "駅前の駐輪場の増設計画です。",
            topics: ["駐輪場の増設"],
          },
          createdAt: "2026-01-01T09:00:00.000Z",
          updatedAt: "2026-01-02T09:00:00.000Z",
        },
        {
          fileName: "利用者アンケート.md",
          fileType: "md",
          text: "駐輪場が満車で困ったことがある人は6割でした。",
          sourceGuide: null,
          createdAt: "2026-01-01T10:00:00.000Z",
          updatedAt: "2026-01-01T10:00:00.000Z",
        },
      ],
    };

    const result = await importThemeData(exportData);

    expect(result._unsafeUnwrap().counts.themeDocuments).toBe(2);
    const [[createdTheme]] = (Theme.create as ReturnType<typeof vi.fn>).mock
      .calls[0];
    const [inserted, insertedWithoutGuide] = (
      ThemeDocument.insertMany as ReturnType<typeof vi.fn>
    ).mock.calls[0][0];
    expect(inserted.themeId.toString()).toBe(createdTheme._id.toString());
    expect(inserted).toMatchObject({
      fileName: "交通計画.pdf",
      fileType: "pdf",
      text: "駅前の駐輪場は2027年度に増設する予定です。",
      // ソースガイドがあれば生成済みとして公開する
      sourceGuide: {
        summary: "駅前の駐輪場の増設計画です。",
        topics: ["駐輪場の増設"],
      },
      sourceGuideStatus: "ready",
      createdAt: new Date("2026-01-01T09:00:00.000Z"),
      updatedAt: new Date("2026-01-02T09:00:00.000Z"),
    });
    // ソースガイドがなければ未生成とする（インポートで暗黙に LLM を呼ばない）
    expect(insertedWithoutGuide).toMatchObject({
      sourceGuide: null,
      sourceGuideStatus: "none",
    });
  });

  test("参考資料が無い場合は、作成しない", async () => {
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "地域交通問題テーマ" },
    ]);
    mockAllInsertMany();

    const result = await importThemeData(createMinimalExportData());

    expect(result._unsafeUnwrap().counts.themeDocuments).toBe(0);
    expect(ThemeDocument.insertMany).not.toHaveBeenCalled();
  });
});

describe("importThemeData: 重要論点の公開状態（issue #272）", () => {
  /** 公開状態だけが違う重要論点を1件ずつ持つエクスポートデータ */
  const exportDataWithQuestions = (): ThemeExportData => ({
    ...createMinimalExportData(),
    sharpQuestions: [
      {
        _exportId: "q_1",
        _originalId: "650000000000000000000301",
        questionText: "通院のための移動手段をどう確保するか？",
        tags: [],
        sourceProblemIds: [],
        status: "draft",
        createdAt: "2026-01-02T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
      {
        _exportId: "q_2",
        _originalId: "650000000000000000000302",
        questionText: "バスの本数を増やすべきだろうか？",
        tags: [],
        sourceProblemIds: [],
        status: "published",
        createdAt: "2026-01-02T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
      {
        // 公開状態を持たない古いファイルの論点
        _exportId: "q_3",
        _originalId: "650000000000000000000303",
        questionText: "乗り合いタクシーを導入するべきだろうか？",
        tags: [],
        sourceProblemIds: [],
        createdAt: "2026-01-02T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ],
  });

  test("下書き・公開中の状態を引き継ぎ、状態のない古い論点は公開中として作成する", async () => {
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "地域交通問題テーマ" },
    ]);
    mockAllInsertMany();

    const result = await importThemeData(exportDataWithQuestions());

    expect(result.isOk()).toBe(true);
    const inserted = (SharpQuestion.insertMany as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as { questionText: string; status: string }[];
    expect(inserted.map((q) => [q.questionText, q.status])).toEqual([
      ["通院のための移動手段をどう確保するか？", "draft"],
      ["バスの本数を増やすべきだろうか？", "published"],
      ["乗り合いタクシーを導入するべきだろうか？", "published"],
    ]);
  });
});

describe("importThemeData: 取り下げ（issue #272）", () => {
  test("取り下げた論点の表示の設定と、論点の取り下げの記録を引き継ぐ（取り下げた管理者は記録しない）", async () => {
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "地域交通問題テーマ" },
    ]);
    mockAllInsertMany();
    const exportData: ThemeExportData = {
      ...createMinimalExportData(),
      theme: {
        ...createMinimalExportData().theme,
        showWithdrawnQuestions: false,
      },
      sharpQuestions: [
        {
          _exportId: "q_1",
          _originalId: "650000000000000000000301",
          questionText: "バスの本数を増やすべきだろうか？",
          tags: [],
          sourceProblemIds: [],
          status: "withdrawn",
          withdrawal: {
            reason: "ほかの論点と内容が重なっているため",
            withdrawnAt: "2026-12-01T01:00:00.000Z",
            withdrawnBy: null,
          },
          createdAt: "2026-01-02T00:00:00.000Z",
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
      ],
    };

    const result = await importThemeData(exportData);

    expect(result.isOk()).toBe(true);
    const createdTheme = (Theme.create as ReturnType<typeof vi.fn>).mock
      .calls[0][0][0];
    expect(createdTheme.showWithdrawnQuestions).toBe(false);
    const [inserted] = (SharpQuestion.insertMany as ReturnType<typeof vi.fn>)
      .mock.calls[0][0];
    expect(inserted.status).toBe("withdrawn");
    expect(inserted.withdrawal).toEqual({
      reason: "ほかの論点と内容が重なっているため",
      withdrawnAt: new Date("2026-12-01T01:00:00.000Z"),
    });
  });

  test("設定を持たない古いファイルのテーマは、取り下げた論点を表示する設定で作る", async () => {
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "地域交通問題テーマ" },
    ]);
    mockAllInsertMany();

    const result = await importThemeData(createMinimalExportData());

    expect(result.isOk()).toBe(true);
    const createdTheme = (Theme.create as ReturnType<typeof vi.fn>).mock
      .calls[0][0][0];
    expect(createdTheme.showWithdrawnQuestions).toBe(true);
  });
});

describe("importThemeData: 重要論点の生成方法（issue #296）", () => {
  test("ファイルにある生成方法をテーマに引き継ぐ", async () => {
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "地域交通問題テーマ" },
    ]);
    mockAllInsertMany();
    const exportData: ThemeExportData = {
      ...createMinimalExportData(),
      theme: {
        ...createMinimalExportData().theme,
        questionGenerationMethod: "clustering",
      },
    };

    const result = await importThemeData(exportData);

    expect(result.isOk()).toBe(true);
    const createdTheme = (Theme.create as ReturnType<typeof vi.fn>).mock
      .calls[0][0][0];
    expect(createdTheme.questionGenerationMethod).toBe("clustering");
  });

  test("生成方法を持たない古いファイルのテーマは、生成方法を選んでいないテーマとして作る（既定の LLM 方式になる）", async () => {
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "地域交通問題テーマ" },
    ]);
    mockAllInsertMany();

    const result = await importThemeData(createMinimalExportData());

    expect(result.isOk()).toBe(true);
    const createdTheme = (Theme.create as ReturnType<typeof vi.fn>).mock
      .calls[0][0][0];
    expect(createdTheme.questionGenerationMethod).toBeUndefined();
  });
});

describe("importThemeData: AI の発言の引用（issue #273）", () => {
  test("引用が指す資料を、取り込んだ参考資料の新しい ID に付け替え、資料の本文の版を引き継ぐ", async () => {
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "子育て支援金のテーマ" },
    ]);
    mockAllInsertMany();
    const exportData: ThemeExportData = {
      ...createMinimalExportData(),
      themeDocuments: [
        {
          _exportId: "td_001",
          textRevision: 2,
          fileName: "制度要領.pdf",
          fileType: "pdf",
          text: "支給の対象は市内在住の方です。",
          sourceGuide: null,
          createdAt: "2026-12-01T09:00:00.000Z",
          updatedAt: "2026-12-01T09:00:00.000Z",
        },
      ],
      chatThreads: [
        {
          _exportId: "ct_001",
          _originalId: "507f1f77bcf86cd799439011",
          userId: "uuid-子育て中の山田さんの端末",
          messages: [
            {
              role: "user",
              content: "支援金は誰がもらえますか",
              timestamp: "2026-12-02T10:00:00.000Z",
            },
            {
              role: "assistant",
              content: "市内在住の方が対象です[資料1-段落12]。",
              timestamp: "2026-12-02T10:00:05.000Z",
              referenceCitations: [
                {
                  label: "資料1-段落12",
                  documentId: "td_001",
                  fileName: "制度要領.pdf",
                  textRevision: 2,
                  paragraphIndex: 12,
                },
              ],
            },
          ],
          extractedProblemIds: [],
          extractedSolutionIds: [],
          sessionId: null,
          questionId: null,
          createdAt: "2026-12-02T10:00:00.000Z",
          updatedAt: "2026-12-02T10:00:05.000Z",
        },
      ],
    };

    const result = await importThemeData(exportData);

    expect(result.isOk()).toBe(true);
    const [insertedDocument] = (
      ThemeDocument.insertMany as ReturnType<typeof vi.fn>
    ).mock.calls[0][0];
    // 引用した版のまま取り込む（取り込んだ本文と引用の段落番号が食い違わないため）
    expect(insertedDocument.textRevision).toBe(2);
    const [insertedThread] = (ChatThread.insertMany as ReturnType<typeof vi.fn>)
      .mock.calls[0][0];
    const [userMessage, assistantMessage] = insertedThread.messages;
    expect(userMessage).not.toHaveProperty("referenceCitations");
    expect(assistantMessage.referenceCitations).toEqual([
      {
        label: "資料1-段落12",
        documentId: insertedDocument._id,
        fileName: "制度要領.pdf",
        textRevision: 2,
        paragraphIndex: 12,
      },
    ]);
    expect(insertedDocument._id).toBeInstanceOf(Types.ObjectId);
  });

  test("_exportId と本文の版がない以前のファイルの資料は、新しい ID と版 0 で取り込む", async () => {
    (Theme.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (Theme.create as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: new Types.ObjectId(), title: "子育て支援金のテーマ" },
    ]);
    mockAllInsertMany();
    const exportData: ThemeExportData = {
      ...createMinimalExportData(),
      themeDocuments: [
        {
          fileName: "制度要領.pdf",
          fileType: "pdf",
          text: "支給の対象は市内在住の方です。",
          sourceGuide: null,
          createdAt: "2026-12-01T09:00:00.000Z",
          updatedAt: "2026-12-01T09:00:00.000Z",
        },
      ],
    };

    await importThemeData(exportData);

    const [insertedDocument] = (
      ThemeDocument.insertMany as ReturnType<typeof vi.fn>
    ).mock.calls[0][0];
    expect(insertedDocument._id).toBeInstanceOf(Types.ObjectId);
    expect(insertedDocument.textRevision).toBe(0);
  });
});
