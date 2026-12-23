/**
 * embeddingService のユニットテスト
 *
 * 目的: generateEmbeddings・generateTransientEmbedding の model パラメータが
 *       python-service へのリクエストボディに含まれることを検証する。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_EMBEDDING_MODEL } from "../constants/pipelineStages.js";

// axios モック（interceptors.request.useを含む）
vi.mock("axios", () => ({
  default: {
    create: vi.fn().mockReturnValue({
      post: vi.fn(),
      interceptors: {
        request: { use: vi.fn() },
      },
    }),
  },
}));

vi.mock("dotenv", () => ({
  default: { config: vi.fn() },
  config: vi.fn(),
}));

// apiKeyServiceをモックしてDBアクセスなしにテストする
vi.mock("../services/apiKeyService.js", () => ({
  getOpenRouterApiKey: vi.fn().mockResolvedValue("sk-or-test-key"),
}));

import axios from "axios";
import {
  CLUSTER_PROBLEMS_TIMEOUT_MS,
  clusterProblems,
  clusterVectors,
  generateEmbeddings,
  generateTransientEmbedding,
  searchVectors,
} from "../services/embedding/embeddingService.js";

const mockPost = vi.mocked(axios.create({} as never).post);

describe("generateEmbeddings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPost.mockResolvedValue({
      data: { status: "success", generatedCount: 1, errors: [] },
    });
  });

  test("modelパラメータをリクエストボディに含めること", async () => {
    const items = [
      {
        id: "test-id",
        text: "テストテキスト",
        topicId: "topic-1",
        itemType: "problem",
      },
    ];
    await generateEmbeddings(items, "google/gemini-embedding-001", "col_name");

    expect(mockPost).toHaveBeenCalledWith(
      "/api/embeddings/generate",
      expect.objectContaining({ model: "google/gemini-embedding-001" })
    );
  });

  test("modelパラメータが省略された場合はデフォルトモデルを使用すること", async () => {
    const items = [
      {
        id: "test-id",
        text: "テストテキスト",
        topicId: "topic-1",
        itemType: "problem",
      },
    ];
    await generateEmbeddings(items, DEFAULT_EMBEDDING_MODEL, "test_collection");

    expect(mockPost).toHaveBeenCalledWith(
      "/api/embeddings/generate",
      expect.objectContaining({ model: DEFAULT_EMBEDDING_MODEL })
    );
  });

  test("collectionNameパラメータをリクエストボディに含めること", async () => {
    const items = [
      {
        id: "test-id",
        text: "テストテキスト",
        topicId: "topic-1",
        itemType: "problem",
      },
    ];
    await generateEmbeddings(
      items,
      DEFAULT_EMBEDDING_MODEL,
      "abc123_openai_text-embedding-3-small"
    );

    expect(mockPost).toHaveBeenCalledWith(
      "/api/embeddings/generate",
      expect.objectContaining({
        collectionName: "abc123_openai_text-embedding-3-small",
      })
    );
  });
});

describe("searchVectors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPost.mockResolvedValue({
      data: { results: [] },
    });
  });

  test("collectionNameパラメータをリクエストボディに含めること", async () => {
    await searchVectors(
      [0.1, 0.2],
      { topicId: "topic-1", itemType: "problem" },
      10,
      "abc123_openai_text-embedding-3-small"
    );

    expect(mockPost).toHaveBeenCalledWith(
      "/api/vectors/search",
      expect.objectContaining({
        collectionName: "abc123_openai_text-embedding-3-small",
      })
    );
  });
});

describe("clusterVectors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPost.mockResolvedValue({
      data: { clusters: [] },
    });
  });

  test("collectionNameパラメータをリクエストボディに含めること", async () => {
    await clusterVectors(
      { topicId: "topic-1", itemType: "problem" },
      "kmeans",
      { n_clusters: 3 },
      "abc123_openai_text-embedding-3-small"
    );

    expect(mockPost).toHaveBeenCalledWith(
      "/api/vectors/cluster",
      expect.objectContaining({
        collectionName: "abc123_openai_text-embedding-3-small",
      })
    );
  });
});

describe("clusterProblems", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPost.mockResolvedValue({
      data: { nClusters: 2, seed: 0, clusters: [] },
    });
  });

  test("課題の文・割り当てる解決策の文・埋め込みモデル・乱数の種を送り、クラスタリングの分だけ長いタイムアウトを指定する（issue #277）", async () => {
    const items = [
      { id: "problem-1", text: "バスの本数が少ない。" },
      { id: "problem-2", text: "運賃が高い。" },
    ];
    const assignItems = [{ id: "solution-1", text: "夜の便を増やす。" }];

    const result = await clusterProblems(
      items,
      "openai/text-embedding-3-small",
      0,
      assignItems
    );

    expect(mockPost).toHaveBeenCalledWith(
      "/api/questions/cluster",
      { items, assignItems, model: "openai/text-embedding-3-small", seed: 0 },
      { timeout: CLUSTER_PROBLEMS_TIMEOUT_MS }
    );
    // 既定の30秒より長い
    expect(CLUSTER_PROBLEMS_TIMEOUT_MS).toBeGreaterThan(30000);
    expect(result).toEqual({ nClusters: 2, seed: 0, clusters: [] });
  });

  test("python-service の応答のクラスタに assignedIds が無ければ（python-service が古い）、例外を投げる", async () => {
    // 前提: 解決策の割り当てに対応する前の python-service は、assignedIds を返さない
    mockPost.mockResolvedValue({
      data: {
        nClusters: 2,
        seed: 0,
        clusters: [{ label: 0, memberIds: ["problem-1"] }],
        coordinates: [],
      },
    });

    await expect(
      clusterProblems(
        [{ id: "problem-1", text: "バスの本数が少ない。" }],
        "openai/text-embedding-3-small",
        0,
        []
      )
    ).rejects.toThrow();
  });
});

describe("generateTransientEmbedding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPost.mockResolvedValue({
      data: { embedding: [0.1, 0.2, 0.3] },
    });
  });

  test("modelパラメータをリクエストボディに含めること", async () => {
    await generateTransientEmbedding(
      "テストテキスト",
      "google/gemini-embedding-001"
    );

    expect(mockPost).toHaveBeenCalledWith(
      "/api/embeddings/transient",
      expect.objectContaining({ model: "google/gemini-embedding-001" })
    );
  });

  test("modelパラメータが省略された場合はデフォルトモデルを使用すること", async () => {
    await generateTransientEmbedding("テストテキスト");

    expect(mockPost).toHaveBeenCalledWith(
      "/api/embeddings/transient",
      expect.objectContaining({ model: DEFAULT_EMBEDDING_MODEL })
    );
  });
});

/**
 * python-service の共有の鍵（本家 PR #532 の積み直し）
 *
 * 前提: python-service は /api/* に、PYTHON_SERVICE_API_KEY と同じ値の x-service-key ヘッダーを求める。
 * 検証: idea-backend からのリクエストに、環境変数の鍵が付くこと。鍵が設定されていなければ、
 *       python-service に送る前に、原因の分かるエラーで止まること。
 */
describe("python-service の共有の鍵", () => {
  // モジュールの読み込み時に登録されたリクエストの interceptor（beforeEach の clearAllMocks より前に取る）
  const requestInterceptor = vi.mocked(
    axios.create({} as never).interceptors.request.use
  ).mock.calls[0]?.[0];
  const originalServiceKey = process.env.PYTHON_SERVICE_API_KEY;

  afterEach(() => {
    if (originalServiceKey === undefined) {
      // biome-ignore lint/performance/noDelete: 環境変数を未設定に戻すには delete が要る
      delete process.env.PYTHON_SERVICE_API_KEY;
    } else {
      process.env.PYTHON_SERVICE_API_KEY = originalServiceKey;
    }
  });

  test("環境変数の鍵を x-service-key ヘッダーに付けること", async () => {
    process.env.PYTHON_SERVICE_API_KEY = "共有の鍵-backend-python";
    if (!requestInterceptor) throw new Error("interceptor が登録されていない");

    const config = await requestInterceptor({ headers: {} } as never);

    expect(config.headers["x-service-key"]).toBe("共有の鍵-backend-python");
  });

  test("鍵が設定されていない場合は、送る前にエラーで止まること", async () => {
    // biome-ignore lint/performance/noDelete: 環境変数を未設定にするには delete が要る
    delete process.env.PYTHON_SERVICE_API_KEY;
    if (!requestInterceptor) throw new Error("interceptor が登録されていない");

    await expect(requestInterceptor({ headers: {} } as never)).rejects.toThrow(
      "PYTHON_SERVICE_API_KEY"
    );
  });
});
