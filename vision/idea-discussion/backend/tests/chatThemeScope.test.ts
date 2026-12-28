/**
 * チャットの話題をテーマの中に留める指示のテスト（issue #264）
 *
 * 目的: チャットの「テーマを変える」ボタン（「テーマを変える」という文を参加者の発言として送る）で、
 *       AI がテーマの外の話題を提案しないようにする指示を、LLM へ渡していることを検証する。
 *       - 「テーマを変える」は、今のテーマの中で、まだ話していない観点へ移る意味だと AI に伝える
 *       - 参加者がテーマの外の話題を書いた場合も、テーマに沿った観点へ戻すよう AI に伝える
 *       - テーマごとにチャットのプロンプトを上書きしていても、この指示は必ず渡す
 * 前提: 観測するのは、モックした LLM（callLLM）が受け取るメッセージである。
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
  threadId: "650000000000000000000099",
  userId: "uuid-営業部の佐藤さんの端末",
}));

vi.mock("../models/ChatThread.js", () => ({
  default: { findById: vi.fn(), exists: vi.fn() },
}));
vi.mock("../models/Theme.js", () => ({ default: { findById: vi.fn() } }));
vi.mock("../models/SharpQuestion.js", () => ({
  default: { findById: vi.fn(), find: vi.fn() },
}));
// 参考資料（issue #200）はこのファイルの検証対象ではないため、登録されていないテーマとして扱う
vi.mock("../models/ThemeDocument.js", () => ({
  default: {
    find: vi.fn(() => ({
      sort: () => ({ lean: vi.fn().mockResolvedValue([]) }),
    })),
  },
}));
vi.mock("../models/QuestionLink.js", () => ({
  default: { aggregate: vi.fn() },
}));
vi.mock("../services/llmService.js", () => ({
  callLLM: vi
    .fn()
    .mockResolvedValue("評価面談の頻度について、話してみませんか。"),
}));
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn(),
}));
vi.mock("../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn().mockResolvedValue(undefined),
}));

import {
  CHANGE_TOPIC_MESSAGE,
  buildThemeScopeInstruction,
} from "../constants/defaultPrompts.js";
import { handleNewMessageByTheme } from "../controllers/chatController.js";
import ChatThread from "../models/ChatThread.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import { callLLM } from "../services/llmService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";

/** 開いているページのテーマのタイトル */
const THEME_TITLE = "職場の評価制度をよりよくするには";

/** 管理者がテーマ単位で上書きしたチャットのプロンプト（定型ボタンの意味に触れていない） */
const OVERRIDDEN_CHAT_PROMPT =
  "あなたは、職場の評価制度について参加者の考えを聞く聞き手です。短く応答してください。";

type LlmMessage = { role: string; content: string };

/** 参加者のテーマ全体のスレッド */
let thread: {
  _id: string;
  themeId: { toString: () => string };
  userId: string;
  messages: { role: string; content: string }[];
  save: ReturnType<typeof vi.fn>;
};

/** テーマ全体の文脈で、参加者の発言を送る */
const send = async (message: string) => {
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
        message,
      },
    } as unknown as Request,
    res as unknown as Response
  );
  return res;
};

/** LLM が受け取ったメッセージの一覧を返す */
const llmMessages = (): LlmMessage[] =>
  vi.mocked(callLLM).mock.calls[0][0] as LlmMessage[];

beforeEach(() => {
  vi.clearAllMocks();
  thread = {
    _id: ids.threadId,
    themeId: { toString: () => ids.themeId },
    userId: ids.userId,
    messages: [],
    save: vi.fn().mockResolvedValue(undefined),
  };
  vi.mocked(ChatThread.findById).mockResolvedValue(thread as never);
  vi.mocked(Theme.findById).mockReturnValue({
    select: () => ({
      lean: vi.fn().mockResolvedValue({
        _id: ids.themeId,
        title: THEME_TITLE,
      }),
    }),
  } as never);
  vi.mocked(SharpQuestion.find).mockReturnValue({
    lean: vi.fn().mockResolvedValue([]),
  } as never);
  vi.mocked(resolveStageConfig).mockResolvedValue({
    model: "openai/gpt-5.4-mini",
    prompt: OVERRIDDEN_CHAT_PROMPT,
  });
});

describe("話題をテーマの中に留める指示（issue #264）", () => {
  test("「テーマを変える」ボタンの文は、画面のボタンが送る文と同じであること", () => {
    expect(CHANGE_TOPIC_MESSAGE).toBe("テーマを変える");
  });

  test("指示には、開いているテーマの名前と、「テーマを変える」をテーマの中で観点を変える意味として扱うことが書かれていること", () => {
    const instruction = buildThemeScopeInstruction(THEME_TITLE);

    expect(instruction).toContain(THEME_TITLE);
    expect(instruction).toContain(`「${CHANGE_TOPIC_MESSAGE}」`);
    expect(instruction).toContain("まだ話していない観点");
    expect(instruction).toContain("テーマの外の話題");
  });

  test("「テーマを変える」を送ると、テーマの中で観点を変える指示をシステムメッセージとして AI に渡すこと", async () => {
    const res = await send(CHANGE_TOPIC_MESSAGE);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(llmMessages()).toContainEqual({
      role: "system",
      content: buildThemeScopeInstruction(THEME_TITLE),
    });
  });

  test("テーマ単位でチャットのプロンプトを上書きしていても、その指示を渡すこと", async () => {
    await send(CHANGE_TOPIC_MESSAGE);

    const messages = llmMessages();
    // 上書きしたプロンプトがそのまま使われ、指示はそれとは別のシステムメッセージとして加わる
    expect(messages[0]).toEqual({
      role: "system",
      content: OVERRIDDEN_CHAT_PROMPT,
    });
    expect(messages).toContainEqual({
      role: "system",
      content: buildThemeScopeInstruction(THEME_TITLE),
    });
  });

  test("参加者がテーマの外の話題を自分から書いた場合も、テーマに沿った観点へ戻す指示を渡すこと", async () => {
    await send("ところで、オフィスのレイアウトを変えたいのですが。");

    expect(llmMessages()).toContainEqual({
      role: "system",
      content: buildThemeScopeInstruction(THEME_TITLE),
    });
  });

  test("指示は、参加者の発言としてではなく、会話履歴より前に置くこと", async () => {
    await send(CHANGE_TOPIC_MESSAGE);

    const messages = llmMessages();
    const instructionIndex = messages.findIndex(
      (m) => m.content === buildThemeScopeInstruction(THEME_TITLE)
    );
    const userIndex = messages.findIndex(
      (m) => m.role === "user" && m.content === CHANGE_TOPIC_MESSAGE
    );
    expect(instructionIndex).toBeGreaterThan(0);
    expect(userIndex).toBeGreaterThan(instructionIndex);
  });
});
