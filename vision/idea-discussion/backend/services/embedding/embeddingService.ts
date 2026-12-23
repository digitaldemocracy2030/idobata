/**
 * 埋め込みベクトルサービス
 *
 * 目的: python-service（FastAPI）と通信して埋め込みベクトルの生成・検索・クラスタリングを行う。
 * 注意: python-service が起動していない場合はエラーになる。Docker Compose で起動すること。
 */

import axios from "axios";
import dotenv from "dotenv";
import { DEFAULT_EMBEDDING_MODEL } from "../../constants/pipelineStages.js";
import {
  LlmApiKeyNotConfiguredError,
  getEmbeddingConnection,
} from "../llmConnectionService.js";
import type {
  ProblemCluster,
  ProblemCoordinate,
} from "../questionClustering.js";

dotenv.config();

const PYTHON_SERVICE_URL =
  process.env.PYTHON_SERVICE_URL || "http://python-service:8000";

/** python-service への共有 axios クライアント（タイムアウト 30 秒） */
const pythonServiceClient = axios.create({
  baseURL: PYTHON_SERVICE_URL,
  timeout: 30000,
});

/** python-service が /api/* に求める、共有の鍵のヘッダー（本家 PR #532） */
const SERVICE_KEY_HEADER = "x-service-key";

/** 埋め込みの接続先の URL と API キーを python-service に渡すヘッダー（Issue #552） */
const EMBEDDING_BASE_URL_HEADER = "X-Embedding-Base-URL";
const EMBEDDING_API_KEY_HEADER = "X-Embedding-API-Key";

// リクエストごとに、共有の鍵（x-service-key）と、埋め込みの接続先（URL と API キー）を付与する。
// python-service は送り先を環境変数で決めず、このヘッダーで受け取る（管理画面の設定をすぐ反映するため）
pythonServiceClient.interceptors.request.use(async (config) => {
  // 共有の鍵がないと python-service は必ず断るので、送る前に原因の分かるエラーで止める
  const serviceKey = process.env.PYTHON_SERVICE_API_KEY;
  if (!serviceKey) {
    throw new Error(
      "PYTHON_SERVICE_API_KEY が設定されていません。idea-backend と python-service に同じ値を設定してください"
    );
  }
  // config.headers が未定義の場合は初期化する（axios の型要件を満たすため）
  config.headers ??= {} as typeof config.headers;
  config.headers[SERVICE_KEY_HEADER] = serviceKey;
  try {
    const connection = await getEmbeddingConnection();
    config.headers[EMBEDDING_BASE_URL_HEADER] = connection.baseURL;
    config.headers[EMBEDDING_API_KEY_HEADER] = connection.apiKey;
  } catch (error) {
    // API キーが未登録なら、ヘッダーなしで送る。ベクトルの検索・クラスタリングはキーが要らず、
    // 埋め込みを作る API は python-service がキーの無いことを理由に断る
    if (!(error instanceof LlmApiKeyNotConfiguredError)) {
      // DB障害・復号失敗・SYSTEM_CONFIG_ENCRYPTION_KEY誤設定等の予期しないエラーは伝播させる
      throw error;
    }
  }
  return config;
});

/**
 * python-service の呼び出しが失敗したことを表すエラー（本家 PR #532 の積み直し）
 *
 * axios のエラーは、送ったヘッダー（x-service-key・X-Embedding-API-Key）を config と request に持つ。
 * 呼び出し元がエラーをそのままログに出すと鍵がログに残るので、状態コードと応答の本文だけを持つこのエラーにして投げ直す。
 * 注意: 元のエラーは cause にも付けない（Node はログに cause も出すため）。
 */
export class PythonServiceError extends Error {
  /** python-service が返した HTTP の状態コード。接続できなかったときは undefined */
  readonly status: number | undefined;
  /** python-service が返した応答の本文（400 のときは理由の detail を持つ） */
  readonly data: unknown;

  constructor(message: string, status: number | undefined, data: unknown) {
    super(message);
    this.name = "PythonServiceError";
    this.status = status;
    this.data = data;
  }
}

/** axios のエラーの応答から、状態コードと本文だけを取り出す */
const readResponse = (
  error: unknown
): { status: number | undefined; data: unknown } => {
  if (typeof error !== "object" || error === null || !("response" in error)) {
    return { status: undefined, data: undefined };
  }
  const { response } = error;
  if (typeof response !== "object" || response === null) {
    return { status: undefined, data: undefined };
  }
  const status =
    "status" in response && typeof response.status === "number"
      ? response.status
      : undefined;
  const data = "data" in response ? response.data : undefined;
  return { status, data };
};

/**
 * python-service の呼び出しのエラーを、鍵を含まない PythonServiceError にし、メッセージだけをログに出す
 * @param context - どの呼び出しで失敗したか（ログに出す）
 * @param error - axios が投げたエラー
 */
const toPythonServiceError = (
  context: string,
  error: unknown
): PythonServiceError => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("%s:", context, message);
  const { status, data } = readResponse(error);
  return new PythonServiceError(`${context}: ${message}`, status, data);
};

/** 埋め込み生成リクエストのアイテム型 */
interface EmbeddingItem {
  id: string;
  text: string;
  topicId: string;
  questionId?: string;
  itemType: string;
}

/** ベクトル検索フィルター型（topicId・itemType は必須） */
interface VectorFilter {
  topicId: string;
  questionId?: string;
  itemType: string;
}

/** クラスタリングパラメーター型 */
interface ClusteringParams {
  n_clusters?: number;
  [key: string]: unknown;
}

/** 埋め込み生成レスポンス型（python-service EmbeddingResponse と対応） */
interface EmbeddingGenerationResponse {
  status: string;
  generatedCount: number;
  collectionCount: number;
  errors: string[];
}

/** ベクトル検索の1件結果型 */
interface SearchResult {
  id: string;
  similarity: number;
}

/** ベクトル検索レスポンス型（python-service SearchResponse と対応） */
interface SearchResponse {
  results: SearchResult[];
}

/** クラスタリングのアイテム型（kmeans 結果） */
interface ClusterItem {
  id: string;
  cluster: number;
}

/** クラスタリングレスポンス型（python-service ClusteringResponse と対応） */
interface ClusteringResponse {
  clusters: ClusterItem[] | Record<string, unknown> | null;
}

/**
 * アイテムリストの埋め込みベクトルを生成する
 * @param items - 埋め込み対象アイテムのリスト
 * @param model - 使用するEmbeddingモデル
 * @param collectionName - 保存先 ChromaDB コレクション名
 * @returns python-service からのレスポンス
 */
async function generateEmbeddings(
  items: EmbeddingItem[],
  model: string,
  collectionName: string
): Promise<EmbeddingGenerationResponse> {
  try {
    const response =
      await pythonServiceClient.post<EmbeddingGenerationResponse>(
        "/api/embeddings/generate",
        { items, model, collectionName }
      );
    return response.data;
  } catch (error) {
    throw toPythonServiceError("Error calling Python embedding service", error);
  }
}

/**
 * テキストクエリの一時的な埋め込みベクトルを生成する
 * @param text - 埋め込み対象テキスト
 * @param model - 使用するEmbeddingモデル（省略時は DEFAULT_EMBEDDING_MODEL）
 * @returns 埋め込みベクトル配列
 */
async function generateTransientEmbedding(
  text: string,
  model = DEFAULT_EMBEDDING_MODEL
): Promise<number[]> {
  try {
    const response = await pythonServiceClient.post<{ embedding: number[] }>(
      "/api/embeddings/transient",
      { text, model }
    );
    return response.data.embedding;
  } catch (error) {
    throw toPythonServiceError("Error generating transient embedding", error);
  }
}

/**
 * クエリベクトルに類似したベクトルを検索する
 * @param queryVector - クエリ埋め込みベクトル
 * @param filter - フィルター条件（topicId、questionId、itemType）
 * @param k - 返す結果数
 * @param collectionName - 検索対象 ChromaDB コレクション名
 * @returns python-service からの検索結果
 */
async function searchVectors(
  queryVector: number[],
  filter: VectorFilter,
  k: number,
  collectionName: string
): Promise<SearchResponse> {
  try {
    const response = await pythonServiceClient.post<SearchResponse>(
      "/api/vectors/search",
      { queryVector, filter, k, collectionName }
    );
    return response.data;
  } catch (error) {
    throw toPythonServiceError("Error searching vectors", error);
  }
}

/**
 * フィルター条件に基づいてベクトルをクラスタリングする
 * @param filter - フィルター条件（topicId、questionId、itemType）
 * @param method - クラスタリング手法（'kmeans' または 'hierarchical'）
 * @param params - クラスタリングパラメーター
 * @param collectionName - 対象 ChromaDB コレクション名
 * @returns python-service からのクラスタリング結果
 */
async function clusterVectors(
  filter: VectorFilter,
  method: string,
  params: ClusteringParams,
  collectionName: string
): Promise<ClusteringResponse> {
  try {
    const response = await pythonServiceClient.post<ClusteringResponse>(
      "/api/vectors/cluster",
      { filter, method, params, collectionName }
    );
    return response.data;
  } catch (error) {
    throw toPythonServiceError("Error clustering vectors", error);
  }
}

/**
 * 重要論点のためのクラスタリングのタイムアウト（ミリ秒）
 *
 * 課題の埋め込みに加えて UMAP・KMeans を行うため、共有クライアントの既定（30 秒）より長くする。
 */
const CLUSTER_PROBLEMS_TIMEOUT_MS = 120000;

/** 重要論点のためのクラスタリングに渡す課題（と、クラスタに割り当てるだけの解決策） */
interface ProblemClusteringItem {
  id: string;
  text: string;
}

/** python-service が返す、重要論点のためのクラスタリングの結果 */
interface ProblemClusteringResponse {
  /** 件数から推奨式で決めたクラスタの個数 */
  nClusters: number;
  /** 使った乱数の種 */
  seed: number;
  /** クラスタごとの課題 ID と、割り当てた解決策の ID（どちらも重心に近い順） */
  clusters: ProblemCluster[];
  /** 散布図のための、意見ごとの2次元の座標（入力の順。issue #301） */
  coordinates: ProblemCoordinate[];
}

/**
 * 課題の文を、重要論点のためのクラスタに分ける（issue #277）
 *
 * @param items - 課題の ID と、埋め込む文（最初の1文）
 * @param model - 埋め込みモデル（OpenRouter 形式）
 * @param seed - 乱数の種。同じ種なら同じ分け方になる
 * @param assignItems - クラスタ分けには加えず、最も近いクラスタに割り当てるだけの文（解決策の最初の1文）
 * @returns クラスタの個数・種・クラスタごとの課題 ID と割り当てた解決策の ID・意見ごとの座標
 * @throws python-service が失敗した場合。応答のクラスタに assignedIds が無い場合（解決策の割り当てに
 *         対応する前の python-service。割り当てが無いまま立場を判定すると、課題だけで判定してしまうため）
 * 注意: python-service は文をその場で埋め込み、ChromaDB には保存しない。
 *       課題が少なすぎる場合、python-service は 400 を返し、この関数は例外を投げる。
 */
async function clusterProblems(
  items: ProblemClusteringItem[],
  model: string,
  seed: number,
  assignItems: ProblemClusteringItem[]
): Promise<ProblemClusteringResponse> {
  try {
    const response = await pythonServiceClient.post<ProblemClusteringResponse>(
      "/api/questions/cluster",
      { items, assignItems, model, seed },
      { timeout: CLUSTER_PROBLEMS_TIMEOUT_MS }
    );
    const clusters: unknown[] = response.data.clusters;
    if (
      !clusters.every(
        (cluster) =>
          typeof cluster === "object" &&
          cluster !== null &&
          "assignedIds" in cluster &&
          Array.isArray(cluster.assignedIds)
      )
    ) {
      throw new Error(
        "python-service の応答のクラスタに assignedIds がありません（解決策の割り当てに対応する前の python-service の可能性があります）"
      );
    }
    return response.data;
  } catch (error) {
    throw toPythonServiceError(
      "Error clustering problems for questions",
      error
    );
  }
}

export {
  CLUSTER_PROBLEMS_TIMEOUT_MS,
  generateEmbeddings,
  generateTransientEmbedding,
  searchVectors,
  clusterVectors,
  clusterProblems,
};
