/**
 * LLM サービス
 *
 * 目的: 管理画面で選んだ接続先（OpenRouter・OpenAI 互換・Azure OpenAI。Issue #552）の LLM を呼び出す共通関数を提供する。
 *       JSON 出力モードをサポートし、コードブロック内の JSON も自動パースする。
 * 注意: dotenv は server.ts で読み込まれるため、ここでの再読み込みは上書き用。
 *       接続先（URL・API キー）は呼び出しのたびに llmConnectionService から取る（設定の変更をすぐ反映するため）。
 *       モジュールレベルでの固定クライアントは使用しない。
 *       OpenRouter 独自の provider の指定は、OpenRouter のときだけ送る（OpenAI の API などは知らない引数を断るため）。
 */

import dotenv from "dotenv";
import OpenAI from "openai";
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
  ChatCompletionTool,
} from "openai/resources/chat/completions.js";
import {
  contentForLog,
  isLlmContentLogEnabled,
} from "../utils/llmContentLog.js";
import {
  type LlmConnection,
  getLlmConnection,
} from "./llmConnectionService.js";
import {
  LlmCreditLimitExceededError,
  isCreditLimitError,
} from "./llmErrors.js";

// dotenv is loaded in server.js, no need to load it again here.

dotenv.config({ override: true }); // Load environment variables from .env file

/** LLM へ渡すメッセージの型 */
export interface LLMMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

/** LLM に従わせる出力の JSON Schema */
export interface LLMJsonSchema {
  /** スキーマの名前（英数字・アンダースコア・ハイフン） */
  name: string;
  /** JSON Schema 本体 */
  schema: Record<string, unknown>;
}

/** callLLM の追加の指定 */
export interface LLMCallOptions {
  /** 何のための呼び出しか（処理の ID）。使ったトークン数のログに出す */
  purpose?: string;
  /** 指定すると、このスキーマに従う出力（structured output）を要求する */
  jsonSchema?: LLMJsonSchema;
}

/**
 * OpenRouter に送るチャット補完のリクエスト
 *
 * provider は OpenRouter 独自のフィールドで、OpenAI SDK の型にはないため加えている。
 */
type OpenRouterChatCompletionParams = ChatCompletionCreateParamsNonStreaming & {
  provider?: { require_parameters: boolean };
};

/**
 * 指定した引数（スキーマ・ツール）に対応するプロバイダーだけに送る指定
 * OpenRouter 独自のフィールドなので、OpenRouter のときだけ付ける。
 */
const requireParametersParam = (
  connection: LlmConnection
): Pick<OpenRouterChatCompletionParams, "provider"> =>
  connection.kind === "openrouter"
    ? { provider: { require_parameters: true } }
    : {};

/**
 * 使ったトークン数・かかった時間・終わり方を、1 回の呼び出しにつき 1 行の JSON でログに出す
 *
 * 目的: どの処理がトークンを多く使っているかと、応答が空・途中で切れた原因（finishReason が length など）を、
 *       本文を出さずにログで調べられるようにする。
 * 注意: 送った内容と応答の本文は含めない。接続先が返さなかった値は null にする（推定値で埋めない）。
 */
const logTokenUsage = (
  purpose: string | undefined,
  model: string,
  completion: ChatCompletion,
  startedAt: number
): void => {
  const { usage } = completion;
  console.log(
    `[LLM usage] ${JSON.stringify({
      purpose: purpose ?? null,
      model,
      promptTokens: usage?.prompt_tokens ?? null,
      cachedTokens: usage?.prompt_tokens_details?.cached_tokens ?? null,
      completionTokens: usage?.completion_tokens ?? null,
      finishReason: completion.choices[0]?.finish_reason ?? null,
      durationMs: Date.now() - startedAt,
    })}`
  );
};

/** 接続先の OpenAI SDK のクライアントを作る */
const createClient = (connection: LlmConnection): OpenAI =>
  new OpenAI({ baseURL: connection.baseURL, apiKey: connection.apiKey });

/**
 * 出力形式に関するリクエストのフィールドを組み立てる
 *
 * - jsonSchema あり: スキーマに厳密に従う出力を要求し、スキーマ指定に対応するプロバイダーだけに送る
 * - JSON 出力のみ: JSON オブジェクトの出力を要求する
 * - どちらもなし: 何も加えない（テキスト出力）
 */
const outputFormatParams = (
  useJsonOutput: boolean,
  jsonSchema: LLMJsonSchema | undefined,
  connection: LlmConnection
): Partial<OpenRouterChatCompletionParams> => {
  if (jsonSchema) {
    return {
      response_format: {
        type: "json_schema",
        json_schema: {
          name: jsonSchema.name,
          strict: true,
          schema: jsonSchema.schema,
        },
      },
      ...requireParametersParam(connection),
    };
  }
  return useJsonOutput ? { response_format: { type: "json_object" } } : {};
};

/**
 * システム設定の接続先（OpenRouter・OpenAI 互換・Azure OpenAI）で LLM を呼び出す
 * @param messages - メッセージオブジェクトの配列（role と content を持つ）
 * @param jsonOutput - JSON 出力を要求するかどうか
 * @param model - 使用するモデル ID（デフォルト: google/gemini-3.1-flash-lite）
 * @param options - jsonSchema を渡すと、そのスキーマに従う出力（structured output）を要求する。purpose はログに出す処理の ID
 * @returns jsonOutput=true の場合はパース済みオブジェクト、それ以外は文字列
 * @throws jsonSchema を渡したのに jsonOutput が false の場合（LLM は呼ばない）
 * 注意: 接続先が OpenRouter のとき、jsonSchema を渡すと、スキーマ指定に対応するプロバイダーだけに送る
 *       （require_parameters）。対応しないプロバイダーに回ると、スキーマが黙って無視されるため。
 *       対応するプロバイダーがないモデルでは、OpenRouter がエラーを返す。
 *       ほかの接続先には require_parameters を送らない（OpenRouter だけの指定で、知らない引数として断られるため）。
 *       スキーマの守られ方はプロバイダーによって異なるため、呼び出し元は応答を検証すること。
 */
/**
 * コードブロックの中身を取り出す
 *
 * 注意: 正規表現（\s* と [\s\S]*? の組）で書くと、空白が長く続いて閉じていない応答で
 *       処理が終わらなくなり、その間サーバー全体が止まる。文字列の検索だけで書くこと。
 * @param content - LLM の応答
 * @param opening - コードブロックの始まり（"```json" か "```"）
 * @returns 最初のブロックの中身（前後の空白を除く）。ブロックがない・閉じていないときは null
 */
function extractFencedBlock(content: string, opening: string): string | null {
  const openingIndex = content.indexOf(opening);
  if (openingIndex === -1) return null;
  const start = openingIndex + opening.length;
  const end = content.indexOf("```", start);
  return end === -1 ? null : content.slice(start, end).trim();
}

/**
 * LLM の返した JSON を読む（本家 PR #541 の積み直し）。
 * 長い出力で、末尾に余分な "}" が 1 つ付くことがあるので、そのまま読めないときだけ、
 * それを外して読み直す。
 * @param jsonString - LLM が返した JSON の文字列
 * @returns 読んだ値
 * @throws 余分な "}" を外しても読めないとき（元の JSON.parse のエラーを投げる。原因が分かるため）
 */
function parseLLMJson(jsonString: string): string | object {
  try {
    return JSON.parse(jsonString);
  } catch (error) {
    const trimmed = jsonString.replace(/\}\s*$/, "");
    if (trimmed === jsonString) throw error;
    try {
      return JSON.parse(trimmed);
    } catch {
      throw error;
    }
  }
}

async function callLLM(
  messages: LLMMessage[],
  jsonOutput = false,
  model = "google/gemini-3.1-flash-lite",
  options: LLMCallOptions = {}
): Promise<string | object> {
  const useJsonOutput = jsonOutput;
  const { jsonSchema } = options;
  if (jsonSchema && !useJsonOutput) {
    throw new Error(
      "jsonSchema を指定する場合は、jsonOutput を true にしてください。"
    );
  }
  if (useJsonOutput) {
    // Ensure the last message prompts for JSON output explicitly
    if (messages.length > 0 && messages[messages.length - 1].role === "user") {
      messages[messages.length - 1].content +=
        "\n\nPlease respond ONLY in JSON format.";
    }
  }

  // 接続先（URL・API キー）は呼び出しのたびに取る（管理画面での変更をすぐ反映するため）
  const connection = await getLlmConnection();
  const requestParams: OpenRouterChatCompletionParams = {
    model,
    messages: messages as ChatCompletionMessageParam[],
    ...outputFormatParams(useJsonOutput, jsonSchema, connection),
  };
  if (isLlmContentLogEnabled()) {
    console.log(
      "Calling LLM with options:",
      JSON.stringify(requestParams, null, 2)
    );
  }

  const openai = createClient(connection);

  try {
    const startedAt = Date.now();
    const completion = await openai.chat.completions.create(requestParams);
    logTokenUsage(options.purpose, model, completion, startedAt);
    if (isLlmContentLogEnabled()) {
      console.log("LLM Response:", JSON.stringify(completion, null, 2));
    }
    const content = completion.choices[0].message?.content;

    if (!content) {
      console.error("LLM returned empty content.");
      throw new Error("LLM returned empty content.");
    }

    if (jsonOutput) {
      try {
        // ```json ... ``` 、なければ ``` ... ``` の中身を読む。どちらもなければ応答全体を読む
        return parseLLMJson(
          extractFencedBlock(content, "```json") ??
            extractFencedBlock(content, "```") ??
            content
        );
      } catch (e) {
        // JSON.parse のエラーの文には、応答の一部が入ることがある
        console.error(
          "Failed to parse LLM JSON response (%d characters):",
          content.length,
          contentForLog(content),
          contentForLog(e)
        );
        throw new Error("LLM did not return valid JSON.");
      }
    }
    return content;
  } catch (error) {
    console.error("Error calling LLM:", error);
    // 利用上限への到達は、呼び出し元が利用者向けの案内に切り替えられるよう専用のエラーにする
    if (isCreditLimitError(error)) {
      throw new LlmCreditLimitExceededError({ cause: error });
    }
    throw error;
  }
}

/** LLM に持たせるツール（関数）の定義（issue #273） */
export interface LLMTool {
  /** ツールの名前（英数字・アンダースコア・ハイフン） */
  name: string;
  /** AI がツールを使うかを判断するための説明 */
  description: string;
  /** 引数の JSON Schema */
  parameters: Record<string, unknown>;
}

/** callLLMWithTools の指定 */
export interface LLMToolCallOptions {
  /** 何のための呼び出しか（処理の ID）。使ったトークン数のログに出す */
  purpose?: string;
  tools: LLMTool[];
  /**
   * ツールを実行し、AI に返す結果の文を返す
   *
   * 注意: args は AI が作った値で、形は検証していない。実行する側が検証すること。
   *       引数の誤りは例外にせず、誤りを説明する文を返すこと（AI が引数を直せるようにするため）
   */
  executeTool: (name: string, args: unknown) => string | Promise<string>;
  /** ツールを使う往復の最大回数。超えたら、ツールを使わずに応答させる */
  maxToolRounds: number;
}

/**
 * AI が送ったツールの呼び出しを実行し、AI に返すツールの結果のメッセージを作る
 *
 * 注意: 引数を JSON として読めないときは、実行せずにその旨を結果として返す（AI が引数を直せるようにするため）
 */
const runToolCall = async (
  toolCall: ChatCompletionMessageToolCall,
  executeTool: LLMToolCallOptions["executeTool"]
): Promise<ChatCompletionMessageParam> => {
  let args: unknown;
  try {
    args = JSON.parse(toolCall.function.arguments);
  } catch {
    return {
      role: "tool",
      tool_call_id: toolCall.id,
      content:
        "ツールの引数を JSON として読めませんでした。正しい JSON で呼び直してください。",
    };
  }
  return {
    role: "tool",
    tool_call_id: toolCall.id,
    content: await executeTool(toolCall.function.name, args),
  };
};

/**
 * ツールを持たせて LLM を呼び出し、最終的な応答の文を返す（issue #273）
 *
 * 仕様: - AI がツールを呼んだら実行し、AI の発言とツールの結果を会話に足して呼び直す
 *       - ツールを使う往復が maxToolRounds に達したら、最後はツールを使わせずに（tool_choice: none）応答させる
 *       - OpenRouter のときは、ツールに対応するプロバイダーだけに送る（require_parameters）。対応しないプロバイダーに回ると、
 *         ツールが黙って無視されるため
 * 注意: AI の発言は、受け取った形のまま会話に足す。Gemini は推論情報（reasoning_details）が
 *       欠けた会話ではツールの続きを受け付けないため。
 *       送る内容には参考資料の本文が含まれ大きくなるため、LLM_LOG_CONTENT=true でも、リクエストと応答の全文はログに出さない。
 *       呼び出し元の messages は書き換えない。
 *
 * @param messages - 会話のメッセージ
 * @param model - 使用するモデル ID
 * @param options - ツールの定義・実行関数・往復の上限
 * @returns AI の最終的な応答の文
 * @throws 最後の応答が空の場合。利用上限に達した場合は LlmCreditLimitExceededError
 */
async function callLLMWithTools(
  messages: LLMMessage[],
  model: string,
  { purpose, tools, executeTool, maxToolRounds }: LLMToolCallOptions
): Promise<string> {
  const connection = await getLlmConnection();
  const openai = createClient(connection);
  const toolDefinitions: ChatCompletionTool[] = tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));

  let conversation: ChatCompletionMessageParam[] = [...messages];
  try {
    for (let round = 0; ; round++) {
      const requestParams: OpenRouterChatCompletionParams = {
        model,
        messages: conversation,
        tools: toolDefinitions,
        ...(round >= maxToolRounds ? { tool_choice: "none" as const } : {}),
        ...requireParametersParam(connection),
      };
      const startedAt = Date.now();
      const completion = await openai.chat.completions.create(requestParams);
      logTokenUsage(purpose, model, completion, startedAt);
      const message = completion.choices[0].message;
      const toolCalls = message.tool_calls ?? [];
      if (toolCalls.length === 0 || round >= maxToolRounds) {
        if (!message.content) {
          console.error("LLM returned empty content.");
          throw new Error("LLM returned empty content.");
        }
        return message.content;
      }
      const toolMessages = await Promise.all(
        toolCalls.map((toolCall) => runToolCall(toolCall, executeTool))
      );
      // 呼び出しごとに新しい配列を作る（呼び出し元と、過去のリクエストの配列を書き換えないため）
      conversation = [...conversation, message, ...toolMessages];
    }
  } catch (error) {
    // 利用上限への到達は、呼び出し元が利用者向けの案内に切り替えられるよう専用のエラーにする
    if (isCreditLimitError(error)) {
      throw new LlmCreditLimitExceededError({ cause: error });
    }
    throw error;
  }
}

// Simple test function
async function testLLM(model?: string): Promise<string | object | undefined> {
  console.log("Testing LLM connection...");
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

// List of available models that work well with OpenRouter
const RECOMMENDED_MODELS: Record<string, string> = {
  "gemini-flash-lite": "google/gemini-3.1-flash-lite-preview",
  "gemini-flash": "google/gemini-3-flash-preview",
  "gemini-pro": "google/gemini-3.1-pro-preview",
  "claude-sonnet": "anthropic/claude-sonnet-4.6",
  "claude-opus": "anthropic/claude-opus-4.6",
  "gpt-5-mini": "openai/gpt-5.4-mini",
  "gpt-5": "openai/gpt-5.4",
};

export { callLLM, callLLMWithTools, testLLM, RECOMMENDED_MODELS };
