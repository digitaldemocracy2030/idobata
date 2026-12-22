import dotenv from "dotenv";
import OpenAI from "openai";

// dotenv is loaded in server.js, no need to load it again here.

dotenv.config({ override: true }); // Load environment variables from .env file

// LLM の送り先。既定は OpenRouter。OpenAI 互換の API（Azure OpenAI の v1 API、
// 組織の LLM ゲートウェイ、LiteLLM など）なら、LLM_BASE_URL と LLM_API_KEY で替えられる。
const DEFAULT_LLM_BASE_URL = "https://openrouter.ai/api/v1";

/**
 * 環境変数から、OpenAI クライアントに渡す送り先とキーを決める
 * @param {Record<string, string | undefined>} env - 環境変数（既定は process.env）
 * @returns {{ baseURL: string, apiKey: string | undefined }}
 */
function getLLMClientOptions(env = process.env) {
  return {
    baseURL: env.LLM_BASE_URL || DEFAULT_LLM_BASE_URL,
    apiKey: env.LLM_API_KEY || env.OPENROUTER_API_KEY,
  };
}

const clientOptions = getLLMClientOptions();
const openai = new OpenAI({
  baseURL: clientOptions.baseURL,
  apiKey: clientOptions.apiKey || "mock-api-key",
});

// Model IDs are configurable via environment variables so they can be swapped
// without code changes when a provider deprecates a model.
const DEFAULT_LLM_MODEL = process.env.LLM_MODEL || "google/gemini-3.8-flash";
const PRO_LLM_MODEL = process.env.LLM_PRO_MODEL || "google/gemini-3.8-flash";
const VISUAL_LLM_MODEL =
  process.env.LLM_VISUAL_MODEL || "google/gemini-3.8-flash";

/**
 * LLM の返した JSON を読む。長い出力で、末尾に余分な "}" が 1 つ付くことがあるので、
 * そのまま読めないときだけ、それを外して読み直す
 * @param {string} jsonString
 * @returns {Object}
 */
function parseLLMJson(jsonString) {
  try {
    return JSON.parse(jsonString);
  } catch (error) {
    const trimmed = jsonString.replace(/\}\s*$/, "");
    if (trimmed === jsonString) throw error;
    try {
      return JSON.parse(trimmed);
    } catch {
      throw error; // 元のエラーの方が原因が分かる
    }
  }
}

/**
 * Call an LLM model via an OpenAI-compatible API (OpenRouter by default, see LLM_BASE_URL)
 * @param {Array} messages - Array of message objects with role and content properties
 * @param {boolean} jsonOutput - Whether to request JSON output from the LLM
 * @param {string} model - The model ID to use (defaults to the LLM_MODEL env var)
 * @returns {string|Object} - Returns parsed JSON object if jsonOutput=true, otherwise string content
 */
async function callLLM(
  messages,
  jsonOutput = false,
  model = DEFAULT_LLM_MODEL
) {
  const options = {
    model: model,
    messages: messages,
  };
  if (jsonOutput) {
    options.response_format = { type: "json_object" };
    // Ensure the last message prompts for JSON output explicitly
    if (messages.length > 0 && messages[messages.length - 1].role === "user") {
      messages[messages.length - 1].content +=
        "\n\nPlease respond ONLY in JSON format.";
    }
  }

  console.log("Calling LLM with options:", JSON.stringify(options, null, 2)); // Log request details

  try {
    const completion = await openai.chat.completions.create(options);
    console.log("LLM Response:", JSON.stringify(completion, null, 2)); // Log full response
    const content = completion.choices[0].message?.content;

    if (!content) {
      console.error("LLM returned empty content.");
      throw new Error("LLM returned empty content.");
    }

    if (jsonOutput) {
      try {
        let jsonString = content;

        // First attempt: Check for ```json ... ``` blocks
        const jsonMatch = content.match(/```json\s*([\s\S]*?)\s*```/);
        if (jsonMatch) {
          jsonString = jsonMatch[1];
          console.log("Found JSON in ```json``` block");
        } else {
          // Second attempt: Check for general ``` ... ``` blocks
          const codeBlockMatch = content.match(/```\s*([\s\S]*?)\s*```/);
          if (codeBlockMatch) {
            jsonString = codeBlockMatch[1];
            console.log("Found JSON in general ``` code block");
          }
        }

        // Try to parse the extracted or raw content
        return parseLLMJson(jsonString);
      } catch (e) {
        console.error("Failed to parse LLM JSON response:", content, e);
        // Return the raw content if JSON parsing fails, maybe it's just text
        // Or throw a specific error if JSON is strictly required
        throw new Error(
          `LLM did not return valid JSON. Raw response: ${content}`
        );
      }
    }
    return content;
  } catch (error) {
    console.error(`Error calling LLM (${clientOptions.baseURL}):`, error);
    // Implement retry logic if needed
    throw error;
  }
}

// Simple test function
async function testLLM(model) {
  console.log("Testing LLM connection...");
  if (!getLLMClientOptions().apiKey) {
    console.error(
      "LLM_API_KEY or OPENROUTER_API_KEY not found in environment variables. Make sure .env is loaded correctly from the project root."
    );
    return;
  }
  try {
    const response = await callLLM(
      [{ role: "user", content: "Hello!" }],
      false,
      model
    );
    console.log(`LLM Test Response (${model || "default model"}):`);
    console.log(response);
    return response;
  } catch (error) {
    console.error("LLM Test Failed:", error);
    throw error;
  }
}

export {
  callLLM,
  getLLMClientOptions,
  DEFAULT_LLM_BASE_URL,
  testLLM,
  DEFAULT_LLM_MODEL,
  PRO_LLM_MODEL,
  VISUAL_LLM_MODEL,
};
