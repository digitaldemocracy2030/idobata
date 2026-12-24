/**
 * 政策ドラフト・ダイジェストの生成と一覧のテスト
 *
 * 目的: 次の仕様を検証する。
 *       - 政策ドラフトの生成で「生の声（引用など）を取り入れる」よう LLM に指示する
 *       - 政策ドラフト・ダイジェストの一覧（公開 API）に、テーマのすべての論点の分を含める
 *       - 取り下げた論点（issue #272）の分は、一覧に含めない（取り下げた論点はレポート類の対象から外す）
 * 前提: Mongoose モデルと LLM 呼び出しはモックする。
 */
import type { Request, Response } from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";

const ids = vi.hoisted(() => ({
  openThemeId: "650000000000000000000002",
  firstQuestionId: "650000000000000000000101",
  secondQuestionId: "650000000000000000000102",
}));

vi.mock("../models/Theme.js", () => ({
  default: {
    findById: vi.fn((themeId: string) => ({
      select: () => ({
        lean: vi.fn().mockResolvedValue({ _id: themeId }),
      }),
    })),
  },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: { findById: vi.fn(), find: vi.fn() },
}));
vi.mock("../models/QuestionLink.js", () => ({
  default: { find: vi.fn().mockResolvedValue([]) },
}));
vi.mock("../models/Problem.js", () => ({
  default: { find: vi.fn().mockResolvedValue([]) },
}));
vi.mock("../models/Solution.js", () => ({
  default: { find: vi.fn().mockResolvedValue([]) },
}));
vi.mock("../models/PolicyDraft.js", () => {
  const PolicyDraftMock = vi.fn(
    class {
      _id = "政策ドラフトID";
      save = vi.fn().mockResolvedValue(undefined);
    }
  );
  return { default: Object.assign(PolicyDraftMock, { find: vi.fn() }) };
});
vi.mock("../models/DigestDraft.js", () => ({
  default: { find: vi.fn() },
}));
// 接続先の段のモデル。OpenRouter で段のモデルを登録していない状態（ステージの既定モデルを返す。Issue #552）
vi.mock("../services/llmConnectionService.js", () => ({
  resolveTierModel: vi.fn(
    async (_tier: string, openRouterDefault: string) => openRouterDefault
  ),
}));
vi.mock("../services/llmService.js", () => ({
  callLLM: vi.fn().mockResolvedValue({
    title: "評価制度の改善に向けて",
    content: "## ビジョンレポート\n...\n## 解決手段レポート\n...",
  }),
}));
import { getDigestDraftsByTheme } from "../controllers/digestController.js";
import { getPolicyDraftsByTheme } from "../controllers/policyController.js";
import DigestDraft from "../models/DigestDraft.js";
import PolicyDraft from "../models/PolicyDraft.js";
import SharpQuestion from "../models/SharpQuestion.js";
import { callLLM } from "../services/llmService.js";
import { generatePolicyDraft } from "../workers/policyGenerator.js";

/** 政策ドラフトの生成で、LLM に渡したシステムプロンプトを返す */
const generateAndGetSystemPrompt = async (themeId: string) => {
  (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
    _id: ids.firstQuestionId,
    themeId,
    questionText: "評価への納得感を高めるにはどうすればよいだろうか？",
  });

  await generatePolicyDraft(ids.firstQuestionId);

  const messages = (callLLM as ReturnType<typeof vi.fn>).mock.calls[0][0];
  return messages.find((m: { role: string }) => m.role === "system").content;
};

/** 2つの論点それぞれの生成物を用意し、DB と同じく questionId の条件で絞って返す */
const setUpDrafts = (model: { find: unknown }, themeId: string) => {
  (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
    { _id: ids.firstQuestionId, themeId },
    { _id: ids.secondQuestionId, themeId },
  ]);
  const drafts = [
    { questionId: ids.firstQuestionId, title: "評価制度の改善に向けて" },
    { questionId: ids.secondQuestionId, title: "経理部の月末処理の負担軽減" },
  ];
  (model.find as ReturnType<typeof vi.fn>).mockImplementation(
    (filter: { questionId: { $in: unknown[] } }) => {
      const matched = drafts.filter((d) =>
        filter.questionId.$in.map(String).includes(d.questionId)
      );
      const query = {
        sort: () => query,
        populate: () => query,
        // biome-ignore lint/suspicious/noThenProperty: Mongoose のクエリは thenable なので再現する
        then: (resolve: (value: unknown) => unknown) => resolve(matched),
      };
      return query;
    }
  );
};

/** 一覧 API を呼び、返ったドラフトのタイトルを返す */
const listDraftTitles = async (
  handler: (req: Request, res: Response) => Promise<unknown>,
  themeId: string
) => {
  const json = vi.fn();
  const res = { status: vi.fn().mockReturnThis(), json };
  await handler(
    { params: { themeId } } as unknown as Request,
    res as unknown as Response
  );
  expect(res.status).toHaveBeenCalledWith(200);
  return json.mock.calls[0][0].map((d: { title: string }) => d.title);
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("政策ドラフトの生成のプロンプト", () => {
  test("生の声（引用）を取り入れるよう指示すること", async () => {
    const systemPrompt = await generateAndGetSystemPrompt(ids.openThemeId);

    expect(systemPrompt).toContain("生の声（引用など）を取り入れてください");
  });
});

describe("政策ドラフトの一覧（GET /themes/:themeId/policy-drafts）", () => {
  test("すべての論点の政策ドラフトを返すこと", async () => {
    setUpDrafts(PolicyDraft, ids.openThemeId);

    const titles = await listDraftTitles(
      getPolicyDraftsByTheme,
      ids.openThemeId
    );

    expect(titles).toHaveLength(2);
  });
});

describe("ダイジェストの一覧（GET /themes/:themeId/digest-drafts）", () => {
  test("すべての論点のダイジェストを返すこと", async () => {
    setUpDrafts(DigestDraft, ids.openThemeId);

    const titles = await listDraftTitles(
      getDigestDraftsByTheme,
      ids.openThemeId
    );

    expect(titles).toHaveLength(2);
  });
});

describe("取り下げた論点の生成物（issue #272）", () => {
  test.each([
    ["政策ドラフト", PolicyDraft, getPolicyDraftsByTheme],
    ["ダイジェスト", DigestDraft, getDigestDraftsByTheme],
  ] as const)(
    "%sの一覧に、取り下げた論点の分を含めないこと",
    async (_label, model, handler) => {
      // 前提: 2つ目の論点を管理者が取り下げた
      setUpDrafts(model, ids.openThemeId);
      (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
        { _id: ids.firstQuestionId, themeId: ids.openThemeId },
        {
          _id: ids.secondQuestionId,
          themeId: ids.openThemeId,
          status: "withdrawn",
        },
      ]);

      const titles = await listDraftTitles(handler, ids.openThemeId);

      expect(titles).toEqual(["評価制度の改善に向けて"]);
    }
  );
});
