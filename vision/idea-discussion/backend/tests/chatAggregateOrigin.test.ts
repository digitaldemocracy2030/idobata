/**
 * 重要論点・「その他の意見」を起点にしたチャットのテスト（issue #177 PR2）
 *
 * 目的: 参加者が重要論点の文、または「その他の意見」の要約に「私もそう思う」「自分の場合は少し違う」と反応して、
 *       対話を始められることを検証する。
 *       - 重要論点を起点にした送信は、その論点のスレッドに送る。別の論点のスレッドに送られたら拒否する
 *       - 「その他の意見」は、最新の版のグループだけを起点にできる
 *       - 後続の発言でも、起点の文を AI に渡し続ける。
 *         起点にした後で「その他の意見」の新しい版が作られ、そのグループが無くなっても、過去の版の要約を渡し続ける
 * 前提: 観測するのは、HTTP ステータス、保存されたスレッドの発言、モックした LLM（callLLM）が受け取るメッセージである。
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
  questionId: "650000000000000000000101",
  otherQuestionId: "650000000000000000000102",
  problemId: "650000000000000000000201",
  groupId: "650000000000000000000401",
  oldGroupId: "650000000000000000000402",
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
vi.mock("../models/Problem.js", () => ({ default: { findById: vi.fn() } }));
vi.mock("../models/Solution.js", () => ({ default: { findById: vi.fn() } }));
vi.mock("../models/OtherOpinions.js", () => ({
  default: { findOne: vi.fn() },
}));
vi.mock("../services/llmService.js", () => ({
  callLLM: vi.fn().mockResolvedValue("そう思った理由を教えてください。"),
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
import { OPINION_ORIGIN_INSTRUCTIONS } from "../constants/defaultPrompts.js";
import { handleNewMessageByTheme } from "../controllers/chatController.js";
import ChatThread from "../models/ChatThread.js";
import OtherOpinions from "../models/OtherOpinions.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import { callLLM } from "../services/llmService.js";

const QUESTION_TEXT =
  "評価面談が年1回で日々の成果が伝わらない現状を、納得感のある評価に変えるにはどうすればよいか？";
const OTHER_PROBLEM =
  "評価面談が年1回しかなく、日々の成果が評価に反映されにくい。";
const GROUP_SUMMARY =
  "在宅勤務の日は上司との接点が少なく、成果を伝えにくいという意見";
const OLD_GROUP_SUMMARY = "古い版の要約（今は表示されていない）";

type StoredMessage = {
  role: string;
  content: string;
  origin?: { type: string; id: unknown; reaction: string };
};

/** テーマのモック */
const mockTheme = () => {
  vi.mocked(Theme.findById).mockReturnValue({
    select: () => ({
      lean: vi.fn().mockResolvedValue({ _id: ids.themeId }),
    }),
  } as never);
};

/** 重要論点の findById(...).lean() のモック。登録した ID だけを返す */
const mockQuestions = (
  docs: Record<string, { questionText: string; themeId: string }>
) => {
  vi.mocked(SharpQuestion.findById).mockImplementation(((id: string) => ({
    lean: vi
      .fn()
      .mockResolvedValue(
        docs[String(id)] ? { _id: String(id), ...docs[String(id)] } : null
      ),
  })) as never);
};

/**
 * 「その他の意見」の版を登録し、findOne の検索条件に応じて返す
 * - groups._id を指定した検索: そのグループを含む版のうち最新のもの
 * - テーマだけの検索: 最新の版
 */
const mockOtherOpinionsVersions = (
  versions: Array<{
    version: number;
    groups: { _id: string; summary: string; problemIds: string[] }[];
  }>
) => {
  vi.mocked(OtherOpinions.findOne).mockImplementation(((
    filter: Record<string, unknown>
  ) => {
    const groupId = filter["groups._id"];
    const matched = versions.filter(
      (v) =>
        groupId === undefined ||
        v.groups.some((g) => String(g._id) === String(groupId))
    );
    const latest = [...matched].sort((a, b) => b.version - a.version)[0];
    const doc = latest ? { themeId: ids.themeId, ...latest } : null;
    return {
      lean: vi.fn().mockResolvedValue(doc),
      sort: () => ({ lean: vi.fn().mockResolvedValue(doc) }),
    };
  }) as never);
};

/** 佐藤さん本人のスレッド */
let thread: {
  _id: string;
  themeId: { toString: () => string };
  questionId?: string;
  userId: string;
  messages: StoredMessage[];
  save: ReturnType<typeof vi.fn>;
};

/** チャットのメッセージを送り、レスポンスのモックを返す（既定は重要論点のスレッドへの送信） */
const send = async (body: Record<string, unknown>) => {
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
        questionId: ids.questionId,
        context: "question",
        ...body,
      },
    } as unknown as Request,
    res as unknown as Response
  );
  return res;
};

/** テーマ全体のスレッドへ送る（テーマ詳細ページの「その他の意見」から始める場合） */
const sendToThemeThread = (body: Record<string, unknown>) =>
  send({ context: undefined, questionId: undefined, ...body });

/** LLM が受け取ったメッセージの内容を1つの文字列で返す */
const llmInput = (): string => {
  const llmMessages = vi.mocked(callLLM).mock.calls[0][0] as {
    content: string;
  }[];
  return llmMessages.map((m) => m.content).join("\n");
};

beforeEach(() => {
  vi.clearAllMocks();
  thread = {
    _id: ids.threadId,
    themeId: { toString: () => ids.themeId },
    questionId: ids.questionId,
    userId: ids.userId,
    messages: [],
    save: vi.fn().mockResolvedValue(undefined),
  };
  vi.mocked(ChatThread.findById).mockResolvedValue(thread as never);
  mockQuestions({
    [ids.questionId]: { questionText: QUESTION_TEXT, themeId: ids.themeId },
    [ids.otherQuestionId]: {
      questionText: "会議を短くするにはどうすればよいか？",
      themeId: ids.themeId,
    },
  });
  vi.mocked(SharpQuestion.find).mockReturnValue({
    lean: vi.fn().mockResolvedValue([]),
  } as never);
  vi.mocked(QuestionLink.aggregate).mockResolvedValue([]);
  vi.mocked(Problem.findById).mockReturnValue({
    lean: vi
      .fn()
      .mockResolvedValue({ statement: OTHER_PROBLEM, themeId: ids.themeId }),
  } as never);
  // 前提: 「その他の意見」の最新の版（2）には groupId のグループだけがあり、
  // 古い版（1）には oldGroupId のグループがあった
  mockOtherOpinionsVersions([
    {
      version: 1,
      groups: [
        { _id: ids.oldGroupId, summary: OLD_GROUP_SUMMARY, problemIds: [] },
      ],
    },
    {
      version: 2,
      groups: [{ _id: ids.groupId, summary: GROUP_SUMMARY, problemIds: [] }],
    },
  ]);
  mockTheme();
});

describe("重要論点を起点に対話を始める", () => {
  test("重要論点に反応して始められ、論点の文と反応別の指示を AI に渡すこと", async () => {
    const res = await send({
      origin: { type: "question", id: ids.questionId, reaction: "agree" },
    });

    expect(res.status).toHaveBeenCalledWith(200);
    const userMessage = thread.messages.find((m) => m.role === "user");
    expect(userMessage?.content).toBe("私もそう思う");
    expect(userMessage?.origin?.type).toBe("question");
    expect(String(userMessage?.origin?.id)).toBe(ids.questionId);
    const input = llmInput();
    expect(input).toContain(QUESTION_TEXT);
    expect(input).toContain(OPINION_ORIGIN_INSTRUCTIONS.agree);
  });

  test("別の論点のスレッドに送られた場合は 400 で拒否すること", async () => {
    // 重要論点を起点にした対話は、その論点のスレッドで行う（抽出した意見がその論点の対話に入るように）

    const res = await send({
      origin: { type: "question", id: ids.otherQuestionId, reaction: "agree" },
    });

    expect(res.status).toHaveBeenCalledWith(400);
    expect(callLLM).not.toHaveBeenCalled();
  });

  test("テーマ全体のスレッドに送られた場合は 400 で拒否すること", async () => {
    const res = await sendToThemeThread({
      origin: { type: "question", id: ids.questionId, reaction: "agree" },
    });

    expect(res.status).toHaveBeenCalledWith(400);
    expect(callLLM).not.toHaveBeenCalled();
  });

  test("別のテーマの重要論点を起点にした場合は 404 で拒否すること", async () => {
    mockQuestions({
      [ids.questionId]: {
        questionText: QUESTION_TEXT,
        themeId: ids.otherThemeId,
      },
    });

    const res = await send({
      origin: { type: "question", id: ids.questionId, reaction: "agree" },
    });

    expect(res.status).toHaveBeenCalledWith(404);
    expect(callLLM).not.toHaveBeenCalled();
  });
});

describe("「その他の意見」を起点に対話を始める", () => {
  beforeEach(() => {
    thread.questionId = undefined;
  });

  test("最新の版の要約に反応して始められ、要約の文と反応別の指示を AI に渡すこと", async () => {
    const res = await sendToThemeThread({
      origin: { type: "otherOpinion", id: ids.groupId, reaction: "differ" },
    });

    expect(res.status).toHaveBeenCalledWith(200);
    const userMessage = thread.messages.find((m) => m.role === "user");
    expect(userMessage?.content).toBe("自分の場合は少し違う");
    expect(userMessage?.origin?.type).toBe("otherOpinion");
    expect(String(userMessage?.origin?.id)).toBe(ids.groupId);
    const input = llmInput();
    expect(input).toContain(GROUP_SUMMARY);
    expect(input).toContain(OPINION_ORIGIN_INSTRUCTIONS.differ);
  });

  test("最新の版に無いグループを起点にした場合は 404 で拒否すること", async () => {
    const res = await sendToThemeThread({
      origin: { type: "otherOpinion", id: ids.oldGroupId, reaction: "agree" },
    });

    expect(res.status).toHaveBeenCalledWith(404);
    expect(callLLM).not.toHaveBeenCalled();
    expect(input()).not.toContain(OLD_GROUP_SUMMARY);
  });

  test("「その他の意見」がまだ生成されていないテーマでは 404 で拒否すること", async () => {
    mockOtherOpinionsVersions([]);

    const res = await sendToThemeThread({
      origin: { type: "otherOpinion", id: ids.groupId, reaction: "agree" },
    });

    expect(res.status).toHaveBeenCalledWith(404);
    expect(callLLM).not.toHaveBeenCalled();
  });
});

describe("起点を付けずに続けて送った発言", () => {
  test("直近の起点が重要論点なら、その文を AI に渡し続けること", async () => {
    thread.messages.push(
      {
        role: "user",
        content: "私もそう思う",
        origin: { type: "question", id: ids.questionId, reaction: "agree" },
      },
      { role: "assistant", content: "そう思った理由を教えてください。" }
    );

    const res = await send({ message: "面談が少ないと上司と話す機会がない" });

    expect(res.status).toHaveBeenCalledWith(200);
    expect(llmInput()).toContain(OPINION_ORIGIN_INSTRUCTIONS.agree);
  });

  test("起点にしたグループが「その他の意見」の新しい版で無くなっても、過去の版の要約を AI に渡し続けること", async () => {
    // 前提: 古い版の要約に反応して始めた後で、新しい版が作られ、そのグループは無くなった
    thread.questionId = undefined;
    thread.messages.push(
      {
        role: "user",
        content: "自分の場合は少し違う",
        origin: {
          type: "otherOpinion",
          id: ids.oldGroupId,
          reaction: "differ",
        },
      },
      { role: "assistant", content: "どこが違うか教えてください。" }
    );

    const res = await sendToThemeThread({
      message: "私の部署では在宅でも毎日短い報告をしています",
    });

    expect(res.status).toHaveBeenCalledWith(200);
    const input = llmInput();
    expect(input).toContain(OLD_GROUP_SUMMARY);
    expect(input).toContain(OPINION_ORIGIN_INSTRUCTIONS.differ);
  });
});

/** LLM が呼ばれていない場合は空文字を返す（呼ばれていないことの検証と併用する） */
function input(): string {
  return vi.mocked(callLLM).mock.calls.length > 0 ? llmInput() : "";
}
