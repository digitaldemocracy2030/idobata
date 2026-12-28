/**
 * チャットAIへの参考資料の受け渡しのテスト（issue #200）
 *
 * 目的: テーマに登録された参考資料が、チャットAIに渡ることを検証する。
 *       資料の合計文字数が全文方式の上限（FULL_TEXT_MAX_TOTAL_CHARS）以下なら全文を、
 *       超えるなら概要と目次だけを渡し、本文はツールで検索・読み取りさせる（検索方式、issue #273）。
 *       - 資料は、テーマのシステムプロンプトの直後に、資料の使い方の指示と一緒に渡す
 *         （ターンごとに変わる参考意見より前に置き、プロンプトの先頭部分を固定するため）
 *       - 資料が登録されていないテーマでは、資料のメッセージも指示も渡さない
 *       - 別のテーマの資料は渡さない
 *       検索方式では、AI がそのターンでツールから受け取った段落の引用だけを、応答と一緒に保存する
 * 前提: 観測するのは、モックした LLM（callLLM / callLLMWithTools）が受け取るメッセージの並びと内容、
 *       保存したスレッドの AI の発言、画面へ返す応答である。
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
  otherThemeId: "650000000000000000000002",
  threadId: "650000000000000000000099",
  userId: "uuid-人事部の田中さんの端末",
}));

/** 登録済みの参考資料（themeId で絞り込まれる前の、全テーマ分） */
const storedDocuments = vi.hoisted(
  () =>
    [] as {
      _id?: string;
      themeId: string;
      fileName: string;
      text: string;
      textRevision?: number;
      sourceGuide?: { summary: string; topics: string[] } | null;
      sourceGuideStatus?: string;
    }[]
);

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
vi.mock("../models/ThemeDocument.js", () => ({
  default: {
    find: vi.fn((filter: { themeId: string }) => ({
      sort: () => ({
        lean: async () =>
          storedDocuments.filter((doc) => doc.themeId === filter.themeId),
      }),
    })),
  },
}));
vi.mock("../services/llmService.js", () => ({
  callLLM: vi.fn().mockResolvedValue("お話を聞かせてください。"),
  callLLMWithTools: vi.fn().mockResolvedValue("お話を聞かせてください。"),
}));
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn().mockResolvedValue({
    model: "openai/gpt-5.4-mini",
    prompt: "あなたは対話の聞き手です。",
  }),
}));
vi.mock("../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn().mockResolvedValue(undefined),
}));

import {
  REFERENCE_DOCUMENTS_INSTRUCTION,
  REFERENCE_DOCUMENTS_SEARCH_INSTRUCTION,
} from "../constants/defaultPrompts.js";
import {
  FULL_TEXT_MAX_TOTAL_CHARS,
  MAX_REFERENCE_TOOL_ROUNDS,
} from "../constants/themeDocuments.js";
import { handleNewMessageByTheme } from "../controllers/chatController.js";
import ChatThread from "../models/ChatThread.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import {
  type LLMToolCallOptions,
  callLLM,
  callLLMWithTools,
} from "../services/llmService.js";

const WORK_RULES_TEXT = "在宅勤務は週2日まで認められています。";
const HISTORY_TEXT =
  "昨年度は予算の都合で、在宅勤務手当の導入が見送られました。";
const OTHER_THEME_TEXT = "社員食堂のメニューは月ごとに見直しています。";

/** テーマのモック */
const mockTheme = () => {
  (Theme.findById as ReturnType<typeof vi.fn>).mockReturnValue({
    select: () => ({
      lean: vi.fn().mockResolvedValue({ _id: ids.themeId }),
    }),
  });
};

/** スレッドに保存したメッセージ（AI の発言の引用を含む） */
let threadMessages: {
  role: string;
  content: string;
  referenceCitations?: unknown[];
}[] = [];

/** チャットのメッセージを送り、画面へ返した応答の本文を返す */
const postMessage = async (): Promise<Record<string, unknown>> => {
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
        message: "在宅勤務の日数を増やしてほしいです",
      },
    } as unknown as Request,
    res as unknown as Response
  );
  expect(res.status).toHaveBeenCalledWith(200);
  return res.json.mock.calls[0][0] as Record<string, unknown>;
};

/** チャットのメッセージを送り、LLM（全文方式の callLLM）が受け取ったメッセージの並びを返す */
const sendMessage = async () => {
  await postMessage();
  return (callLLM as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
    role: string;
    content: string;
  }[];
};

beforeEach(() => {
  vi.clearAllMocks();
  storedDocuments.length = 0;
  threadMessages = [];
  (ChatThread.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
    _id: ids.threadId,
    themeId: { toString: () => ids.themeId },
    userId: ids.userId,
    messages: threadMessages,
    save: vi.fn().mockResolvedValue(undefined),
  });
  // テーマ全体の参考意見として、重要論点が1件ある
  (SharpQuestion.find as ReturnType<typeof vi.fn>).mockReturnValue({
    lean: vi.fn().mockResolvedValue([
      {
        _id: "650000000000000000000101",
        themeId: ids.themeId,
        questionText: "柔軟な働き方をどう広げるか？",
      },
    ]),
  });
});

describe("参考資料が登録されているテーマ", () => {
  beforeEach(() => {
    storedDocuments.push(
      { themeId: ids.themeId, fileName: "就業規則.md", text: WORK_RULES_TEXT },
      {
        themeId: ids.themeId,
        fileName: "昨年度の経緯.pdf",
        text: HISTORY_TEXT,
      },
      {
        themeId: ids.otherThemeId,
        fileName: "食堂の運営方針.md",
        text: OTHER_THEME_TEXT,
      }
    );
  });

  test("システムプロンプトの直後に、資料の使い方の指示と、資料名つきの全文を渡す", async () => {
    mockTheme();

    const messages = await sendMessage();

    expect(messages[0]).toEqual({
      role: "system",
      content: "あなたは対話の聞き手です。",
    });
    expect(messages[1].role).toBe("system");
    expect(messages[1].content).toContain(REFERENCE_DOCUMENTS_INSTRUCTION);
    expect(messages[1].content).toContain("就業規則.md");
    expect(messages[1].content).toContain(WORK_RULES_TEXT);
    expect(messages[1].content).toContain("昨年度の経緯.pdf");
    expect(messages[1].content).toContain(HISTORY_TEXT);
    // 重要論点などの参考意見は、資料より後に渡す
    expect(messages[2].content).toContain("柔軟な働き方をどう広げるか？");
  });

  test("別のテーマの資料は渡さない", async () => {
    mockTheme();

    const messages = await sendMessage();

    const allContent = messages.map((m) => m.content).join("\n");
    expect(allContent).not.toContain(OTHER_THEME_TEXT);
    expect(allContent).not.toContain("食堂の運営方針.md");
  });
});

describe("参考資料が登録されていないテーマ", () => {
  test("資料のメッセージも資料の使い方の指示も渡さない", async () => {
    mockTheme();

    const messages = await sendMessage();

    const allContent = messages.map((m) => m.content).join("\n");
    expect(allContent).not.toContain(REFERENCE_DOCUMENTS_INSTRUCTION);
    // システムプロンプトの次は、重要論点などの参考意見になる
    expect(messages[1].content).toContain("柔軟な働き方をどう広げるか？");
  });
});

describe("資料の合計がちょうど全文方式の上限のテーマ", () => {
  test("全文方式のまま、全文を渡す（ツールは使わない）", async () => {
    mockTheme();
    const exactlyLimitText = "あ".repeat(FULL_TEXT_MAX_TOTAL_CHARS);
    storedDocuments.push({
      themeId: ids.themeId,
      fileName: "制度要領.txt",
      text: exactlyLimitText,
    });

    const messages = await sendMessage();

    expect(messages[1].content).toContain(exactlyLimitText);
    expect(callLLMWithTools).not.toHaveBeenCalled();
  });

  test("全文方式の応答には、引用の項目を付けない（段落を指す引用を作らないため）", async () => {
    mockTheme();
    storedDocuments.push({
      themeId: ids.themeId,
      fileName: "制度要領.txt",
      text: "在宅勤務は週2日までです。",
    });

    const body = await postMessage();

    expect(body).not.toHaveProperty("referenceCitations");
  });
});

describe("資料の合計が全文方式の上限を超えるテーマ（検索方式、issue #273）", () => {
  /** 段落1にだけ「在宅勤務は週2日まで」と書かれた、上限を超える分量の制度要領 */
  const FILLER_PARAGRAPH = "手続きの詳細は別表のとおりとする。";
  const LARGE_RULEBOOK_TEXT = [
    "第1章　在宅勤務",
    WORK_RULES_TEXT,
    ...Array.from(
      {
        length: Math.ceil(FULL_TEXT_MAX_TOTAL_CHARS / FILLER_PARAGRAPH.length),
      },
      () => FILLER_PARAGRAPH
    ),
  ].join("\n");
  const RULEBOOK_ID = "650000000000000000000201";

  beforeEach(() => {
    mockTheme();
    storedDocuments.push({
      _id: RULEBOOK_ID,
      themeId: ids.themeId,
      fileName: "在宅勤務制度要領.pdf",
      text: LARGE_RULEBOOK_TEXT,
      textRevision: 2,
      sourceGuide: {
        summary: "在宅勤務の対象と日数を定めた要領。",
        topics: ["在宅勤務の日数"],
      },
      sourceGuideStatus: "ready",
    });
  });

  /** callLLMWithTools が受け取った引数 */
  const toolCallArgs = () =>
    (callLLMWithTools as ReturnType<typeof vi.fn>).mock.calls[0] as [
      { role: string; content: string }[],
      string,
      LLMToolCallOptions,
    ];

  test("全文ではなく、概要と目次と検索方式の指示を渡し、ツールつきで LLM を呼ぶ", async () => {
    await postMessage();

    expect(callLLM).not.toHaveBeenCalled();
    const [messages, model, options] = toolCallArgs();
    expect(model).toBe("openai/gpt-5.4-mini");
    expect(options.maxToolRounds).toBe(MAX_REFERENCE_TOOL_ROUNDS);
    expect(messages[1].content).toContain(
      REFERENCE_DOCUMENTS_SEARCH_INSTRUCTION
    );
    expect(messages[1].content).toContain("在宅勤務の対象と日数を定めた要領。");
    expect(messages[1].content).toContain("[資料1-段落0] 第1章　在宅勤務");
    expect(messages[1].content).not.toContain(WORK_RULES_TEXT);
  });

  test("AI がツールで読んだ段落を引用したら、応答と一緒に引用（資料ID・本文の版・段落番号）を保存する", async () => {
    vi.mocked(callLLMWithTools).mockImplementationOnce(
      async (_messages, _model, options) => {
        await options.executeTool("search_reference_documents", {
          keywords: ["在宅勤務"],
        });
        return "在宅勤務は週2日までとされています[資料1-段落1]。";
      }
    );

    const body = await postMessage();

    expect(body.response).toBe(
      "在宅勤務は週2日までとされています[資料1-段落1]。"
    );
    const aiMessage = threadMessages.at(-1);
    expect(aiMessage?.role).toBe("assistant");
    expect(aiMessage?.referenceCitations).toEqual([
      {
        label: "資料1-段落1",
        documentId: RULEBOOK_ID,
        fileName: "在宅勤務制度要領.pdf",
        textRevision: 2,
        paragraphIndex: 1,
      },
    ]);
  });

  test("画面への応答にも引用を含め、参加者が送信直後に引用した箇所を開けるようにする", async () => {
    vi.mocked(callLLMWithTools).mockImplementationOnce(
      async (_messages, _model, options) => {
        await options.executeTool("search_reference_documents", {
          keywords: ["在宅勤務"],
        });
        return "在宅勤務は週2日までとされています[資料1-段落1]。";
      }
    );

    const body = await postMessage();

    expect(body.referenceCitations).toEqual([
      {
        label: "資料1-段落1",
        documentId: RULEBOOK_ID,
        fileName: "在宅勤務制度要領.pdf",
        textRevision: 2,
        paragraphIndex: 1,
      },
    ]);
  });

  test("AI が読んでいない段落のラベルは、保存する発言からも画面への応答からも取り除く", async () => {
    vi.mocked(callLLMWithTools).mockResolvedValueOnce(
      "在宅勤務は週2日までです[資料1-段落1]。"
    );

    const body = await postMessage();

    expect(body.response).toBe("在宅勤務は週2日までです。");
    expect(threadMessages.at(-1)?.content).toBe("在宅勤務は週2日までです。");
    expect(threadMessages.at(-1)?.referenceCitations).toEqual([]);
  });

  test("ツールの結果（資料の本文）は、スレッドの会話履歴に保存しない", async () => {
    vi.mocked(callLLMWithTools).mockImplementationOnce(
      async (_messages, _model, options) => {
        await options.executeTool("search_reference_documents", {
          keywords: ["在宅勤務"],
        });
        return "お話を聞かせてください。";
      }
    );

    await postMessage();

    const saved = threadMessages.map((message) => message.content).join("\n");
    expect(saved).not.toContain(WORK_RULES_TEXT);
    expect(threadMessages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
    ]);
  });
});
