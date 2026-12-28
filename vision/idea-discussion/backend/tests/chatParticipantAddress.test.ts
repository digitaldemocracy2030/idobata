/**
 * 参加者を知らない名前で呼ばせない指示のテスト（issue #262）
 *
 * 目的: AI が参加者を、作り出した名前や「○○さん」のような仮の名前で呼ばないようにする指示を、
 *       どのチャットでも LLM へ渡していることを検証する。
 *       - テーマ全体のチャットと、重要論点のチャットの両方で渡す
 *       - テーマごとにチャットのプロンプトを上書きしていても渡す
 *       - 参考資料が多く、ツールで検索させる場合も渡す
 * 前提: 観測するのは、モックした LLM（callLLM・callLLMWithTools）が受け取るメッセージである。
 *       プロンプトの解決（pipelineConfigService）は本物を使う。
 */
import type { Request, Response } from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";

// 非公開の意見（Issue #512）は無いものとする
vi.mock(
  "../services/opinionVisibilityService.js",
  () => import("./helpers/noHiddenOpinions.js")
);

const ids = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  questionId: "650000000000000000000101",
  threadId: "650000000000000000000099",
  userId: "uuid-参加者の端末",
}));

vi.mock("../models/ChatThread.js", () => ({
  default: { findById: vi.fn() },
}));
vi.mock("../models/Theme.js", () => ({ default: { findById: vi.fn() } }));
vi.mock("../models/SharpQuestion.js", () => ({
  default: { findById: vi.fn(), find: vi.fn() },
}));
vi.mock("../models/QuestionLink.js", () => ({
  default: { aggregate: vi.fn().mockResolvedValue([]) },
}));
vi.mock("../services/themeDocumentContext.js", () => ({
  buildReferenceDocumentsContext: vi.fn(),
}));
vi.mock("../services/llmConnectionService.js", () => ({
  resolveTierModel: vi.fn().mockResolvedValue("openai/gpt-5.4-mini"),
}));
vi.mock("../services/llmService.js", () => ({
  callLLM: vi.fn().mockResolvedValue("お話を聞かせてください。"),
  callLLMWithTools: vi.fn().mockResolvedValue("お話を聞かせてください。"),
}));
vi.mock("../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn().mockResolvedValue(undefined),
}));

import { PARTICIPANT_ADDRESS_INSTRUCTION } from "../constants/defaultPrompts.js";
import { handleNewMessageByTheme } from "../controllers/chatController.js";
import ChatThread from "../models/ChatThread.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import { callLLM, callLLMWithTools } from "../services/llmService.js";
import { buildReferenceDocumentsContext } from "../services/themeDocumentContext.js";

/** 管理者がテーマ単位で上書きしたチャットのプロンプト（呼びかけ方に触れていない） */
const OVERRIDDEN_CHAT_PROMPT =
  "あなたは、職場の評価制度について参加者の考えを聞く聞き手です。短く応答してください。";

const USER_MESSAGE = "評価の仕組みに不満があります";

const question = {
  _id: ids.questionId,
  themeId: ids.themeId,
  questionText: "評価への納得感を高めるにはどうすればよいだろうか？",
};

type LlmMessage = { role: string; content: string };

/** テーマのモック（題名の取得と、プロンプトの解決の両方で読まれる） */
const mockTheme = (settings: {
  customPrompt?: string;
  pipelineConfig?: Map<string, { prompt: string }>;
}) => {
  const theme = {
    _id: ids.themeId,
    title: "職場の評価制度をよりよくするには",
    ...settings,
  };
  vi.mocked(Theme.findById).mockImplementation(
    () =>
      Object.assign(Promise.resolve(theme), {
        select: () => ({ lean: async () => theme }),
      }) as never
  );
};

/** 参加者の発言を送る */
const send = async (body: Record<string, unknown> = {}) => {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  await handleNewMessageByTheme(
    {
      params: { themeId: ids.themeId },
      body: {
        userId: ids.userId,
        threadId: ids.threadId,
        message: USER_MESSAGE,
        ...body,
      },
    } as unknown as Request,
    res as unknown as Response
  );
  expect(res.status).toHaveBeenCalledWith(200);
};

/** 指示が、会話履歴より前のシステムメッセージとして1回だけ渡されていることを確かめる */
const expectInstructionBeforeHistory = (messages: LlmMessage[]) => {
  const instructions = messages.filter((m) =>
    m.content.includes("参加者の名前を知らされていません")
  );
  expect(instructions).toEqual([
    { role: "system", content: PARTICIPANT_ADDRESS_INSTRUCTION },
  ]);
  expect(messages.indexOf(instructions[0])).toBeLessThan(
    messages.findIndex((m) => m.role === "user")
  );
};

const receivedMessages = (): LlmMessage[] =>
  vi.mocked(callLLM).mock.calls[0][0] as LlmMessage[];

beforeEach(() => {
  vi.clearAllMocks();
  mockTheme({});
  vi.mocked(ChatThread.findById).mockResolvedValue({
    _id: ids.threadId,
    themeId: ids.themeId,
    userId: ids.userId,
    messages: [],
    save: vi.fn().mockResolvedValue(undefined),
  } as never);
  vi.mocked(SharpQuestion.find).mockReturnValue({
    lean: vi.fn().mockResolvedValue([question]),
  } as never);
  vi.mocked(SharpQuestion.findById).mockReturnValue({
    lean: vi.fn().mockResolvedValue(question),
  } as never);
  vi.mocked(buildReferenceDocumentsContext).mockResolvedValue({
    kind: "none",
  } as never);
});

describe("参加者を知らない名前で呼ばせない指示（issue #262）", () => {
  test("指示には、仮の名前で呼ばないこと、「あなた」を使うか省くこと、名乗ったときの例外が書かれていること", () => {
    expect(PARTICIPANT_ADDRESS_INSTRUCTION).toContain("「○○さん」");
    expect(PARTICIPANT_ADDRESS_INSTRUCTION).toContain("「あなた」を使うか");
    expect(PARTICIPANT_ADDRESS_INSTRUCTION).toContain("名乗り");
  });

  test("テーマ全体のチャットで渡すこと", async () => {
    await send();

    expectInstructionBeforeHistory(receivedMessages());
  });

  test("重要論点のチャットでも渡すこと", async () => {
    await send({ context: "question", questionId: ids.questionId });

    expect(
      receivedMessages()
        .map((m) => m.content)
        .join("\n")
    ).toContain("現在の議論対象となっている「重要論点」");
    expectInstructionBeforeHistory(receivedMessages());
  });

  test.each([
    ["customPrompt", { customPrompt: OVERRIDDEN_CHAT_PROMPT }],
    [
      "pipelineConfig",
      {
        pipelineConfig: new Map([["chat", { prompt: OVERRIDDEN_CHAT_PROMPT }]]),
      },
    ],
  ])(
    "テーマの %s でプロンプトを上書きしていても渡すこと",
    async (_name, settings) => {
      mockTheme(settings);

      await send();

      expect(receivedMessages()[0].content).toBe(OVERRIDDEN_CHAT_PROMPT);
      expectInstructionBeforeHistory(receivedMessages());
    }
  );

  test("参考資料をツールで検索させるチャットでも渡すこと", async () => {
    vi.mocked(buildReferenceDocumentsContext).mockResolvedValue({
      kind: "search",
      session: {
        message: "参考資料の概要と目次",
        tools: [],
        executeTool: vi.fn(),
        finalizeAnswer: (content: string) => ({ content, citations: [] }),
      },
    } as never);

    await send();

    expect(callLLM).not.toHaveBeenCalled();
    expectInstructionBeforeHistory(
      vi.mocked(callLLMWithTools).mock.calls[0][0] as LlmMessage[]
    );
  });
});
