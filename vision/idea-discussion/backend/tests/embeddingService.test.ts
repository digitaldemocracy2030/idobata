import { inspect } from "node:util";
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

// 埋め込みの接続先をモックしてDBアクセスなしにテストする（エラーの型は本物を使う）
vi.mock("../services/llmConnectionService.js", async (importOriginal) => ({
  LlmApiKeyNotConfiguredError: (
    await importOriginal<typeof import("../services/llmConnectionService.js")>()
  ).LlmApiKeyNotConfiguredError,
  getEmbeddingConnection: vi.fn(),
}));

import axios from "axios";
import {
  CLUSTER_PROBLEMS_TIMEOUT_MS,
  PythonServiceError,
  clusterProblems,
  clusterVectors,
  generateEmbeddings,
  generateTransientEmbedding,
  searchVectors,
} from "../services/embedding/embeddingService.js";
import {
  LlmApiKeyNotConfiguredError,
  getEmbeddingConnection,
} from "../services/llmConnectionService.js";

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

  beforeEach(() => {
    // 既定は、OpenRouter のキーを登録している状態
    vi.mocked(getEmbeddingConnection).mockResolvedValue({
      kind: "openrouter",
      baseURL: "https://openrouter.ai/api/v1",
      apiKey: "sk-or-test-key",
    });
  });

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

  test("埋め込みの接続先の URL と API キーをヘッダーで渡すこと（Issue #552）", async () => {
    // 前提: python-service は送り先を環境変数で決めず、呼び出しごとに受け取る
    process.env.PYTHON_SERVICE_API_KEY = "shared-key-backend-python";
    vi.mocked(getEmbeddingConnection).mockResolvedValue({
      kind: "openai-compatible",
      baseURL: "https://api.openai.com/v1",
      apiKey: "sk-openai-embedding-key",
    });
    if (!requestInterceptor) throw new Error("interceptor が登録されていない");

    const config = await requestInterceptor({ headers: {} } as never);

    expect(config.headers["X-Embedding-Base-URL"]).toBe(
      "https://api.openai.com/v1"
    );
    expect(config.headers["X-Embedding-API-Key"]).toBe(
      "sk-openai-embedding-key"
    );
  });

  test("埋め込みの API キーが登録されていなければ、接続先のヘッダーを付けずに送ること", async () => {
    // 前提: ベクトルの検索・クラスタリングは埋め込みを作らないので、キーが無くても使える。
    //       埋め込みを作る API は、python-service がキーの無いことを理由に断る
    process.env.PYTHON_SERVICE_API_KEY = "shared-key-backend-python";
    vi.mocked(getEmbeddingConnection).mockRejectedValue(
      new LlmApiKeyNotConfiguredError("埋め込み")
    );
    if (!requestInterceptor) throw new Error("interceptor が登録されていない");

    const config = await requestInterceptor({ headers: {} } as never);

    expect(config.headers["x-service-key"]).toBe("shared-key-backend-python");
    expect(config.headers).not.toHaveProperty("X-Embedding-API-Key");
  });

  test("設定を読めない（DB の障害など）ときは、送らずにエラーにすること", async () => {
    process.env.PYTHON_SERVICE_API_KEY = "shared-key-backend-python";
    vi.mocked(getEmbeddingConnection).mockRejectedValue(
      new Error("SYSTEM_CONFIG_ENCRYPTION_KEY が設定されていません")
    );
    if (!requestInterceptor) throw new Error("interceptor が登録されていない");

    await expect(requestInterceptor({ headers: {} } as never)).rejects.toThrow(
      "SYSTEM_CONFIG_ENCRYPTION_KEY"
    );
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

/**
 * python-service のエラーに、送ったヘッダーの鍵を残さない（本家 PR #532 の積み直し）
 *
 * 前提: axios のエラーは、送ったヘッダー（x-service-key・X-Embedding-API-Key）を config と request に持つ。
 *       呼び出し元がエラーをそのままログに出すと、鍵がログに残る。
 * 検証: 投げ直すエラーは PythonServiceError で、状態コードと応答の本文だけを持ち、鍵の値を含まないこと。
 */
describe("python-service のエラー", () => {
  /** axios が投げるエラーの形（送ったヘッダーを config と request に持つ） */
  const axiosLikeError = (response?: { status: number; data: unknown }) =>
    Object.assign(new Error("Request failed with status code 400"), {
      isAxiosError: true,
      config: {
        headers: {
          "x-service-key": "共有の鍵-漏れてはいけない",
          "X-Embedding-API-Key": "sk-or-漏れてはいけない",
        },
      },
      request: {
        _header:
          "x-service-key: 共有の鍵-漏れてはいけない\r\nX-Embedding-API-Key: sk-or-漏れてはいけない\r\n",
      },
      response,
    });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("python-service が理由を添えて断ったときは、状態コードと理由だけを持つエラーにする", async () => {
    mockPost.mockRejectedValue(
      axiosLikeError({
        status: 400,
        data: {
          detail: "課題が4件未満のため、クラスタに分けられません（3件）",
        },
      })
    );

    const error = await clusterVectors(
      { topicId: "topic-1", itemType: "problem" },
      "kmeans",
      { n_clusters: 3 },
      "abc123_openai_text-embedding-3-small"
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PythonServiceError);
    expect((error as PythonServiceError).status).toBe(400);
    expect((error as PythonServiceError).data).toEqual({
      detail: "課題が4件未満のため、クラスタに分けられません（3件）",
    });
    expect(inspect(error, { depth: 10 })).not.toContain("漏れてはいけない");
  });

  test("接続できなかったときは、状態コードの無いエラーにし、鍵を含めない", async () => {
    mockPost.mockRejectedValue(axiosLikeError());

    const error = await generateTransientEmbedding("駅前の広場").catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(PythonServiceError);
    expect((error as PythonServiceError).status).toBeUndefined();
    expect(inspect(error, { depth: 10 })).not.toContain("漏れてはいけない");
  });

  test("ログにも鍵を出さない", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockPost.mockRejectedValue(axiosLikeError({ status: 500, data: {} }));

    await searchVectors(
      [0.1],
      { topicId: "topic-1", itemType: "problem" },
      10,
      "abc123_openai_text-embedding-3-small"
    ).catch(() => undefined);

    expect(inspect(logged.mock.calls, { depth: 10 })).not.toContain(
      "漏れてはいけない"
    );
  });
});
