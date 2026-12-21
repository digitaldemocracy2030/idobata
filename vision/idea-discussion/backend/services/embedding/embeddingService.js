import axios from "axios";
import dotenv from "dotenv";

dotenv.config();

const PYTHON_SERVICE_URL =
  process.env.PYTHON_SERVICE_URL || "http://python-service:8000";

/**
 * python-service は /api/* に共有の鍵を求める。
 * idea-backend と python-service に同じ PYTHON_SERVICE_API_KEY を設定する。
 * @returns {{ headers: Record<string, string> }}
 */
function serviceRequestConfig() {
  const key = process.env.PYTHON_SERVICE_API_KEY;
  if (!key) {
    console.error(
      "PYTHON_SERVICE_API_KEY is not set. python-service will reject this request."
    );
    return { headers: {} };
  }
  return { headers: { "x-service-key": key } };
}

/**
 * axios のエラーは送ったヘッダー（鍵）を含むので、そのままログに出したり投げ直したりしない。
 * 状態コードとメッセージだけを持つエラーにして返す。
 * @param {string} context
 * @param {unknown} error
 * @returns {Error}
 */
function toServiceError(context, error) {
  const status = axios.isAxiosError(error) ? error.response?.status : undefined;
  const detail =
    status !== undefined
      ? `python-service responded with status ${status}`
      : error instanceof Error
        ? error.message
        : String(error);
  const message = `${context}: ${detail}`;
  console.error(message);
  return new Error(message);
}

/**
 * Generate embeddings for a list of items
 * @param {Array} items - List of items with id, text, topicId, questionId, and itemType
 * @returns {Promise} - Response from the Python service
 */
async function generateEmbeddings(items) {
  try {
    const response = await axios.post(
      `${PYTHON_SERVICE_URL}/api/embeddings/generate`,
      {
        items,
      },
      serviceRequestConfig()
    );
    return response.data;
  } catch (error) {
    throw toServiceError("Error calling Python embedding service", error);
  }
}

/**
 * Generate a transient embedding for a text query
 * @param {string} text - Text to generate embedding for
 * @returns {Promise<Array>} - Embedding vector
 */
async function generateTransientEmbedding(text) {
  try {
    const response = await axios.post(
      `${PYTHON_SERVICE_URL}/api/embeddings/transient`,
      {
        text,
      },
      serviceRequestConfig()
    );
    return response.data.embedding;
  } catch (error) {
    throw toServiceError("Error generating transient embedding", error);
  }
}

/**
 * Search for vectors similar to the query vector
 * @param {Array} queryVector - Query embedding vector
 * @param {Object} filter - Filter criteria (topicId, questionId, itemType)
 * @param {number} k - Number of results to return
 * @returns {Promise} - Search results from the Python service
 */
async function searchVectors(queryVector, filter, k = 10) {
  try {
    const response = await axios.post(
      `${PYTHON_SERVICE_URL}/api/vectors/search`,
      {
        queryVector,
        filter,
        k,
      },
      serviceRequestConfig()
    );
    return response.data;
  } catch (error) {
    throw toServiceError("Error searching vectors", error);
  }
}

/**
 * Cluster vectors based on the filter criteria
 * @param {Object} filter - Filter criteria (topicId, questionId, itemType)
 * @param {string} method - Clustering method ('kmeans' or 'hierarchical')
 * @param {Object} params - Clustering parameters
 * @returns {Promise} - Clustering results from the Python service
 */
async function clusterVectors(
  filter,
  method = "kmeans",
  params = { n_clusters: 3 }
) {
  try {
    const response = await axios.post(
      `${PYTHON_SERVICE_URL}/api/vectors/cluster`,
      {
        filter,
        method,
        params,
      },
      serviceRequestConfig()
    );
    return response.data;
  } catch (error) {
    throw toServiceError("Error clustering vectors", error);
  }
}

export {
  generateEmbeddings,
  generateTransientEmbedding,
  searchVectors,
  clusterVectors,
};
