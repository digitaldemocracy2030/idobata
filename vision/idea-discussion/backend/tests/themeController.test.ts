/**
 * themeController のユニットテスト
 *
 * 目的: getAllThemes・updateTheme・emergencyUpdatePipelineConfig・getThemeDetail の動作を検証する。
 *       - getAllThemes: status フィールドを含むレスポンス、フィルタリング動作
 *       - updateTheme: ステータスベースのプロンプトロック制御、ステータス遷移バリデーション、
 *         公開時の参考資料のソースガイドの確認（issue #273）
 *       - emergencyUpdatePipelineConfig: active テーマのみ、reason 必須、変更ログ記録
 *       - getThemeDetail: 課題・解決策は createdAt 降順、重要論点は関連数降順。
 *         リクエストした参加者（userId）自身の対話から抽出した課題・解決策に isMine: true を付ける（issue #177）
 */
import type { Request, Response } from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Mongoose モデルのモック
vi.mock("../models/Theme.js", () => ({
  default: {
    find: vi.fn(),
    findById: vi.fn(),
    findByIdAndUpdate: vi.fn(),
  },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    aggregate: vi.fn(),
    find: vi.fn(),
  },
}));
vi.mock("../models/ChatThread.js", () => ({
  default: {
    aggregate: vi.fn(),
    find: vi.fn(),
  },
}));
vi.mock("../models/Like.js", () => ({ default: { countDocuments: vi.fn() } }));
// 公開時に読む参考資料。既定では、ソースガイドが生成済みでない資料はない
const themeDocumentRows = vi.hoisted(() => ({
  notReady: [] as { fileName: string; sourceGuideStatus: string }[],
}));
vi.mock("../models/ThemeDocument.js", () => ({
  default: {
    find: vi.fn(() => ({
      sort: () => ({
        select: () => ({
          lean: vi.fn(async () => themeDocumentRows.notReady),
        }),
      }),
    })),
  },
}));
// getThemeDetail は最新の「その他の意見」も読む。このファイルの検証対象ではないため、未生成として扱う
vi.mock("../models/OtherOpinions.js", () => ({
  default: {
    findOne: vi.fn(() => ({
      sort: () => ({ lean: vi.fn().mockResolvedValue(null) }),
    })),
  },
}));
vi.mock("../models/Problem.js", () => ({ default: { find: vi.fn() } }));
vi.mock("../models/QuestionLink.js", () => ({
  default: { countDocuments: vi.fn() },
}));
vi.mock("../models/Solution.js", () => ({ default: { find: vi.fn() } }));
// コントローラーは `new PipelineConfigChangeLog(...)` で呼び出すため、
// コンストラクタとして呼べる class で実装する（vitest 4 以降はアロー関数の実装を new で呼ぶと TypeError になる）
vi.mock("../models/PipelineConfigChangeLog.js", () => ({
  default: vi.fn(
    class {
      save = vi.fn().mockResolvedValue({});
    }
  ),
}));

import {
  emergencyUpdatePipelineConfig,
  getAllThemes,
  getThemeById,
  getThemeDetail,
  updateTheme,
} from "../controllers/themeController.js";
import ChatThread from "../models/ChatThread.js";
import Like from "../models/Like.js";
import PipelineConfigChangeLog from "../models/PipelineConfigChangeLog.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import ThemeDocument from "../models/ThemeDocument.js";
import {
  type FakeQuestionLink,
  matchesLinkFilter,
} from "./helpers/fakeQuestionLinks.js";

/**
 * モック用のテーマデータを生成するヘルパー関数
 */
const createMockTheme = (overrides: Record<string, unknown> = {}) => ({
  _id: "テーマID001",
  title: "テストテーマ",
  description: "テストの説明文",
  status: "active",
  tags: [],
  createdAt: new Date("2024-01-01T00:00:00.000Z"),
  ...overrides,
});

/**
 * Theme.find().sort() のモックをセットアップするヘルパー関数
 * @returns {sortMock} sort モック関数（呼び出し引数の検証に使用）
 */
const mockThemeFindSorted = (themes: ReturnType<typeof createMockTheme>[]) => {
  const sortMock = vi.fn().mockResolvedValue(themes);
  (Theme.find as ReturnType<typeof vi.fn>).mockReturnValue({ sort: sortMock });
  return { sortMock };
};

/**
 * モック用のリクエスト・レスポンスオブジェクトを生成するヘルパー関数
 * @param query - クエリパラメータ
 * @param user - 認証済みユーザー情報（optionalProtect で設定される）
 */
const createMockReqRes = (
  query: Record<string, string> = {},
  user: { role: string } | undefined = undefined
) => {
  const req = { query, user };
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return { req, res };
};

describe("getAllThemes コントローラー", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // デフォルト: SharpQuestion と ChatThread の集計結果は空配列（件数 0）
    (SharpQuestion.aggregate as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (ChatThread.aggregate as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  });

  describe("レスポンスフィールドの検証", () => {
    test("status フィールドがレスポンスに含まれること", async () => {
      const mockTheme = createMockTheme({ status: "active" });
      mockThemeFindSorted([mockTheme]);

      const { req, res } = createMockReqRes();
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
      const responseData = res.json.mock.calls[0][0];
      expect(responseData[0]).toHaveProperty("status", "active");
    });

    test("createdAt フィールドがレスポンスに含まれること", async () => {
      const createdAt = new Date("2024-06-15T10:00:00.000Z");
      const mockTheme = createMockTheme({ createdAt });
      mockThemeFindSorted([mockTheme]);

      const { req, res } = createMockReqRes();
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      const responseData = res.json.mock.calls[0][0];
      expect(responseData[0]).toHaveProperty("createdAt", createdAt);
    });

    test("status=draft のテーマでも status フィールドが正しく含まれること", async () => {
      const mockTheme = createMockTheme({ status: "draft" });
      mockThemeFindSorted([mockTheme]);

      const { req, res } = createMockReqRes(
        { includeInactive: "true" },
        { role: "admin" }
      );
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      const responseData = res.json.mock.calls[0][0];
      expect(responseData[0]).toHaveProperty("status", "draft");
    });

    test("既存フィールド（_id, title, description, keyQuestionCount, commentCount）もレスポンスに含まれること", async () => {
      const mockTheme = createMockTheme();
      (SharpQuestion.aggregate as ReturnType<typeof vi.fn>).mockResolvedValue([
        { _id: mockTheme._id, count: 3 },
      ]);
      (ChatThread.aggregate as ReturnType<typeof vi.fn>).mockResolvedValue([
        { _id: mockTheme._id, count: 5 },
      ]);
      mockThemeFindSorted([mockTheme]);

      const { req, res } = createMockReqRes();
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      const responseData = res.json.mock.calls[0][0];
      expect(responseData[0]).toMatchObject({
        _id: "テーマID001",
        title: "テストテーマ",
        description: "テストの説明文",
        keyQuestionCount: 3,
        commentCount: 5,
      });
    });
  });

  describe("tagsフィールドの検証", () => {
    test("tagsフィールドがレスポンスに含まれること", async () => {
      const mockTheme = createMockTheme({ tags: ["政策", "社会保障"] });
      mockThemeFindSorted([mockTheme]);

      const { req, res } = createMockReqRes();
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      const responseData = res.json.mock.calls[0][0];
      expect(responseData[0]).toHaveProperty("tags", ["政策", "社会保障"]);
    });

    test("tagsが未設定の場合、空配列がレスポンスに含まれること", async () => {
      const mockTheme = createMockTheme({ tags: undefined });
      mockThemeFindSorted([mockTheme]);

      const { req, res } = createMockReqRes();
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      const responseData = res.json.mock.calls[0][0];
      expect(responseData[0]).toHaveProperty("tags", []);
    });
  });

  describe("論点の数と下書きの重要論点（issue #272）", () => {
    /** 論点の数を集計するときの $match 条件を返す */
    const questionCountMatch = () =>
      (SharpQuestion.aggregate as ReturnType<typeof vi.fn>).mock.calls[0][0][0]
        .$match;

    test("参加者向けには、下書き・取り下げた論点を数えない条件で集計すること", async () => {
      mockThemeFindSorted([]);

      const { req, res } = createMockReqRes();
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      expect(questionCountMatch().status.$nin).toEqual(
        expect.arrayContaining(["draft", "withdrawn"])
      );
    });

    test("管理者が参加者の画面を開いても、テーマのページと同じく下書き・取り下げた論点を数えないこと", async () => {
      // 前提: 論点の数は参加者の画面だけが表示する。管理者がログインしたまま参加者の画面を開くと、
      //       管理者として呼ばれる。テーマのページは下書き・取り下げた論点を出さないため、数もそろえる
      mockThemeFindSorted([]);

      const { req, res } = createMockReqRes({}, { role: "admin" });
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      expect(questionCountMatch().status.$nin).toEqual(
        expect.arrayContaining(["draft", "withdrawn"])
      );
    });
  });

  describe("includeInactive パラメータによるフィルタリング", () => {
    test("管理者かつ includeInactive=true の場合、全テーマを取得するフィルタ（{}）を使用すること", async () => {
      mockThemeFindSorted([]);

      const { req, res } = createMockReqRes(
        { includeInactive: "true" },
        { role: "admin" }
      );
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      expect(Theme.find).toHaveBeenCalledWith({});
    });

    test("非管理者が includeInactive=true を指定しても、公開中・終了済みテーマのみのフィルタを使用すること", async () => {
      mockThemeFindSorted([]);

      const { req, res } = createMockReqRes({ includeInactive: "true" });
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      expect(Theme.find).toHaveBeenCalledWith({
        status: { $in: ["active", "closed"] },
      });
    });

    test("includeInactive パラメータなしの場合、公開中・終了済みテーマのフィルタを使用すること", async () => {
      const { sortMock } = mockThemeFindSorted([]);

      const { req, res } = createMockReqRes();
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      expect(Theme.find).toHaveBeenCalledWith({
        status: { $in: ["active", "closed"] },
      });
      expect(sortMock).toHaveBeenCalledWith({ createdAt: -1 });
    });

    test("includeInactive=false の場合、公開中・終了済みテーマのみのフィルタを使用すること", async () => {
      mockThemeFindSorted([]);

      const { req, res } = createMockReqRes(
        { includeInactive: "false" },
        { role: "admin" }
      );
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      expect(Theme.find).toHaveBeenCalledWith({
        status: { $in: ["active", "closed"] },
      });
    });

    test("一般ユーザーは archived テーマが含まれないフィルタを使用すること", async () => {
      mockThemeFindSorted([]);

      const { req, res } = createMockReqRes();
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      const findCall = (Theme.find as ReturnType<typeof vi.fn>).mock
        .calls[0][0];
      expect(findCall).not.toEqual({ status: "archived" });
      expect(findCall).toEqual({ status: { $in: ["active", "closed"] } });
    });

    test("管理者かつ includeInactive=true の場合、全ステータスのテーマが返されること", async () => {
      const activeTheme = createMockTheme({
        _id: "アクティブID001",
        status: "active",
      });
      const draftTheme = createMockTheme({
        _id: "ドラフトID001",
        status: "draft",
        title: "下書きテーマ",
      });
      mockThemeFindSorted([activeTheme, draftTheme]);

      const { req, res } = createMockReqRes(
        { includeInactive: "true" },
        { role: "admin" }
      );
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      const responseData = res.json.mock.calls[0][0];
      expect(responseData).toHaveLength(2);
      expect(responseData[0]).toHaveProperty("status", "active");
      expect(responseData[1]).toHaveProperty("status", "draft");
    });
  });

  describe("エラーハンドリング", () => {
    test("DB エラーが発生した場合、500 エラーを返すこと", async () => {
      (Theme.find as ReturnType<typeof vi.fn>).mockReturnValue({
        sort: vi.fn().mockRejectedValue(new Error("DB接続エラー")),
      });

      const { req, res } = createMockReqRes();
      await getAllThemes(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Error fetching themes" })
      );
    });
  });
});

// updateTheme テスト用の有効な ObjectId
const VALID_THEME_ID = "507f1f77bcf86cd799439011";

/**
 * updateTheme のモック用レスポンスを生成するヘルパー関数
 */
const createUpdateMockReqRes = (
  body: Record<string, unknown> = {},
  params: Record<string, string> = {}
) => {
  const req = {
    params: { themeId: VALID_THEME_ID, ...params },
    body,
  };
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return { req, res };
};

/**
 * モック用のテーマオブジェクトを生成するヘルパー
 */
const createMockThemeDoc = (overrides: Record<string, unknown> = {}) => ({
  _id: VALID_THEME_ID,
  title: "テストテーマ",
  description: "テストの説明文",
  status: "active",
  customPrompt: null,
  pipelineConfig: new Map(),
  tags: [],
  ...overrides,
});

describe("updateTheme コントローラー - 埋め込みモデル（issue #291）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test.each(["draft", "active", "closed"] as const)(
    "status=%s のテーマでも、埋め込みモデルを保存すること",
    async (status) => {
      // 前提: 埋め込みモデルは管理者向けの検索・クラスタ表示と重要論点の生成にだけ効くため、
      //       意見募集中・終了後にも変えられる
      const mockTheme = createMockThemeDoc({ status });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockTheme
      );

      const { req, res } = createUpdateMockReqRes({
        embeddingModel: "openai/text-embedding-3-large",
      });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
      const updateObject = (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>)
        .mock.calls[0][1];
      expect(updateObject).toMatchObject({
        embeddingModel: "openai/text-embedding-3-large",
      });
    }
  );

  test("送られていなければ、埋め込みモデルの設定を変えないこと", async () => {
    const mockTheme = createMockThemeDoc({ status: "draft" });
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
    (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
      mockTheme
    );

    const { req, res } = createUpdateMockReqRes({ title: "タイトル更新" });
    await updateTheme(req as unknown as Request, res as unknown as Response);

    const updateObject = (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>)
      .mock.calls[0][1];
    expect(updateObject).not.toHaveProperty("embeddingModel");
  });

  test("許可されていないモデルなら 400 を返し、保存しないこと", async () => {
    const { req, res } = createUpdateMockReqRes({
      embeddingModel: "openai/unknown-embedding",
    });
    await updateTheme(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(Theme.findByIdAndUpdate).not.toHaveBeenCalled();
  });
});

describe("updateTheme コントローラー - 重要論点の生成方法（issue #296）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test.each(["draft", "active", "closed"] as const)(
    "status=%s のテーマでも、生成方法を保存すること",
    async (status) => {
      // 前提: 生成方法は管理者が重要論点を作り直すときにだけ効くため、意見募集中・終了後にも変えられる
      const mockTheme = createMockThemeDoc({ status });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockTheme
      );

      const { req, res } = createUpdateMockReqRes({
        questionGenerationMethod: "clustering",
      });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
      const updateObject = (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>)
        .mock.calls[0][1];
      expect(updateObject).toMatchObject({
        questionGenerationMethod: "clustering",
      });
    }
  );

  test("送られていなければ、生成方法の設定を変えないこと", async () => {
    const mockTheme = createMockThemeDoc({ status: "draft" });
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
    (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
      mockTheme
    );

    const { req, res } = createUpdateMockReqRes({ title: "タイトル更新" });
    await updateTheme(req as unknown as Request, res as unknown as Response);

    const updateObject = (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>)
      .mock.calls[0][1];
    expect(updateObject).not.toHaveProperty("questionGenerationMethod");
  });

  test("定義にない生成方法なら 400 を返し、保存しないこと", async () => {
    const { req, res } = createUpdateMockReqRes({
      questionGenerationMethod: "auto",
    });
    await updateTheme(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(Theme.findByIdAndUpdate).not.toHaveBeenCalled();
  });
});

describe("updateTheme コントローラー - 取り下げた論点の表示（issue #272）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test.each(["draft", "active", "closed"] as const)(
    "status=%s のテーマでも、取り下げた論点を表示するかを変えられること",
    async (status) => {
      // 前提: 意見募集中・終了後にも、取り下げた論点の見せ方を変えたい場合がある
      const mockTheme = createMockThemeDoc({ status });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockTheme
      );

      const { req, res } = createUpdateMockReqRes({
        showWithdrawnQuestions: false,
      });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
      const updateObject = (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>)
        .mock.calls[0][1];
      expect(updateObject).toMatchObject({ showWithdrawnQuestions: false });
    }
  );

  test("送られていなければ、取り下げた論点の表示の設定を変えないこと", async () => {
    const mockTheme = createMockThemeDoc({ status: "active" });
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
    (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
      mockTheme
    );

    const { req, res } = createUpdateMockReqRes({ title: "タイトル更新" });
    await updateTheme(req as unknown as Request, res as unknown as Response);

    const updateObject = (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>)
      .mock.calls[0][1];
    expect(updateObject).not.toHaveProperty("showWithdrawnQuestions");
  });
});

describe("updateTheme コントローラー - ステータスベースプロンプトロック制御", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("プロンプトロック制御", () => {
    test("status=active のテーマで pipelineConfig を含む更新リクエストでも 200 を返すこと（pipelineConfig は無視される）", async () => {
      const mockTheme = createMockThemeDoc({ status: "active" });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockTheme
      );

      const { req, res } = createUpdateMockReqRes({
        title: "タイトル更新",
        pipelineConfig: {
          chat: { model: "openai/gpt-5.4", prompt: "新しいプロンプト" },
        },
      });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
      // pipelineConfig はロック中のため findByIdAndUpdate の更新対象に含まれないこと
      const updateCall = (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>)
        .mock.calls[0];
      const updateObject = updateCall[1];
      expect(updateObject).not.toHaveProperty("pipelineConfig");
    });

    test("status=active のテーマで customPrompt を含む更新リクエストでも 200 を返すこと（customPrompt は無視される）", async () => {
      const mockTheme = createMockThemeDoc({ status: "active" });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockTheme
      );

      const { req, res } = createUpdateMockReqRes({
        customPrompt: "新しいカスタムプロンプト",
      });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
      const updateCall = (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>)
        .mock.calls[0];
      const updateObject = updateCall[1];
      expect(updateObject).not.toHaveProperty("customPrompt");
    });

    test("status=closed のテーマで pipelineConfig を含む更新リクエストでも 200 を返すこと（pipelineConfig は無視される）", async () => {
      const mockTheme = createMockThemeDoc({ status: "closed" });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockTheme
      );

      const { req, res } = createUpdateMockReqRes({
        pipelineConfig: {
          chat: { model: "openai/gpt-5.4", prompt: "新しいプロンプト" },
        },
      });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
      const updateCall = (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>)
        .mock.calls[0];
      const updateObject = updateCall[1];
      expect(updateObject).not.toHaveProperty("pipelineConfig");
    });

    test("status=draft のテーマでは pipelineConfig の変更が許可されること", async () => {
      const mockTheme = createMockThemeDoc({ status: "draft" });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockTheme
      );

      const { req, res } = createUpdateMockReqRes({
        pipelineConfig: {
          chat: { model: "openai/gpt-5.4", prompt: "新しいプロンプト" },
        },
      });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
    });
  });

  describe("ステータス遷移バリデーション", () => {
    test("draft → active の遷移は許可されること", async () => {
      const mockTheme = createMockThemeDoc({ status: "draft" });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...mockTheme,
        status: "active",
      });

      const { req, res } = createUpdateMockReqRes({ status: "active" });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
    });

    describe("公開時の参考資料のソースガイドの確認（issue #273）", () => {
      beforeEach(() => {
        themeDocumentRows.notReady = [];
      });

      test("ソースガイドが生成済みでない資料があれば、公開せず 409 と資料名・状態を返すこと", async () => {
        // 前提: 準備中のテーマでは、資料の添付・編集でソースガイドを自動では作らない
        themeDocumentRows.notReady = [
          { fileName: "制度要領.pdf", sourceGuideStatus: "none" },
          { fileName: "就業規則.md", sourceGuideStatus: "stale" },
        ];
        const mockTheme = createMockThemeDoc({ status: "draft" });
        (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
          mockTheme
        );

        const { req, res } = createUpdateMockReqRes({ status: "active" });
        await updateTheme(
          req as unknown as Request,
          res as unknown as Response
        );

        expect(res.status).toHaveBeenCalledWith(409);
        const { message } = (res.json as ReturnType<typeof vi.fn>).mock
          .calls[0][0];
        expect(message).toContain("制度要領.pdf（未作成）");
        expect(message).toContain("就業規則.md（本文の編集後に未更新）");
        expect(Theme.findByIdAndUpdate).not.toHaveBeenCalled();
        // 生成済みでない資料を、このテーマの中から探していること
        expect(ThemeDocument.find).toHaveBeenCalledWith({
          themeId: VALID_THEME_ID,
          sourceGuideStatus: { $ne: "ready" },
        });
      });

      test("すべての資料のソースガイドが生成済みなら公開できること", async () => {
        const mockTheme = createMockThemeDoc({ status: "draft" });
        (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
          mockTheme
        );
        (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
          { ...mockTheme, status: "active" }
        );

        const { req, res } = createUpdateMockReqRes({ status: "active" });
        await updateTheme(
          req as unknown as Request,
          res as unknown as Response
        );

        expect(res.status).toHaveBeenCalledWith(200);
      });

      test("公開以外の更新（準備中のままタイトルを変える）では、ソースガイドを確認しないこと", async () => {
        themeDocumentRows.notReady = [
          { fileName: "制度要領.pdf", sourceGuideStatus: "none" },
        ];
        const mockTheme = createMockThemeDoc({ status: "draft" });
        (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
          mockTheme
        );
        (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
          mockTheme
        );

        const { req, res } = createUpdateMockReqRes({ title: "タイトル更新" });
        await updateTheme(
          req as unknown as Request,
          res as unknown as Response
        );

        expect(res.status).toHaveBeenCalledWith(200);
      });
    });

    test("active → closed の遷移は許可されること", async () => {
      const mockTheme = createMockThemeDoc({ status: "active" });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...mockTheme,
        status: "closed",
      });

      const { req, res } = createUpdateMockReqRes({ status: "closed" });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
    });

    test("closed → draft の遷移は拒否されること（公開後はdraftに戻れない）", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockThemeDoc({ status: "closed" })
      );

      const { req, res } = createUpdateMockReqRes({ status: "draft" });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("遷移") })
      );
    });

    test("closed → active の遷移は許可されること（受け付けの再開）", async () => {
      // 前提: ソースガイドの作成に失敗した資料が残っている。公開中のときからある資料なので、再開は止めない
      themeDocumentRows.notReady = [
        { fileName: "制度要領.pdf", sourceGuideStatus: "failed" },
      ];
      const mockTheme = createMockThemeDoc({ status: "closed" });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...mockTheme,
        status: "active",
      });

      const { req, res } = createUpdateMockReqRes({ status: "active" });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(Theme.findByIdAndUpdate).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ status: "active" }),
        expect.anything()
      );
    });

    test("active → draft の遷移は拒否されること（公開後はdraftに戻れない）", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockThemeDoc({ status: "active" })
      );

      const { req, res } = createUpdateMockReqRes({ status: "draft" });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("遷移") })
      );
    });

    test("closed → archived の遷移は許可されること", async () => {
      const mockTheme = createMockThemeDoc({ status: "closed" });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...mockTheme,
        status: "archived",
      });

      const { req, res } = createUpdateMockReqRes({ status: "archived" });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
    });

    test("archived → closed の遷移は許可されること（再公開のため）", async () => {
      const mockTheme = createMockThemeDoc({ status: "archived" });
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
      (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...mockTheme,
        status: "closed",
      });

      const { req, res } = createUpdateMockReqRes({ status: "closed" });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(200);
    });

    test("archived → active の遷移は拒否されること", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockThemeDoc({ status: "archived" })
      );

      const { req, res } = createUpdateMockReqRes({ status: "active" });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("遷移") })
      );
    });

    test("archived → draft の遷移は拒否されること", async () => {
      (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
        createMockThemeDoc({ status: "archived" })
      );

      const { req, res } = createUpdateMockReqRes({ status: "draft" });
      await updateTheme(req as unknown as Request, res as unknown as Response);

      expect(res.status).toHaveBeenCalledWith(400);
    });
  });
});

describe("emergencyUpdatePipelineConfig コントローラー", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const createEmergencyReqRes = (
    body: Record<string, unknown> = {},
    params: Record<string, string> = {}
  ) => ({
    req: {
      params: { themeId: VALID_THEME_ID, ...params },
      body,
      user: { _id: "管理者ID001" },
    },
    res: {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    },
  });

  test("status=active のテーマで緊急修正が成功すること", async () => {
    const mockTheme = createMockThemeDoc({ status: "active" });
    (mockTheme as Record<string, unknown>).pipelineConfig = {
      get: vi
        .fn()
        .mockReturnValue({ model: "旧モデル", prompt: "旧プロンプト" }),
    };
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
    (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
      mockTheme
    );

    const { req, res } = createEmergencyReqRes({
      stageId: "chat",
      prompt: "修正後プロンプト",
      reason: "プロンプトの誤字修正",
    });
    await emergencyUpdatePipelineConfig(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(200);
  });

  test("reason が未指定の場合は 400 エラーを返すこと", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "active" })
    );

    const { req, res } = createEmergencyReqRes({
      stageId: "chat",
      prompt: "修正後プロンプト",
      // reason なし
    });
    await emergencyUpdatePipelineConfig(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining("reason") })
    );
  });

  test("status=draft のテーマでは緊急修正を拒否すること（400 エラー）", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "draft" })
    );

    const { req, res } = createEmergencyReqRes({
      stageId: "chat",
      prompt: "修正後プロンプト",
      reason: "緊急修正理由",
    });
    await emergencyUpdatePipelineConfig(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining("active") })
    );
  });

  test("model と prompt が両方未指定の場合は 400 エラーを返すこと", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "active" })
    );

    const { req, res } = createEmergencyReqRes({
      stageId: "chat",
      reason: "緊急修正理由",
      // model も prompt も未指定
    });
    await emergencyUpdatePipelineConfig(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("model"),
      })
    );
  });

  test("無効な stageId の場合は 400 エラーを返すこと", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "active" })
    );

    const { req, res } = createEmergencyReqRes({
      stageId: "存在しないステージ",
      prompt: "修正後プロンプト",
      reason: "緊急修正理由",
    });
    await emergencyUpdatePipelineConfig(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("stageId"),
      })
    );
  });

  test("緊急修正で findByIdAndUpdate が $set で対象 stageId のみ原子的に更新すること", async () => {
    const mockTheme = createMockThemeDoc({ status: "active" });
    (mockTheme as Record<string, unknown>).pipelineConfig = {
      get: vi
        .fn()
        .mockReturnValue({ model: "旧モデル", prompt: "旧プロンプト" }),
    };
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
    (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
      mockTheme
    );

    const { req, res } = createEmergencyReqRes({
      stageId: "chat",
      prompt: "修正後プロンプト",
      reason: "プロンプトの誤字修正",
    });
    await emergencyUpdatePipelineConfig(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(Theme.findByIdAndUpdate).toHaveBeenCalledWith(
      VALID_THEME_ID,
      expect.objectContaining({
        $set: expect.objectContaining({
          "pipelineConfig.chat": expect.any(Object),
        }),
      }),
      expect.any(Object)
    );
  });

  test("緊急修正時に PipelineConfigChangeLog に変更ログが記録されること", async () => {
    const mockTheme = createMockThemeDoc({ status: "active" });
    (mockTheme as Record<string, unknown>).pipelineConfig = {
      get: vi
        .fn()
        .mockReturnValue({ model: "旧モデル", prompt: "旧プロンプト" }),
    };
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
    (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
      mockTheme
    );

    const { req, res } = createEmergencyReqRes({
      stageId: "chat",
      prompt: "修正後プロンプト",
      reason: "プロンプトの誤字修正",
    });
    await emergencyUpdatePipelineConfig(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(
      PipelineConfigChangeLog as unknown as ReturnType<typeof vi.fn>
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        themeId: VALID_THEME_ID,
        stageId: "chat",
        reason: "プロンプトの誤字修正",
        previousPrompt: "旧プロンプト",
        newPrompt: "修正後プロンプト",
      })
    );
    // save() が呼ばれたことも検証（コンストラクタ呼び出しだけでは永続化されない）
    // mock.results[0].value でコンストラクタの返り値（インスタンス）を取得する
    const changeLogResult = (
      PipelineConfigChangeLog as unknown as ReturnType<typeof vi.fn>
    ).mock.results[0].value;
    expect(changeLogResult.save).toHaveBeenCalled();
  });

  test("現在値と同一の prompt を指定した場合は 400 エラーを返すこと（no-op 防止）", async () => {
    const mockTheme = createMockThemeDoc({ status: "active" });
    (mockTheme as Record<string, unknown>).pipelineConfig = {
      get: vi
        .fn()
        .mockReturnValue({ model: "現在のモデル", prompt: "現在のプロンプト" }),
    };
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);

    const { req, res } = createEmergencyReqRes({
      stageId: "chat",
      prompt: "現在のプロンプト", // 現在値と同一
      reason: "誤字修正のつもり",
    });
    await emergencyUpdatePipelineConfig(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining("同一") })
    );
  });

  test("model の単独更新が成功すること", async () => {
    const mockTheme = createMockThemeDoc({ status: "active" });
    (mockTheme as Record<string, unknown>).pipelineConfig = {
      get: vi
        .fn()
        .mockReturnValue({ model: "旧モデル", prompt: "旧プロンプト" }),
    };
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(mockTheme);
    (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(
      mockTheme
    );

    const { req, res } = createEmergencyReqRes({
      stageId: "chat",
      model: "新しいモデル", // model のみ指定
      reason: "より良いモデルへの移行",
    });
    await emergencyUpdatePipelineConfig(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(200);
  });
});

describe("getThemeDetail コントローラー - 表示順の検証", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /**
   * getThemeDetail 用のリクエスト・レスポンスモックを生成するヘルパー関数
   */
  const createDetailReqRes = (
    themeId = VALID_THEME_ID,
    query: Record<string, string> = {}
  ) => ({
    req: { params: { themeId }, query },
    res: {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    },
  });

  /**
   * SharpQuestion.find() のモックをセットアップするヘルパー関数
   * 重要論点はDBソートではなくJSでソートするため、findは直接配列を返す
   * @param questions - 返す論点リスト（toObject() も返せるように設定）
   */
  const mockSharpQuestionFind = (
    questions: Array<{
      _id: string;
      questionText: string;
      toObject: () => object;
    }>
  ) => {
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue(
      questions
    );
  };

  /** 課題・解決策のモックデータ。sourceOriginId は抽出元のスレッドID */
  type OpinionDoc = {
    _id: string;
    statement: string;
    createdAt: Date;
    sourceOriginId?: string;
  };

  /**
   * Problem.find().sort().lean() のモックをセットアップするヘルパー関数
   */
  const mockProblemFind = (problems: OpinionDoc[]) => {
    const sortMock = vi.fn(() => ({
      lean: vi.fn().mockResolvedValue(problems),
    }));
    (Problem.find as ReturnType<typeof vi.fn>).mockReturnValue({
      sort: sortMock,
    });
    return sortMock;
  };

  /**
   * Solution.find().sort().lean() のモックをセットアップするヘルパー関数
   */
  const mockSolutionFind = (solutions: OpinionDoc[]) => {
    const sortMock = vi.fn(() => ({
      lean: vi.fn().mockResolvedValue(solutions),
    }));
    (Solution.find as ReturnType<typeof vi.fn>).mockReturnValue({
      sort: sortMock,
    });
    return sortMock;
  };

  test("課題が createdAt 降順（新しい順）で取得されること", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc()
    );
    mockSharpQuestionFind([]);
    const problemSortMock = mockProblemFind([]);
    mockSolutionFind([]);

    const { req, res } = createDetailReqRes();
    await getThemeDetail(req as unknown as Request, res as unknown as Response);

    expect(problemSortMock).toHaveBeenCalledWith({ createdAt: -1 });
  });

  test("解決策が createdAt 降順（新しい順）で取得されること", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc()
    );
    mockSharpQuestionFind([]);
    mockProblemFind([]);
    const solutionSortMock = mockSolutionFind([]);

    const { req, res } = createDetailReqRes();
    await getThemeDetail(req as unknown as Request, res as unknown as Response);

    expect(solutionSortMock).toHaveBeenCalledWith({ createdAt: -1 });
  });

  test("重要論点が関連する課題数＋解決策数の多い順で返ること", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc()
    );

    // 3つの論点を用意（関連数が少ない順に定義し、降順でソートされることを確認）
    // SharpQuestion モデルのテキストフィールドは questionText
    const questions = [
      {
        _id: "論点ID001",
        questionText: "関連数1の論点",
        toObject: () => ({ _id: "論点ID001", questionText: "関連数1の論点" }),
      },
      {
        _id: "論点ID002",
        questionText: "関連数5の論点",
        toObject: () => ({ _id: "論点ID002", questionText: "関連数5の論点" }),
      },
      {
        _id: "論点ID003",
        questionText: "関連数3の論点",
        toObject: () => ({ _id: "論点ID003", questionText: "関連数3の論点" }),
      },
    ];
    mockSharpQuestionFind(questions);
    mockProblemFind([]);
    mockSolutionFind([]);

    // 論点IDごとの課題数・解決策数をモック
    // 論点ID001: 課題1 + 解決策0 = 1
    // 論点ID002: 課題3 + 解決策2 = 5
    // 論点ID003: 課題2 + 解決策1 = 3
    (
      QuestionLink.countDocuments as ReturnType<typeof vi.fn>
    ).mockImplementation(
      ({
        questionId,
        linkedItemType,
      }: { questionId: string; linkedItemType: string }) => {
        const counts: Record<string, Record<string, number>> = {
          論点ID001: { problem: 1, solution: 0 },
          論点ID002: { problem: 3, solution: 2 },
          論点ID003: { problem: 2, solution: 1 },
        };
        return Promise.resolve(counts[questionId]?.[linkedItemType] ?? 0);
      }
    );
    (Like.countDocuments as ReturnType<typeof vi.fn>).mockResolvedValue(0);

    const { req, res } = createDetailReqRes();
    await getThemeDetail(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
    const responseData = res.json.mock.calls[0][0];
    // 関連数5 → 3 → 1 の順に並んでいること
    expect(responseData.keyQuestions[0].questionText).toBe("関連数5の論点");
    expect(responseData.keyQuestions[1].questionText).toBe("関連数3の論点");
    expect(responseData.keyQuestions[2].questionText).toBe("関連数1の論点");
  });

  test("課題数・解決策数に、関連度 0.8 未満の紐付けと関連度のない紐付けを数えないこと（issue #263）", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc()
    );
    mockSharpQuestionFind([
      {
        _id: "論点ID001",
        questionText: "通信費の自己負担は望ましいか",
        toObject: () => ({
          _id: "論点ID001",
          questionText: "通信費の自己負担は望ましいか",
        }),
      },
    ]);
    mockProblemFind([]);
    mockSolutionFind([]);
    // 前提: 論点ID001 に、課題が3件（関連度 0.9・0.5・なし）、解決策が2件（関連度 0.8・0.6）紐付いている
    const links: FakeQuestionLink[] = [
      { relevanceScore: 0.9, type: "problem" as const },
      { relevanceScore: 0.5, type: "problem" as const },
      { relevanceScore: undefined, type: "problem" as const },
      { relevanceScore: 0.8, type: "solution" as const },
      { relevanceScore: 0.6, type: "solution" as const },
    ].map(({ relevanceScore, type }, index) => ({
      questionId: "論点ID001",
      linkedItemId: `意見ID00${index + 1}`,
      linkedItemType: type,
      linkType: type === "problem" ? "prompts_question" : "answers_question",
      relevanceScore,
    }));
    (
      QuestionLink.countDocuments as ReturnType<typeof vi.fn>
    ).mockImplementation(
      async (filter: Record<string, unknown>) =>
        links.filter((link) => matchesLinkFilter(link, filter)).length
    );
    (Like.countDocuments as ReturnType<typeof vi.fn>).mockResolvedValue(0);

    const { req, res } = createDetailReqRes();
    await getThemeDetail(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
    const [keyQuestion] = res.json.mock.calls[0][0].keyQuestions;
    // 関連度 0.8 以上の紐付けだけを数える
    expect(keyQuestion.issueCount).toBe(1);
    expect(keyQuestion.solutionCount).toBe(1);
  });
});

describe("getThemeDetail コントローラー - 自分の意見の印（isMine）", () => {
  /** 営業部の佐藤さんの対話スレッド。佐藤さんの課題・解決策はここから抽出された */
  const satoThreadId = "650000000000000000000101";
  /** 人事部の鈴木さんの対話スレッド */
  const suzukiThreadId = "650000000000000000000102";
  const satoUserId = "uuid-営業部の佐藤さんの端末";

  beforeEach(() => {
    vi.clearAllMocks();
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc()
    );
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    // 前提: 課題は佐藤さんと鈴木さんの1件ずつ、解決策は佐藤さんの1件
    (Problem.find as ReturnType<typeof vi.fn>).mockReturnValue({
      sort: () => ({
        lean: vi.fn().mockResolvedValue([
          {
            _id: "課題ID001",
            statement: "評価面談が年1回しかない",
            createdAt: new Date("2024-02-02T00:00:00.000Z"),
            sourceOriginId: satoThreadId,
          },
          {
            _id: "課題ID002",
            statement: "評価基準が部署ごとに違う",
            createdAt: new Date("2024-02-01T00:00:00.000Z"),
            sourceOriginId: suzukiThreadId,
          },
        ]),
      }),
    });
    (Solution.find as ReturnType<typeof vi.fn>).mockReturnValue({
      sort: () => ({
        lean: vi.fn().mockResolvedValue([
          {
            _id: "解決策ID001",
            statement: "面談を半年に1回にする",
            createdAt: new Date("2024-02-03T00:00:00.000Z"),
            sourceOriginId: satoThreadId,
          },
        ]),
      }),
    });
    // 前提: このテーマで佐藤さんが持つスレッドは satoThreadId だけ
    (ChatThread.find as ReturnType<typeof vi.fn>).mockImplementation(
      (filter: { userId: string }) => ({
        select: () => ({
          lean: vi
            .fn()
            .mockResolvedValue(
              filter.userId === satoUserId ? [{ _id: satoThreadId }] : []
            ),
        }),
      })
    );
  });

  /** getThemeDetail を呼び、応答の課題・解決策の isMine を返す */
  const fetchIsMineFlags = async (query: Record<string, string>) => {
    const req = { params: { themeId: VALID_THEME_ID }, query };
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    await getThemeDetail(req as unknown as Request, res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.json.mock.calls[0][0];
    return {
      body,
      issues: body.issues.map((item: { isMine: boolean }) => item.isMine),
      solutions: body.solutions.map((item: { isMine: boolean }) => item.isMine),
    };
  };

  test("自分の対話から抽出した課題・解決策にだけ isMine: true が付くこと", async () => {
    const { issues, solutions } = await fetchIsMineFlags({
      userId: satoUserId,
    });

    expect(issues).toEqual([true, false]);
    expect(solutions).toEqual([true]);
  });

  test("userId を付けずに取得すると、すべて isMine: false になること", async () => {
    const { issues, solutions } = await fetchIsMineFlags({});

    expect(issues).toEqual([false, false]);
    expect(solutions).toEqual([false]);
  });

  test("応答に抽出元のスレッドIDを含めないこと", async () => {
    const { body } = await fetchIsMineFlags({ userId: satoUserId });

    const json = JSON.stringify(body);
    expect(json).not.toContain(satoThreadId);
    expect(json).not.toContain(suzukiThreadId);
  });
});

describe("getThemeById コントローラー - アクセス制御", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /**
   * getThemeById 用のリクエスト・レスポンスモックを生成するヘルパー関数
   */
  const createThemeByIdReqRes = (
    themeId = VALID_THEME_ID,
    user: { role: string } | undefined = undefined
  ) => ({
    req: { params: { themeId }, user },
    res: {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    },
  });

  test("archived テーマに非管理者がアクセスすると 404 を返すこと", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "archived" })
    );

    const { req, res } = createThemeByIdReqRes(VALID_THEME_ID, undefined);
    await getThemeById(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(404);
  });

  test("draft テーマに非管理者がアクセスすると 404 を返すこと", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "draft" })
    );

    const { req, res } = createThemeByIdReqRes(VALID_THEME_ID, undefined);
    await getThemeById(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(404);
  });

  test("archived テーマに管理者がアクセスすると 200 を返すこと", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "archived" })
    );

    const { req, res } = createThemeByIdReqRes(VALID_THEME_ID, {
      role: "admin",
    });
    await getThemeById(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
  });

  test("draft テーマに管理者がアクセスすると 200 を返すこと", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "draft" })
    );

    const { req, res } = createThemeByIdReqRes(VALID_THEME_ID, {
      role: "admin",
    });
    await getThemeById(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
  });

  test("active テーマには非管理者もアクセスできること", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "active" })
    );

    const { req, res } = createThemeByIdReqRes(VALID_THEME_ID, undefined);
    await getThemeById(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
  });

  test("closed テーマには非管理者もアクセスできること", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "closed" })
    );

    const { req, res } = createThemeByIdReqRes(VALID_THEME_ID, undefined);
    await getThemeById(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
  });
});

describe("getThemeDetail コントローラー - アクセス制御", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const createDetailWithUserReqRes = (
    themeId = VALID_THEME_ID,
    user: { role: string } | undefined = undefined
  ) => ({
    req: { params: { themeId }, query: {}, user },
    res: {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    },
  });

  test("archived テーマに非管理者がアクセスすると 404 を返すこと", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "archived" })
    );

    const { req, res } = createDetailWithUserReqRes(VALID_THEME_ID, undefined);
    await getThemeDetail(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(404);
  });

  test("draft テーマに非管理者がアクセスすると 404 を返すこと", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "draft" })
    );

    const { req, res } = createDetailWithUserReqRes(VALID_THEME_ID, undefined);
    await getThemeDetail(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(404);
  });

  test("archived テーマに管理者がアクセスすると 200 を返すこと", async () => {
    (Theme.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      createMockThemeDoc({ status: "archived" })
    );
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (Problem.find as ReturnType<typeof vi.fn>).mockReturnValue({
      sort: () => ({ lean: vi.fn().mockResolvedValue([]) }),
    });
    (Solution.find as ReturnType<typeof vi.fn>).mockReturnValue({
      sort: () => ({ lean: vi.fn().mockResolvedValue([]) }),
    });

    const { req, res } = createDetailWithUserReqRes(VALID_THEME_ID, {
      role: "admin",
    });
    await getThemeDetail(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
  });
});
