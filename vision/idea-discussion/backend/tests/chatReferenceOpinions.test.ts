/**
 * チャットの参考意見（AI に渡す他の参加者の意見）のテスト
 *
 * 目的: チャットの参考意見が次の仕様を満たすことを検証する。
 *       - テーマ全体の文脈のチャットでは、公開中の論点の文と、関連する課題文・解決策文を渡す
 *       - 重要論点の文脈のチャットでは、その論点の文と、関連する課題文・解決策文を渡す
 *       - 別のテーマの論点・下書きの論点（issue #272）の文は渡さない
 *       あわせて、重要論点の文脈のチャットでは「その論点について意見を聞く」指示を AI に渡すことを検証する。
 *       テーマごとのプロンプトが論点の扱いに触れていなくても、AI が論点に沿って話すようにするため
 * 前提: 観測するのは、モックした LLM（callLLM）が受け取るメッセージの内容である。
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
  firstQuestionId: "650000000000000000000101",
  secondQuestionId: "650000000000000000000102",
  userId: "uuid-営業部の佐藤さんの端末",
}));

vi.mock("../models/ChatThread.js", () => ({
  default: { findById: vi.fn() },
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
  callLLM: vi.fn().mockResolvedValue("お話を聞かせてください。"),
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
  QUESTION_CHAT_INSTRUCTION,
  QUESTION_OPINIONS_INSTRUCTION,
} from "../constants/defaultPrompts.js";
import { handleNewMessageByTheme } from "../controllers/chatController.js";
import ChatThread from "../models/ChatThread.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import { callLLM } from "../services/llmService.js";

/** 他の参加者（鈴木さん）が書いた課題・解決策 */
const OTHER_PROBLEM = "経理部の月末処理で毎月残業が続いています。";
const OTHER_SOLUTION =
  "月末処理の手順をマニュアル化すると負担が減ると思います。";

const firstQuestion = {
  _id: ids.firstQuestionId,
  themeId: ids.themeId,
  questionText: "評価への納得感を高めるにはどうすればよいだろうか？",
};
const secondQuestion = {
  _id: ids.secondQuestionId,
  themeId: ids.themeId,
  questionText: "経理部の月末処理の負担をどう減らすか？",
};

/** テーマのモック */
const mockTheme = () => {
  (Theme.findById as ReturnType<typeof vi.fn>).mockReturnValue({
    select: () => ({
      lean: vi.fn().mockResolvedValue({ _id: ids.themeId }),
    }),
  });
};

/** 佐藤さん本人のスレッド */
const createOwnThread = () => ({
  _id: ids.threadId,
  themeId: { toString: () => ids.themeId },
  userId: ids.userId,
  messages: [] as { role: string; content: string }[],
  save: vi.fn().mockResolvedValue(undefined),
});

/** チャットのメッセージを送り、LLM が受け取ったメッセージの内容を1つの文字列で返す */
const sendMessage = async (body: Record<string, unknown>) => {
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
        message: "評価の仕組みに不満があります",
        ...body,
      },
    } as unknown as Request,
    res as unknown as Response
  );
  expect(res.status).toHaveBeenCalledWith(200);
  const llmMessages = (callLLM as ReturnType<typeof vi.fn>).mock.calls[0][0];
  return llmMessages.map((m: { content: string }) => m.content).join("\n");
};

beforeEach(() => {
  vi.clearAllMocks();
  (ChatThread.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
    createOwnThread()
  );
  (SharpQuestion.find as ReturnType<typeof vi.fn>).mockReturnValue({
    lean: vi.fn().mockResolvedValue([firstQuestion, secondQuestion]),
  });
  // どの論点にも、他の参加者の課題・解決策が高い関連度でリンクされている
  (QuestionLink.aggregate as ReturnType<typeof vi.fn>).mockImplementation(
    async (pipeline: { $match?: { linkedItemType?: string } }[]) => {
      const linkedItemType = pipeline[0].$match?.linkedItemType;
      return linkedItemType === "problem"
        ? [
            {
              relevanceScore: 0.9,
              linkedProblem: { themeId: ids.themeId, statement: OTHER_PROBLEM },
            },
          ]
        : [
            {
              relevanceScore: 0.9,
              linkedSolution: {
                themeId: ids.themeId,
                statement: OTHER_SOLUTION,
              },
            },
          ];
    }
  );
});

describe("テーマ全体の文脈のチャット", () => {
  test("公開中のすべての論点の文と、関連する課題文・解決策文を渡すこと", async () => {
    mockTheme();

    const prompt = await sendMessage({});

    expect(prompt).toContain(firstQuestion.questionText);
    expect(prompt).toContain(secondQuestion.questionText);
    expect(prompt).toContain(OTHER_PROBLEM);
    expect(prompt).toContain(OTHER_SOLUTION);
    expect(prompt).toContain("関連意見も踏まえ");
  });
});

describe("重要論点の文脈のチャット", () => {
  const mockQuestion = (question: typeof firstQuestion) => {
    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue(question),
    });
  };

  test("論点の文と、論点に関連する課題文・解決策文を渡すこと", async () => {
    mockTheme();
    mockQuestion(secondQuestion);

    const prompt = await sendMessage({
      context: "question",
      questionId: ids.secondQuestionId,
    });

    expect(prompt).toContain(secondQuestion.questionText);
    expect(prompt).toContain(OTHER_PROBLEM);
    expect(prompt).toContain(OTHER_SOLUTION);
  });

  test("別のテーマの論点を指定された場合は、論点の文を渡さないこと", async () => {
    mockTheme();
    mockQuestion({
      ...secondQuestion,
      themeId: "650000000000000000000009",
    });

    const prompt = await sendMessage({
      context: "question",
      questionId: ids.secondQuestionId,
    });

    expect(prompt).not.toContain(secondQuestion.questionText);
  });
});

describe("重要論点の文脈のチャットで AI に渡す指示", () => {
  const mockQuestion = (question: typeof firstQuestion) => {
    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue(question),
    });
  };

  test("論点の文を渡せる場合は、その論点について意見を聞く指示も渡すこと", async () => {
    mockTheme();
    mockQuestion(firstQuestion);

    const prompt = await sendMessage({
      context: "question",
      questionId: ids.firstQuestionId,
    });

    expect(prompt).toContain(QUESTION_CHAT_INSTRUCTION);
  });

  test("意見の一覧の後に、一覧に無い対立を答えない指示を渡すこと", async () => {
    mockTheme();
    mockQuestion(firstQuestion);

    const prompt = await sendMessage({
      context: "question",
      questionId: ids.firstQuestionId,
    });

    // 指示は「上の課題と解決策」と指しているので、一覧より後になければならない
    const lastList = prompt.lastIndexOf("この重要論点に関連性の高い解決策");
    expect(lastList).toBeGreaterThan(-1);
    expect(prompt.indexOf(QUESTION_OPINIONS_INSTRUCTION)).toBeGreaterThan(
      lastList
    );
  });

  test("テーマ全体の文脈のチャットでは、論点について意見を聞く指示を渡さないこと", async () => {
    mockTheme();

    const prompt = await sendMessage({});

    expect(prompt).not.toContain(QUESTION_CHAT_INSTRUCTION);
  });

  test("論点の文を渡せない場合（別のテーマの論点）は、論点について意見を聞く指示も渡さないこと", async () => {
    mockTheme();
    mockQuestion({ ...firstQuestion, themeId: "650000000000000000000009" });

    const prompt = await sendMessage({
      context: "question",
      questionId: ids.firstQuestionId,
    });

    expect(prompt).not.toContain(QUESTION_CHAT_INSTRUCTION);
  });
});

describe("下書きの重要論点（issue #272）", () => {
  /** 管理者が公開していない論点。参加者との対話で AI に渡してはならない */
  const draftQuestion = {
    _id: ids.secondQuestionId,
    themeId: ids.themeId,
    questionText: "評価面談を廃止するべきだろうか？",
    status: "draft",
  };

  test("テーマ全体の文脈のチャットでは、公開中の論点の文だけを渡し、下書きの論点の文は渡さないこと", async () => {
    // 前提: テーマに、公開中の論点と下書きの論点がある
    mockTheme();
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue([firstQuestion, draftQuestion]),
    });

    const prompt = await sendMessage({});

    expect(prompt).toContain(firstQuestion.questionText);
    expect(prompt).not.toContain(draftQuestion.questionText);
  });

  test("下書きの論点を指定された論点の文脈のチャットでは、論点の文を渡さないこと", async () => {
    mockTheme();
    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockReturnValue({
      lean: vi.fn().mockResolvedValue(draftQuestion),
    });

    const prompt = await sendMessage({
      context: "question",
      questionId: ids.secondQuestionId,
    });

    expect(prompt).not.toContain(draftQuestion.questionText);
  });
});
