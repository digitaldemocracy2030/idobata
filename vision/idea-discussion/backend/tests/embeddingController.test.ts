/**
 * embeddingController のユニットテスト
 *
 * 目的: generateThemeEmbeddings・generateQuestionEmbeddings における
 *       embeddingGeneratedCollections フィールドの読み書きを検証する。
 *       - Problem/Solution の find クエリがコレクション名でフィルタリングされること
 *       - updateMany が $addToSet でコレクション名を追加すること
 *       - Solutionにもフィルタが適用されること（旧バグの修正検証）
 */
import type { Request, Response } from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";

// axios・dotenv はサービス層で使用されるため先にモック
vi.mock("axios", () => ({
  default: {
    create: vi.fn().mockReturnValue({
      post: vi.fn(),
    }),
  },
}));

vi.mock("dotenv", () => ({
  default: { config: vi.fn() },
  config: vi.fn(),
}));

// Mongoose モデルのモック
vi.mock("../models/Problem.js", () => ({
  default: {
    find: vi.fn(),
    updateMany: vi.fn(),
  },
}));

vi.mock("../models/Solution.js", () => ({
  default: {
    find: vi.fn(),
    updateMany: vi.fn(),
  },
}));

vi.mock("../models/Theme.js", () => ({
  default: {
    findById: vi.fn(),
    findByIdAndUpdate: vi.fn(),
  },
}));

vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    findById: vi.fn(),
  },
}));

vi.mock("../models/QuestionLink.js", () => ({
  default: {
    find: vi.fn(),
  },
}));

// 埋め込みのモデルと保存先の解決のモック。既定は OpenRouter（指定かテーマの選択か既定のモデルを使い、
// コレクション名は以前の版と同じ。Issue #552）。エラーの型は本物を使う
vi.mock("../services/llmConnectionService.js", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../services/llmConnectionService.js")
    >();
  const { deriveCollectionName } = await import(
    "../utils/embeddingCollectionName.js"
  );
  return {
    EmbeddingModelNotAllowedError: actual.EmbeddingModelNotAllowedError,
    EmbeddingModelNotConfiguredError: actual.EmbeddingModelNotConfiguredError,
    resolveEmbeddingTarget: vi.fn(
      async (
        themeId: string,
        themeModel: string | null | undefined,
        requestedModel?: string
      ) => {
        const model =
          requestedModel ?? themeModel ?? "openai/text-embedding-3-small";
        return { model, collectionName: deriveCollectionName(themeId, model) };
      }
    ),
  };
});

// embeddingService のモック
vi.mock("../services/embedding/embeddingService.js", () => ({
  generateEmbeddings: vi.fn(),
  searchVectors: vi.fn(),
  clusterVectors: vi.fn(),
  generateTransientEmbedding: vi.fn(),
}));

import {
  clusterTheme,
  generateQuestionEmbeddings,
  generateThemeEmbeddings,
  searchTheme,
} from "../controllers/embeddingController.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import {
  clusterVectors,
  generateEmbeddings,
  generateTransientEmbedding,
  searchVectors,
} from "../services/embedding/embeddingService.js";
import {
  EmbeddingModelNotAllowedError,
  resolveEmbeddingTarget,
} from "../services/llmConnectionService.js";
import {
  type FakeQuestionLink,
  fakeQuery,
  matchesLinkFilter,
} from "./helpers/fakeQuestionLinks.js";

/** モック用ヘルパー: req/res オブジェクトを生成する */
const createMockReqRes = (
  params: Record<string, string> = {},
  body: Record<string, unknown> = {}
) => {
  const req = { params, body };
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return { req, res };
};

// テーマID・コレクション名（openai/text-embedding-3-small のデフォルト）
const テーマID = "6507f1f77bcf86cd799439011";
const 質問ID = "6607f1f77bcf86cd799439022";
const デフォルトコレクション名 = `${テーマID}_openai_text-embedding-3-small`;
const 別モデルコレクション名 = `${テーマID}_google_gemini-embedding-001`;
// OpenRouter 以外の接続先のコレクション名（接続先とモデル名のハッシュを含む）
const 接続先つきコレクション名 = `${テーマID}_embedding-deploy-01_0123456789ab`;
// generateQuestionEmbeddings はquestionスコープのマーカーを使用する
const デフォルトQuestionマーカー = `${デフォルトコレクション名}:question:${質問ID}`;
const 別モデルQuestionマーカー = `${別モデルコレクション名}:question:${質問ID}`;

/** モック用: 成功レスポンスを返す generateEmbeddings */
const setupGenerateEmbeddingsMock = () => {
  (generateEmbeddings as ReturnType<typeof vi.fn>).mockResolvedValue({
    status: "success",
    errors: [],
    collectionCount: 2,
  });
};

// ============================================================
// generateQuestionEmbeddings テスト
// ============================================================

describe("generateQuestionEmbeddings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupGenerateEmbeddingsMock();

    // SharpQuestion: 質問を返す（themeId を持つ）
    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      _id: 質問ID,
      themeId: テーマID,
    });

    // Theme: デフォルトEmbeddingモデルを返す
    (Theme.findById as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        _id: テーマID,
        embeddingModel: "openai/text-embedding-3-small",
      }),
    });

    // Problem: 課題リンクと課題データのデフォルト設定
    (QuestionLink.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      { linkedItemId: "課題ID001", linkedItemType: "problem" },
    ]);

    (Problem.find as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: "課題ID001",
          statement: "テスト課題の説明",
          embeddingGeneratedCollections: [],
        },
      ]),
    });

    (Solution.find as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue([]),
    });

    (Problem.updateMany as ReturnType<typeof vi.fn>).mockResolvedValue({
      modifiedCount: 1,
    });
    (Solution.updateMany as ReturnType<typeof vi.fn>).mockResolvedValue({
      modifiedCount: 0,
    });
  });

  test("Problem.findクエリにembeddingGeneratedCollectionsフィルタが使用されること", async () => {
    const { req, res } = createMockReqRes(
      { questionId: 質問ID },
      { itemType: "problem" }
    );

    await generateQuestionEmbeddings(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(Problem.find).toHaveBeenCalledWith(
      expect.objectContaining({
        embeddingGeneratedCollections: { $ne: デフォルトQuestionマーカー },
      })
    );
  });

  test("Solution.findクエリにもembeddingGeneratedCollectionsフィルタが使用されること（バグ修正）", async () => {
    // Solutionリンクが返るように設定（itemType: "solution" のとき QuestionLink.find は1回だけ呼ばれる）
    (QuestionLink.find as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      { linkedItemId: "解決策ID001", linkedItemType: "solution" },
    ]);

    (Solution.find as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: "解決策ID001",
          statement: "テスト解決策の説明",
          embeddingGeneratedCollections: [],
        },
      ]),
    });

    const { req, res } = createMockReqRes(
      { questionId: 質問ID },
      { itemType: "solution" }
    );

    await generateQuestionEmbeddings(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(Solution.find).toHaveBeenCalledWith(
      expect.objectContaining({
        embeddingGeneratedCollections: { $ne: デフォルトQuestionマーカー },
      })
    );
  });

  test("Problem.updateManyが$addToSetでコレクション名を追加すること", async () => {
    const { req, res } = createMockReqRes(
      { questionId: 質問ID },
      { itemType: "problem" }
    );

    await generateQuestionEmbeddings(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(Problem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ _id: { $in: ["課題ID001"] } }),
      {
        $addToSet: {
          embeddingGeneratedCollections: デフォルトQuestionマーカー,
        },
      }
    );
  });

  test("Solution.updateManyが$addToSetでコレクション名を追加すること", async () => {
    // itemType: "solution" のとき QuestionLink.find は1回だけ呼ばれる
    (QuestionLink.find as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      { linkedItemId: "解決策ID001", linkedItemType: "solution" },
    ]);

    (Solution.find as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: "解決策ID001",
          statement: "テスト解決策の説明",
          embeddingGeneratedCollections: [],
        },
      ]),
    });

    const { req, res } = createMockReqRes(
      { questionId: 質問ID },
      { itemType: "solution" }
    );

    await generateQuestionEmbeddings(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(Solution.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ _id: { $in: ["解決策ID001"] } }),
      {
        $addToSet: {
          embeddingGeneratedCollections: デフォルトQuestionマーカー,
        },
      }
    );
  });

  test("別モデルのコレクション名でフィルタが適用されること", async () => {
    // 別モデル（google/gemini-embedding-001）が設定されたテーマ
    (Theme.findById as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        _id: テーマID,
        embeddingModel: "google/gemini-embedding-001",
      }),
    });

    const { req, res } = createMockReqRes(
      { questionId: 質問ID },
      { itemType: "problem" }
    );

    await generateQuestionEmbeddings(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(Problem.find).toHaveBeenCalledWith(
      expect.objectContaining({
        embeddingGeneratedCollections: { $ne: 別モデルQuestionマーカー },
      })
    );
  });

  test("collectionAで生成済みのProblemがcollectionBでは取得対象になること", async () => {
    // collectionA（デフォルトモデル）で既に生成済みの課題
    (Problem.find as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: "課題ID001",
          statement: "別モデルでは未生成の課題",
          embeddingGeneratedCollections: [デフォルトコレクション名], // collectionAのみ生成済み
        },
      ]),
    });

    // collectionB（別モデル）で処理
    (Theme.findById as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        _id: テーマID,
        embeddingModel: "google/gemini-embedding-001",
      }),
    });

    const { req, res } = createMockReqRes(
      { questionId: 質問ID },
      { itemType: "problem" }
    );

    await generateQuestionEmbeddings(
      req as unknown as Request,
      res as unknown as Response
    );

    // collectionBのフィルタで課題が取得され、generateEmbeddingsが呼ばれること
    expect(generateEmbeddings).toHaveBeenCalled();
    expect(Problem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ _id: { $in: ["課題ID001"] } }),
      { $addToSet: { embeddingGeneratedCollections: 別モデルQuestionマーカー } }
    );
  });

  test("関連度 0.8 未満の紐付けと関連度のない紐付けの課題・解決策は、embedding の生成対象にしないこと（issue #263）", async () => {
    // 前提: 課題は関連度 0.9・0.5・なし、解決策は関連度 0.8・0.6 で、この論点に紐付いている
    const links: FakeQuestionLink[] = [
      ["strongProblemId", "problem", 0.9],
      ["weakProblemId", "problem", 0.5],
      ["unscoredProblemId", "problem", undefined],
      ["strongSolutionId", "solution", 0.8],
      ["weakSolutionId", "solution", 0.6],
    ].map(([linkedItemId, linkedItemType, relevanceScore]) => ({
      questionId: 質問ID,
      linkedItemId: linkedItemId as string,
      linkedItemType: linkedItemType as "problem" | "solution",
      linkType:
        linkedItemType === "problem" ? "prompts_question" : "answers_question",
      relevanceScore: relevanceScore as number | undefined,
    }));
    (QuestionLink.find as ReturnType<typeof vi.fn>).mockImplementation(
      (filter: Record<string, unknown>) =>
        fakeQuery(links.filter((link) => matchesLinkFilter(link, filter)))
    );
    // 課題・解決策は、_id の $in で絞って返す
    const itemFind =
      (statements: Record<string, string>) =>
      (filter: { _id: { $in: string[] } }) => ({
        lean: vi.fn().mockResolvedValue(
          filter._id.$in.map((id) => ({
            _id: id,
            statement: statements[id],
            embeddingGeneratedCollections: [],
          }))
        ),
      });
    (Problem.find as ReturnType<typeof vi.fn>).mockImplementation(
      itemFind({
        strongProblemId: "在宅勤務の通信費を自己負担にすると家計を圧迫します。",
        weakProblemId: "在宅勤務の日は同僚と雑談する機会が減ります。",
        unscoredProblemId: "在宅勤務の勤怠の記録方法が部署ごとに違います。",
      })
    );
    (Solution.find as ReturnType<typeof vi.fn>).mockImplementation(
      itemFind({
        strongSolutionId: "通信費は会社が一律で月額を補助します。",
        weakSolutionId: "共用の端末を数台だけ残して貸し出します。",
      })
    );
    const { req, res } = createMockReqRes({ questionId: 質問ID }, {});

    await generateQuestionEmbeddings(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(res.status).toHaveBeenCalledWith(200);
    const [items] = (generateEmbeddings as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(items.map((item: { id: string }) => item.id)).toEqual([
      "strongProblemId",
      "strongSolutionId",
    ]);
  });
});

// ============================================================
// generateThemeEmbeddings テスト
// ============================================================

describe("generateThemeEmbeddings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupGenerateEmbeddingsMock();

    // Theme: デフォルトEmbeddingモデルを返す
    (Theme.findById as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        _id: テーマID,
        embeddingModel: "openai/text-embedding-3-small",
      }),
    });

    // Problem: テーマに紐づく課題データ
    (Problem.find as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: "課題ID001",
          statement: "テスト課題の説明",
          themeId: テーマID,
          embeddingGeneratedCollections: [],
        },
      ]),
    });

    // Solution: テーマに紐づく解決策データ
    (Solution.find as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue([]),
    });

    (Problem.updateMany as ReturnType<typeof vi.fn>).mockResolvedValue({
      modifiedCount: 1,
    });
    (Solution.updateMany as ReturnType<typeof vi.fn>).mockResolvedValue({
      modifiedCount: 0,
    });
    (Theme.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue({});
  });

  test("OpenRouter 以外の接続先では、接続先から決めたモデルとコレクションで作ること（Issue #552）", async () => {
    // 前提: Azure OpenAI の接続先で、埋め込みのデプロイ名を登録している。テーマの選択（OpenRouter の ID）は使わない
    vi.mocked(resolveEmbeddingTarget).mockResolvedValueOnce({
      model: "embedding-deploy-01",
      collectionName: 接続先つきコレクション名,
    });
    const { req, res } = createMockReqRes(
      { themeId: テーマID },
      { itemType: "problem" }
    );

    await generateThemeEmbeddings(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(resolveEmbeddingTarget).toHaveBeenCalledWith(
      テーマID,
      "openai/text-embedding-3-small"
    );
    expect(generateEmbeddings).toHaveBeenCalledWith(
      expect.anything(),
      "embedding-deploy-01",
      接続先つきコレクション名
    );
  });

  test("Problem.updateManyが$addToSetでコレクション名を追加すること", async () => {
    const { req, res } = createMockReqRes(
      { themeId: テーマID },
      { itemType: "problem" }
    );

    await generateThemeEmbeddings(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(Problem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ _id: { $in: ["課題ID001"] } }),
      { $addToSet: { embeddingGeneratedCollections: デフォルトコレクション名 } }
    );
  });

  test("Solution.updateManyが$addToSetでコレクション名を追加すること", async () => {
    (Solution.find as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: "解決策ID001",
          statement: "テスト解決策の説明",
          themeId: テーマID,
          embeddingGeneratedCollections: [],
        },
      ]),
    });

    const { req, res } = createMockReqRes(
      { themeId: テーマID },
      { itemType: "solution" }
    );

    await generateThemeEmbeddings(
      req as unknown as Request,
      res as unknown as Response
    );

    expect(Solution.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ _id: { $in: ["解決策ID001"] } }),
      { $addToSet: { embeddingGeneratedCollections: デフォルトコレクション名 } }
    );
  });
});

// ============================================================
// 検索・クラスタリングのモデルの指定（Issue #552）
// ============================================================

describe("検索・クラスタリングで指定した埋め込みのモデル（Issue #552）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (Theme.findById as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue({ embeddingModel: null }),
    });
    (Problem.find as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue([]),
    });
    vi.mocked(generateTransientEmbedding).mockResolvedValue([0.1, 0.2]);
    vi.mocked(searchVectors).mockResolvedValue({ results: [] });
    vi.mocked(clusterVectors).mockResolvedValue({ clusters: [] });
    // 前提: OpenAI 互換の接続先で、埋め込みのモデル embedding-deploy-01 を登録している
    vi.mocked(resolveEmbeddingTarget).mockResolvedValue({
      model: "embedding-deploy-01",
      collectionName: 接続先つきコレクション名,
    });
  });

  test("検索: 接続先で登録したモデルの指定を受け付け、そのモデルとコレクションで探すこと", async () => {
    const req = {
      params: { themeId: テーマID },
      query: {
        queryText: "子育て支援の拡充",
        itemType: "problem",
        model: "embedding-deploy-01",
      },
    };
    const { res } = createMockReqRes();

    await searchTheme(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(resolveEmbeddingTarget).toHaveBeenCalledWith(
      テーマID,
      null,
      "embedding-deploy-01"
    );
    expect(generateTransientEmbedding).toHaveBeenCalledWith(
      "子育て支援の拡充",
      "embedding-deploy-01"
    );
    expect(searchVectors).toHaveBeenCalledWith(
      [0.1, 0.2],
      expect.anything(),
      10,
      接続先つきコレクション名
    );
  });

  test("検索: 接続先で使えないモデルの指定は、400 と理由で断ること", async () => {
    vi.mocked(resolveEmbeddingTarget).mockRejectedValueOnce(
      new EmbeddingModelNotAllowedError(
        "この接続先で使う埋め込みのモデルは embedding-deploy-01 です。"
      )
    );
    const req = {
      params: { themeId: テーマID },
      query: {
        queryText: "子育て支援の拡充",
        itemType: "problem",
        model: "openai/text-embedding-3-small",
      },
    };
    const { res } = createMockReqRes();

    await searchTheme(req as unknown as Request, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      message: "この接続先で使う埋め込みのモデルは embedding-deploy-01 です。",
    });
    expect(searchVectors).not.toHaveBeenCalled();
  });

  test("クラスタリング: 接続先で登録したモデルの指定を受け付け、そのコレクションで分けること", async () => {
    const { req, res } = createMockReqRes(
      { themeId: テーマID },
      { itemType: "problem", model: "embedding-deploy-01" }
    );

    await clusterTheme(req as unknown as Request, res as unknown as Response);

    expect(res.status).not.toHaveBeenCalledWith(400);
    expect(clusterVectors).toHaveBeenCalledWith(
      expect.anything(),
      "kmeans",
      { n_clusters: 5 },
      接続先つきコレクション名
    );
  });
});
