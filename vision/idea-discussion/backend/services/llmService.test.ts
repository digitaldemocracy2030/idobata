import OpenAI from "openai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 接続先の設定をモックしてDBアクセスなしにテストする（既定は OpenRouter）
vi.mock("./llmConnectionService.js", () => ({
  getLlmConnection: vi.fn(),
}));

/** OpenRouter の接続先 */
const OPENROUTER_CONNECTION = {
  kind: "openrouter" as const,
  baseURL: "https://openrouter.ai/api/v1",
  apiKey: "test-key",
};

/** 組織の LLM ゲートウェイ（OpenAI 互換）の接続先 */
const GATEWAY_CONNECTION = {
  kind: "openai-compatible" as const,
  baseURL: "https://llm-gateway.example.com/v1",
  apiKey: "組織のゲートウェイのキー",
};

// Mock the OpenAI client
vi.mock("openai", () => {
  // Mock the default export (the OpenAI class constructor)
  const MockOpenAI = vi.fn();
  // Mock the chat.completions.create method
  MockOpenAI.prototype.chat = {
    completions: {
      create: vi.fn(),
    },
  };
  return {
    default: MockOpenAI,
  };
});

import { getLlmConnection } from "./llmConnectionService.js";
import { LlmCreditLimitExceededError } from "./llmErrors.js";
import { callLLM, callLLMWithTools, testLLM } from "./llmService.js";

// Mock process.env
const originalEnv = { ...process.env };

describe("llmService", () => {
  let mockCreate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // Reset mocks and environment variables before each test
    vi.resetAllMocks();
    vi.mocked(getLlmConnection).mockResolvedValue(OPENROUTER_CONNECTION);
    process.env = { ...originalEnv };

    // Get a reference to the mocked create function for easier use
    const MockOpenAIInstance = new (
      OpenAI as unknown as new () => {
        chat: { completions: { create: ReturnType<typeof vi.fn> } };
      }
    )();
    mockCreate = MockOpenAIInstance.chat.completions.create;
  });

  afterEach(() => {
    // Restore original environment variables
    process.env = originalEnv;
  });

  describe("callLLM", () => {
    const messages = [{ role: "user" as const, content: "Test prompt" }];

    it("should call the OpenAI API with correct parameters for text output", async () => {
      const mockResponse = {
        choices: [{ message: { content: "Test response" } }],
      };
      mockCreate.mockResolvedValue(mockResponse);

      const response = await callLLM(messages);

      expect(mockCreate).toHaveBeenCalledTimes(1);
      expect(mockCreate).toHaveBeenCalledWith({
        model: "google/gemini-3.1-flash-lite", // Default model
        messages: messages,
      });
      expect(response).toBe("Test response");
    });

    it("should call the OpenAI API with correct parameters for JSON output", async () => {
      const mockJsonResponse = { test: "data" };
      const mockResponse = {
        choices: [{ message: { content: JSON.stringify(mockJsonResponse) } }],
      };
      mockCreate.mockResolvedValue(mockResponse);

      const response = await callLLM(messages, true);

      expect(mockCreate).toHaveBeenCalledTimes(1);
      expect(mockCreate).toHaveBeenCalledWith({
        model: "google/gemini-3.1-flash-lite",
        messages: [
          {
            role: "user",
            content: "Test prompt\n\nPlease respond ONLY in JSON format.", // Check if prompt is modified
          },
        ],
        response_format: { type: "json_object" },
      });
      expect(response).toEqual(mockJsonResponse);
    });

    it("JSON Schema を渡したら、そのスキーマに従う出力（structured output）を要求し、対応するプロバイダーだけに送る", async () => {
      // 前提: 判定結果の形（真偽値と 0〜1 の数値）を LLM 側でも守らせたい呼び出し元がある（issue #263）
      const judgementSchema = {
        name: "linking_judgement",
        schema: {
          type: "object",
          properties: { is_relevant: { type: "boolean" } },
          required: ["is_relevant"],
          additionalProperties: false,
        },
      };
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: '{"is_relevant":true}' } }],
      });

      const response = await callLLM(
        messages,
        true,
        "google/gemini-3.1-flash-lite-preview",
        { jsonSchema: judgementSchema }
      );

      // 検証: OpenRouter に送るリクエストに、厳密なスキーマ指定と、指定に対応するプロバイダーに限る指定が入る
      // （限らないと、対応しないプロバイダーに回ったときにスキーマが黙って無視されるため）
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "linking_judgement",
              strict: true,
              schema: judgementSchema.schema,
            },
          },
          provider: { require_parameters: true },
        })
      );
      expect(response).toEqual({ is_relevant: true });
    });

    it("OpenRouter のときは、OpenRouter の URL と登録したキーで呼ぶ", async () => {
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: "返答" } }],
      });

      await callLLM(messages);

      expect(OpenAI).toHaveBeenCalledWith({
        baseURL: "https://openrouter.ai/api/v1",
        apiKey: "test-key",
      });
    });

    it("OpenAI 互換の接続先では、その URL とキーで呼び、OpenRouter だけの provider の指定は送らない", async () => {
      // 前提: OpenAI の API などは、知らない引数（provider）があると 400 で断る
      vi.mocked(getLlmConnection).mockResolvedValue(GATEWAY_CONNECTION);
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: '{"is_relevant":true}' } }],
      });

      await callLLM(messages, true, "gpt-4.1-mini", {
        jsonSchema: {
          name: "linking_judgement",
          schema: { type: "object", properties: {} },
        },
      });

      expect(OpenAI).toHaveBeenCalledWith({
        baseURL: "https://llm-gateway.example.com/v1",
        apiKey: "組織のゲートウェイのキー",
      });
      const request = mockCreate.mock.calls[0]?.[0];
      expect(request).toMatchObject({
        model: "gpt-4.1-mini",
        response_format: { type: "json_schema" },
      });
      expect(request).not.toHaveProperty("provider");
    });

    it("JSON Schema を渡したのに JSON 出力を要求していなければ、LLM を呼ばずにエラーにする", async () => {
      // 前提: スキーマは JSON 出力のときだけ意味を持つ。黙って無視すると呼び出し元の意図と食い違う
      await expect(
        callLLM(messages, false, "google/gemini-3.1-flash-lite-preview", {
          jsonSchema: { name: "linking_judgement", schema: {} },
        })
      ).rejects.toThrow();
      expect(mockCreate).not.toHaveBeenCalled();
    });

    it("should parse JSON response enclosed in ```json ... ```", async () => {
      const mockJsonResponse = { key: "value" };
      const rawContent = `\`\`\`json\n${JSON.stringify(mockJsonResponse)}\n\`\`\``;
      const mockResponse = {
        choices: [{ message: { content: rawContent } }],
      };
      mockCreate.mockResolvedValue(mockResponse);

      const response = await callLLM(messages, true);
      expect(response).toEqual(mockJsonResponse);
    });

    it("should parse JSON response enclosed in ``` ... ```", async () => {
      const mockJsonResponse = { another: "test" };
      const rawContent = `\`\`\`\n${JSON.stringify(mockJsonResponse)}\n\`\`\``;
      const mockResponse = {
        choices: [{ message: { content: rawContent } }],
      };
      mockCreate.mockResolvedValue(mockResponse);

      const response = await callLLM(messages, true);
      expect(response).toEqual(mockJsonResponse);
    });

    it("空白が長く続き、閉じていないコードブロックでも、すぐにエラーにすること", async () => {
      // 前提: 処理が終わらないと、その間サーバー全体が止まる
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: `\`\`\`json${" ".repeat(100_000)}` } }],
      });

      const startedAt = performance.now();
      await expect(callLLM(messages, true)).rejects.toThrow(
        "LLM did not return valid JSON"
      );
      expect(performance.now() - startedAt).toBeLessThan(1000);
    });

    it("コードブロックの前後に説明の文があっても、中の JSON を読むこと", async () => {
      mockCreate.mockResolvedValue({
        choices: [
          {
            message: {
              content:
                '結果は次のとおりです。\n```json\n{"key":"value"}\n```\n以上です。',
            },
          },
        ],
      });

      expect(await callLLM(messages, true)).toEqual({ key: "value" });
    });

    it("should throw an error if JSON parsing fails when jsonOutput is true", async () => {
      const invalidJsonContent = "This is not JSON.";
      const mockResponse = {
        choices: [{ message: { content: invalidJsonContent } }],
      };
      mockCreate.mockResolvedValue(mockResponse);

      await expect(callLLM(messages, true)).rejects.toThrow(
        "LLM did not return valid JSON."
      );
    });

    // 本家 PR #541 の積み直し。長い出力で、末尾に余分な "}" が 1 つ付くことがある
    it("末尾に余分な閉じ括弧が 1 つ付いた JSON を読む", async () => {
      const expected = { title: "題", content: "本文 {括弧} を含む" };
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: `${JSON.stringify(expected)}\n}` } }],
      });

      await expect(callLLM(messages, true)).resolves.toEqual(expected);
    });

    it("途中で切れた JSON は、括弧を外しても読めないのでエラーにする", async () => {
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: '{"title": "題", "content": {}' } }],
      });

      await expect(callLLM(messages, true)).rejects.toThrow(
        "LLM did not return valid JSON."
      );
    });

    it("should throw an error if LLM returns empty content", async () => {
      const mockResponse = {
        choices: [{ message: { content: null } }],
      };
      mockCreate.mockResolvedValue(mockResponse);

      await expect(callLLM(messages)).rejects.toThrow(
        "LLM returned empty content."
      );
    });

    it("should use the specified model", async () => {
      const specificModel = "openai/gpt-4";
      const mockResponse = {
        choices: [{ message: { content: "Response from GPT-4" } }],
      };
      mockCreate.mockResolvedValue(mockResponse);

      await callLLM(messages, false, specificModel);

      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          model: specificModel,
        })
      );
    });

    it("should handle errors from the OpenAI API call", async () => {
      const apiError = new Error("API Error");
      mockCreate.mockRejectedValue(apiError);

      await expect(callLLM(messages)).rejects.toThrow("API Error");
    });

    it("OpenRouter が 402（APIキーの利用上限に到達）を返したら、LlmCreditLimitExceededError を投げる", async () => {
      // 前提: OpenAI SDK の APIError は HTTP ステータスを status に持つ
      const creditLimitError = Object.assign(
        new Error("402 Key limit exceeded"),
        { status: 402 }
      );
      mockCreate.mockRejectedValue(creditLimitError);

      // 検証: 呼び出し元が上限到達を判別できる専用のエラーになる
      await expect(callLLM(messages)).rejects.toBeInstanceOf(
        LlmCreditLimitExceededError
      );
    });

    it("402 以外のステータスのエラーは、LlmCreditLimitExceededError にせずそのまま投げる", async () => {
      // 前提: 429（レート制限）は利用上限とは別の失敗として扱う
      const rateLimitError = Object.assign(new Error("429 Too Many Requests"), {
        status: 429,
      });
      mockCreate.mockRejectedValue(rateLimitError);

      // 検証: 元のエラーがそのまま呼び出し元に届く
      await expect(callLLM(messages)).rejects.toBe(rateLimitError);
    });
  });

  describe("トークン数のログ", () => {
    const messages = [{ role: "user" as const, content: "参加者の発言" }];
    /** 出たログのうち、トークン数の行を読む */
    const readUsageLogs = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls
        .map(([line]) => String(line))
        .filter((line) => line.startsWith("[LLM usage] "))
        .map((line) => JSON.parse(line.slice("[LLM usage] ".length)));

    it("処理・モデル・トークン数を 1 行の JSON で出し、発言の本文は含めない", async () => {
      const spy = vi.spyOn(console, "log").mockImplementation(() => {});
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: "応答" }, finish_reason: "stop" }],
        usage: {
          prompt_tokens: 1200,
          completion_tokens: 80,
          total_tokens: 1280,
          prompt_tokens_details: { cached_tokens: 1000 },
        },
      });

      await callLLM(messages, false, "モデル", { purpose: "chat" });

      expect(readUsageLogs(spy)).toEqual([
        {
          purpose: "chat",
          model: "モデル",
          promptTokens: 1200,
          cachedTokens: 1000,
          completionTokens: 80,
          finishReason: "stop",
          durationMs: expect.any(Number),
        },
      ]);
    });

    it("応答が空でエラーになっても、使ったトークン数は出す", async () => {
      const spy = vi.spyOn(console, "log").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: "" } }],
        usage: { prompt_tokens: 10, completion_tokens: 0, total_tokens: 10 },
      });

      await expect(callLLM(messages, false, "モデル")).rejects.toThrow();

      expect(readUsageLogs(spy)).toMatchObject([{ promptTokens: 10 }]);
    });

    it("既定では、参加者の発言も AI の応答も、どのログにも出さない", async () => {
      const spies = (["log", "warn", "error"] as const).map((method) =>
        vi.spyOn(console, method).mockImplementation(() => {})
      );
      const utterance = [{ role: "user" as const, content: "参加者の発言" }];
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: "AIの応答は JSON ではない" } }],
      });

      await callLLM(utterance, false, "モデル");
      // JSON として読めないときのエラーにも、応答の本文を入れない
      const failure = await callLLM(utterance, true, "モデル").catch(
        (error: unknown) => error
      );

      const logged = JSON.stringify([
        spies.map((spy) => spy.mock.calls.map((args) => args.map(String))),
        String(failure),
      ]);
      expect(logged).not.toContain("参加者の発言");
      expect(logged).not.toContain("AIの応答");
    });

    it("LLM_LOG_CONTENT=true なら、送った内容と応答の本文を出す", async () => {
      process.env.LLM_LOG_CONTENT = "true";
      const spy = vi.spyOn(console, "log").mockImplementation(() => {});
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: "AIの応答" } }],
      });

      await callLLM(
        [{ role: "user", content: "参加者の発言" }],
        false,
        "モデル"
      );

      const logged = JSON.stringify(spy.mock.calls);
      expect(logged).toContain("参加者の発言");
      expect(logged).toContain("AIの応答");
    });

    it("ツールつきの呼び出しでは往復ごとに出し、接続先が返さない値は null にする", async () => {
      const spy = vi.spyOn(console, "log").mockImplementation(() => {});
      const toolCall = {
        id: "call-1",
        type: "function",
        function: { name: "検索", arguments: "{}" },
      };
      mockCreate
        .mockResolvedValueOnce({
          choices: [{ message: { content: null, tool_calls: [toolCall] } }],
          usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 },
        })
        .mockResolvedValueOnce({
          choices: [{ message: { content: "応答" } }],
        });

      await callLLMWithTools(messages, "モデル", {
        purpose: "chat",
        tools: [],
        executeTool: () => "結果",
        maxToolRounds: 1,
      });

      expect(readUsageLogs(spy)).toEqual([
        {
          purpose: "chat",
          model: "モデル",
          promptTokens: 50,
          cachedTokens: null,
          completionTokens: 5,
          finishReason: null,
          durationMs: expect.any(Number),
        },
        {
          purpose: "chat",
          model: "モデル",
          promptTokens: null,
          cachedTokens: null,
          completionTokens: null,
          finishReason: null,
          durationMs: expect.any(Number),
        },
      ]);
    });
  });

  describe("testLLM", () => {
    it("should call callLLM and log the response", async () => {
      const mockResponseContent = "Hello from LLM!";
      const mockResponse = {
        choices: [{ message: { content: mockResponseContent } }],
      };
      mockCreate.mockResolvedValue(mockResponse);

      // Spy on console.log
      const consoleSpy = vi.spyOn(console, "log");

      const result = await testLLM();

      expect(mockCreate).toHaveBeenCalledTimes(1);
      expect(mockCreate).toHaveBeenCalledWith({
        model: "google/gemini-3.1-flash-lite", // Default model for testLLM
        messages: [{ role: "user", content: "Hello!" }],
      });
      expect(result).toBe(mockResponseContent);
      expect(consoleSpy).toHaveBeenCalledWith("Testing LLM connection...");
      expect(consoleSpy).toHaveBeenCalledWith(
        "LLM Test Response (default model):"
      );
      expect(consoleSpy).toHaveBeenCalledWith(mockResponseContent);

      // Clean up spy
      consoleSpy.mockRestore();
    });

    it("should throw an error if getLlmConnection fails", async () => {
      // APIキー取得が失敗した場合（DBにキーがない場合）
      vi.mocked(getLlmConnection).mockRejectedValue(
        new Error("OpenRouter APIキーが設定されていません")
      );

      const consoleErrorSpy = vi.spyOn(console, "error");

      await expect(testLLM()).rejects.toThrow(
        "OpenRouter APIキーが設定されていません"
      );
      expect(mockCreate).not.toHaveBeenCalled();

      consoleErrorSpy.mockRestore();
    });

    it("should handle errors during the testLLM call", async () => {
      const testError = new Error("Test call failed");
      mockCreate.mockRejectedValue(testError);

      // Spy on console.error
      const consoleErrorSpy = vi.spyOn(console, "error");

      await expect(testLLM()).rejects.toThrow("Test call failed");
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        "LLM Test Failed:",
        testError
      );

      // Clean up spy
      consoleErrorSpy.mockRestore();
    });

    it("should allow specifying a model for testLLM", async () => {
      const specificModel = "openai/gpt-3.5-turbo";
      const mockResponseContent = "Hello from GPT-3.5!";
      const mockResponse = {
        choices: [{ message: { content: mockResponseContent } }],
      };
      mockCreate.mockResolvedValue(mockResponse);
      const consoleSpy = vi.spyOn(console, "log");

      const result = await testLLM(specificModel);

      expect(mockCreate).toHaveBeenCalledTimes(1);
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({ model: specificModel })
      );
      expect(result).toBe(mockResponseContent);
      expect(consoleSpy).toHaveBeenCalledWith(
        `LLM Test Response (${specificModel}):`
      );

      consoleSpy.mockRestore();
    });
  });
  /**
   * ツールを持たせた LLM の呼び出し（issue #273）
   *
   * 前提: OpenAI SDK の create をモックし、送ったリクエストと、ツールの実行関数が受け取った引数を観測する。
   *       create は呼び出しのたびに渡したメッセージの配列を記録するため、
   *       各回のリクエストは、その時点のメッセージで検証する。
   */
  describe("callLLMWithTools", () => {
    const model = "google/gemini-3.1-flash-lite";
    const messages = [
      { role: "system" as const, content: "あなたは対話の聞き手です。" },
      { role: "user" as const, content: "育児休業はいつまで取れますか" },
    ];
    const searchTool = {
      name: "search_reference_documents",
      description: "参考資料をキーワードで検索する",
      parameters: {
        type: "object",
        properties: { keywords: { type: "array", items: { type: "string" } } },
        required: ["keywords"],
        additionalProperties: false,
      },
    };
    /** ツールを1回呼ぶ AI の応答（Gemini の推論情報 reasoning_details を含む） */
    const toolCallResponse = (args: string) => ({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            reasoning_details: [{ type: "reasoning.encrypted", data: "署名" }],
            tool_calls: [
              {
                id: "call-1",
                type: "function",
                function: {
                  name: "search_reference_documents",
                  arguments: args,
                },
              },
            ],
          },
        },
      ],
    });
    const answerResponse = (content: string) => ({
      choices: [{ message: { role: "assistant", content } }],
    });

    it("AI がツールを呼ばなければ、1回の呼び出しで応答を返し、ツールの定義を送る", async () => {
      mockCreate.mockResolvedValueOnce(
        answerResponse("お話を聞かせてください。")
      );
      const executeTool = vi.fn();

      const response = await callLLMWithTools(messages, model, {
        tools: [searchTool],
        executeTool,
        maxToolRounds: 2,
      });

      expect(response).toBe("お話を聞かせてください。");
      expect(mockCreate).toHaveBeenCalledTimes(1);
      expect(mockCreate).toHaveBeenCalledWith({
        model,
        messages,
        tools: [
          {
            type: "function",
            function: {
              name: searchTool.name,
              description: searchTool.description,
              parameters: searchTool.parameters,
            },
          },
        ],
        // ツールに対応しないプロバイダーに回り、ツールが黙って無視されることを防ぐ
        provider: { require_parameters: true },
      });
      expect(executeTool).not.toHaveBeenCalled();
    });

    it("OpenAI 互換の接続先では、ツールつきの呼び出しでも provider の指定は送らない", async () => {
      vi.mocked(getLlmConnection).mockResolvedValue(GATEWAY_CONNECTION);
      mockCreate.mockResolvedValueOnce(
        answerResponse("お話を聞かせてください。")
      );

      await callLLMWithTools(messages, model, {
        tools: [searchTool],
        executeTool: vi.fn(),
        maxToolRounds: 2,
      });

      expect(OpenAI).toHaveBeenCalledWith({
        baseURL: "https://llm-gateway.example.com/v1",
        apiKey: "組織のゲートウェイのキー",
      });
      expect(mockCreate.mock.calls[0]?.[0]).not.toHaveProperty("provider");
    });

    it("AI がツールを呼んだら、引数を読んで実行し、AI の発言と結果を返して応答を得る", async () => {
      mockCreate
        .mockResolvedValueOnce(toolCallResponse('{"keywords":["育児休業"]}'))
        .mockResolvedValueOnce(answerResponse("3歳までです[資料1-段落3]。"));
      const executeTool = vi
        .fn()
        .mockResolvedValue("[資料1-段落3] 3歳まで取得できる。");

      const response = await callLLMWithTools(messages, model, {
        tools: [searchTool],
        executeTool,
        maxToolRounds: 2,
      });

      expect(response).toBe("3歳までです[資料1-段落3]。");
      expect(executeTool).toHaveBeenCalledWith("search_reference_documents", {
        keywords: ["育児休業"],
      });
      const secondRequest = mockCreate.mock.calls[1][0];
      expect(secondRequest.messages).toEqual([
        ...messages,
        // AI の発言は受け取った形のまま返す（Gemini は推論情報がないとツールの続きを受け付けないため）
        toolCallResponse('{"keywords":["育児休業"]}').choices[0].message,
        {
          role: "tool",
          tool_call_id: "call-1",
          content: "[資料1-段落3] 3歳まで取得できる。",
        },
      ]);
      // 呼び出し元のメッセージの配列は書き換えない
      expect(messages).toHaveLength(2);
    });

    it("ツールの往復が上限に達したら、最後はツールを使わずに応答させる", async () => {
      mockCreate
        .mockResolvedValueOnce(toolCallResponse('{"keywords":["育児休業"]}'))
        .mockResolvedValueOnce(toolCallResponse('{"keywords":["育休"]}'))
        .mockResolvedValueOnce(
          answerResponse("資料では確認できませんでした。")
        );
      const executeTool = vi
        .fn()
        .mockResolvedValue("一致する箇所はありません。");

      const response = await callLLMWithTools(messages, model, {
        tools: [searchTool],
        executeTool,
        maxToolRounds: 2,
      });

      expect(response).toBe("資料では確認できませんでした。");
      expect(executeTool).toHaveBeenCalledTimes(2);
      expect(mockCreate).toHaveBeenCalledTimes(3);
      expect(mockCreate.mock.calls[1][0].tool_choice).toBeUndefined();
      expect(mockCreate.mock.calls[2][0].tool_choice).toBe("none");
    });

    it("ツールの引数を JSON として読めなければ、実行せずに、その旨をツールの結果として AI に返す", async () => {
      mockCreate
        .mockResolvedValueOnce(toolCallResponse("{keywords: 育児休業"))
        .mockResolvedValueOnce(answerResponse("お話を聞かせてください。"));
      const executeTool = vi.fn();

      await callLLMWithTools(messages, model, {
        tools: [searchTool],
        executeTool,
        maxToolRounds: 2,
      });

      expect(executeTool).not.toHaveBeenCalled();
      const toolMessage = mockCreate.mock.calls[1][0].messages.at(-1);
      expect(toolMessage.role).toBe("tool");
      expect(toolMessage.content).toContain("JSON");
    });

    it("最後の応答が空なら、エラーにする", async () => {
      mockCreate.mockResolvedValueOnce(answerResponse(""));

      await expect(
        callLLMWithTools(messages, model, {
          tools: [searchTool],
          executeTool: vi.fn(),
          maxToolRounds: 2,
        })
      ).rejects.toThrow("LLM returned empty content.");
    });

    it("OpenRouter が 402 を返したら、LlmCreditLimitExceededError を投げる", async () => {
      mockCreate.mockRejectedValueOnce(
        Object.assign(new Error("402 Key limit exceeded"), { status: 402 })
      );

      await expect(
        callLLMWithTools(messages, model, {
          tools: [searchTool],
          executeTool: vi.fn(),
          maxToolRounds: 2,
        })
      ).rejects.toBeInstanceOf(LlmCreditLimitExceededError);
    });
  });
});
