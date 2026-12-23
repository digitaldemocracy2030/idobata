/**
 * 重要論点の作り直し（questionSetService の regenerateQuestions、issue #293）のテスト
 *
 * 目的: 再生成で論点が積み上がらないよう、生成した論点で古い下書きを置き換えることを検証する。
 *       - 生成に成功したら、今回保存した論点以外の下書きを削除する。公開中・取り下げた論点には触れない
 *       - 生成に失敗したら、古い下書きを残す
 *       - 同じテーマで論点のセットの操作が進行中なら、作り直しを断る。期限を過ぎた操作中の印は無いものとして扱う
 *       - 成功しても失敗しても、操作中の印を外す。印を外すのに失敗しても、生成の結果・元のエラーは変えない
 *       - 削除するのは、この生成を始める前からあった下書きだけにする（期限切れの印で後から始まった生成の下書きを消さない）
 * 前提: テーマと重要論点のモデルは、メモリ上のデータを条件で検索・更新する簡易版に置き換える。
 *       論点の生成（LLM を使う）と、下書きの削除（ひもづくデータの削除）はモックする。
 *       下書きの削除のモックは、メモリ上の論点を消す。
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  oldDraftId: "650000000000000000000011",
  anotherOldDraftId: "650000000000000000000012",
  publishedId: "650000000000000000000013",
  legacyId: "650000000000000000000014",
  withdrawnId: "650000000000000000000015",
  otherThemeDraftId: "650000000000000000000016",
  newDraftId: "650000000000000000000021",
}));

type StoredTheme = { _id: string; questionSetLockedAt?: Date | null };
type StoredQuestion = {
  _id: string;
  themeId: string;
  status?: "draft" | "published" | "withdrawn";
  createdAt: Date;
};
const store = vi.hoisted(() => ({
  theme: null as StoredTheme | null,
  questions: [] as StoredQuestion[],
}));

/**
 * 検索条件に文書が当てはまるかを判定する
 * （このテストで使う、値の一致・null（未設定を含む）・$nin・$lt・$or だけに対応）
 */
const matches = vi.hoisted(() => {
  const matchesCondition = (
    doc: Record<string, unknown>,
    condition: Record<string, unknown>
  ): boolean =>
    Object.entries(condition).every(([key, expected]) => {
      if (key === "$or") {
        return (expected as Record<string, unknown>[]).some((sub) =>
          matchesCondition(doc, sub)
        );
      }
      const actual = doc[key];
      if (expected === null) {
        return actual === null || actual === undefined;
      }
      if (expected instanceof Date) {
        return (
          actual instanceof Date && actual.getTime() === expected.getTime()
        );
      }
      if (typeof expected === "object" && "$nin" in expected) {
        return !(expected as { $nin: unknown[] }).$nin
          .map(String)
          .includes(String(actual));
      }
      if (typeof expected === "object" && "$lt" in expected) {
        return (
          actual instanceof Date &&
          actual.getTime() < (expected as { $lt: Date }).$lt.getTime()
        );
      }
      return String(actual) === String(expected);
    });
  return matchesCondition;
});

/** Mongoose のクエリを模したオブジェクトを返す（select().lean() を連鎖させても同じ値が得られる） */
const queryResolvingTo = vi.hoisted(() => (value: unknown) => {
  const query = {
    select: () => query,
    lean: () => query,
    // biome-ignore lint/suspicious/noThenProperty: Mongoose のクエリは thenable なので再現する
    then: (resolve: (value: unknown) => unknown) => resolve(value),
  };
  return query;
});

/** 条件に当てはまればテーマを更新する（Theme.updateOne の簡易版） */
const updateStoredTheme = vi.hoisted(
  () =>
    async (
      condition: Record<string, unknown>,
      update: { $set: Partial<StoredTheme> }
    ) => {
      const theme =
        store.theme && matches(store.theme, condition) ? store.theme : null;
      if (theme) Object.assign(theme, update.$set);
      return { matchedCount: theme ? 1 : 0 };
    }
);

vi.mock("../models/Theme.js", () => ({
  default: {
    updateOne: vi.fn(updateStoredTheme),
    exists: vi.fn((condition: Record<string, unknown>) =>
      queryResolvingTo(
        store.theme && matches(store.theme, condition)
          ? { _id: store.theme._id }
          : null
      )
    ),
  },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    find: vi.fn((condition: Record<string, unknown>) =>
      queryResolvingTo(
        store.questions.filter((question) => matches(question, condition))
      )
    ),
  },
}));
vi.mock("../workers/questionGenerator.js", () => ({
  generateSharpQuestions: vi.fn(),
}));
vi.mock("../services/questionDraftService.js", () => ({
  deleteDraftQuestionWithRelatedData: vi.fn(
    async (themeId: string, questionId: string) => {
      store.questions = store.questions.filter(
        (question) =>
          !(question._id === questionId && question.themeId === themeId)
      );
      return true;
    }
  ),
}));

import Theme from "../models/Theme.js";
import { deleteDraftQuestionWithRelatedData } from "../services/questionDraftService.js";
import {
  QUESTION_SET_LOCK_TTL_MS,
  regenerateQuestions,
} from "../services/questionSetService.js";
import { generateSharpQuestions } from "../workers/questionGenerator.js";

/** メモリ上に残っている論点の ID の一覧 */
const remainingQuestionIds = () =>
  store.questions.map((question) => question._id).sort();

beforeEach(() => {
  vi.clearAllMocks();
  // 前提: テーマには、古い下書き2件・公開中・状態を持たない既存の論点・取り下げた論点が1件ずつある。
  //       別のテーマにも下書きが1件ある。生成は進行中ではない
  store.theme = { _id: fixtures.themeId, questionSetLockedAt: null };
  // 既存の論点は、いずれもこの生成より前（2026年12月1日）に作られた
  const createdAt = new Date("2026-12-01T10:00:00+09:00");
  store.questions = [
    {
      _id: fixtures.oldDraftId,
      themeId: fixtures.themeId,
      status: "draft",
      createdAt,
    },
    {
      _id: fixtures.anotherOldDraftId,
      themeId: fixtures.themeId,
      status: "draft",

      createdAt,
    },
    {
      _id: fixtures.publishedId,
      themeId: fixtures.themeId,
      status: "published",

      createdAt,
    },
    { _id: fixtures.legacyId, themeId: fixtures.themeId, createdAt },
    {
      _id: fixtures.withdrawnId,
      themeId: fixtures.themeId,
      status: "withdrawn",

      createdAt,
    },
    {
      _id: fixtures.otherThemeDraftId,
      themeId: "650000000000000000000002",
      status: "draft",

      createdAt,
    },
  ];
  // 前提: 生成すると、新しい下書きが1件保存される
  vi.mocked(generateSharpQuestions).mockImplementation(async (themeId) => {
    store.questions.push({
      _id: fixtures.newDraftId,
      themeId,
      status: "draft",
      createdAt: new Date(),
    });
    return [fixtures.newDraftId];
  });
});

describe("regenerateQuestions（作り直し）", () => {
  test("生成に成功すると、今回保存した論点以外の下書きを削除し、公開中・取り下げた論点と別のテーマの論点は残す", async () => {
    const result = await regenerateQuestions(fixtures.themeId);

    expect(result).toEqual({
      kind: "done",
      savedCount: 1,
      replacedDraftCount: 2,
    });
    expect(remainingQuestionIds()).toEqual(
      [
        fixtures.publishedId,
        fixtures.legacyId,
        fixtures.withdrawnId,
        fixtures.otherThemeDraftId,
        fixtures.newDraftId,
      ].sort()
    );
  });

  test("今回の生成で、文が同じ既存の下書きが返ったときは、その下書きを削除しない", async () => {
    // 前提: 生成した論点の1つが、古い下書きと同じ文だった（upsert で既存の下書きが当たった）
    vi.mocked(generateSharpQuestions).mockResolvedValueOnce([
      fixtures.oldDraftId,
    ]);

    const result = await regenerateQuestions(fixtures.themeId);

    expect(result).toEqual({
      kind: "done",
      savedCount: 1,
      replacedDraftCount: 1,
    });
    expect(remainingQuestionIds()).toContain(fixtures.oldDraftId);
    expect(remainingQuestionIds()).not.toContain(fixtures.anotherOldDraftId);
  });

  test("削除しようとした下書きが、その間に公開されていたら、数えずに残す", async () => {
    // 前提: 古い下書きの1件は、削除の直前に別の管理者が公開した
    vi.mocked(deleteDraftQuestionWithRelatedData).mockResolvedValueOnce(false);

    const result = await regenerateQuestions(fixtures.themeId);

    expect(result).toEqual({
      kind: "done",
      savedCount: 1,
      replacedDraftCount: 1,
    });
  });

  test("生成に失敗したら、古い下書きを残して例外を投げ、操作中の印を外す", async () => {
    vi.mocked(generateSharpQuestions).mockRejectedValueOnce(
      new Error("重要論点を1件も保存できませんでした")
    );

    await expect(regenerateQuestions(fixtures.themeId)).rejects.toThrow(
      "重要論点を1件も保存できませんでした"
    );
    expect(remainingQuestionIds()).toContain(fixtures.oldDraftId);
    expect(remainingQuestionIds()).toContain(fixtures.anotherOldDraftId);
    expect(store.theme?.questionSetLockedAt).toBeNull();
  });

  test("古い下書きの削除に失敗したら、例外を投げ、操作中の印を外す", async () => {
    vi.mocked(deleteDraftQuestionWithRelatedData).mockRejectedValueOnce(
      new Error("DB への接続が切れました")
    );

    await expect(regenerateQuestions(fixtures.themeId)).rejects.toThrow(
      "DB への接続が切れました"
    );
    expect(store.theme?.questionSetLockedAt).toBeNull();
  });

  test("この生成を始めた後に、ほかの生成が保存した下書きは削除しない", async () => {
    // 前提: この生成の途中で印の期限が切れ、後から始まった別の生成が下書きを保存した
    const laterDraftId = "650000000000000000000022";
    vi.mocked(generateSharpQuestions).mockImplementationOnce(
      async (themeId) => {
        store.questions.push(
          {
            _id: fixtures.newDraftId,
            themeId,
            status: "draft",
            createdAt: new Date(),
          },
          { _id: laterDraftId, themeId, status: "draft", createdAt: new Date() }
        );
        return [fixtures.newDraftId];
      }
    );

    await regenerateQuestions(fixtures.themeId);

    // 検証: 生成を始める前からあった下書きは消え、後から保存された下書きは残る
    expect(remainingQuestionIds()).toContain(laterDraftId);
    expect(remainingQuestionIds()).not.toContain(fixtures.oldDraftId);
  });

  test("印を外すのに失敗しても、作り直しの結果を返す", async () => {
    // 前提: 印を付ける更新は成功し、外す更新だけが DB の障害で失敗する
    vi.mocked(Theme.updateOne)
      .mockImplementationOnce(updateStoredTheme as never)
      .mockRejectedValueOnce(new Error("DB への接続が切れました"));

    const result = await regenerateQuestions(fixtures.themeId);

    expect(result).toEqual({
      kind: "done",
      savedCount: 1,
      replacedDraftCount: 2,
    });
  });

  test("生成に失敗し、印を外すのにも失敗したときは、生成の失敗を伝える", async () => {
    vi.mocked(generateSharpQuestions).mockRejectedValueOnce(
      new Error("重要論点を1件も保存できませんでした")
    );
    vi.mocked(Theme.updateOne)
      .mockImplementationOnce(updateStoredTheme as never)
      .mockRejectedValueOnce(new Error("DB への接続が切れました"));

    await expect(regenerateQuestions(fixtures.themeId)).rejects.toThrow(
      "重要論点を1件も保存できませんでした"
    );
  });

  test("成功した後も、操作中の印を外す", async () => {
    await regenerateQuestions(fixtures.themeId);

    expect(store.theme?.questionSetLockedAt).toBeNull();
  });

  test("操作中の印を付けてから生成する（生成の間は印がある）", async () => {
    let startedAtDuringGeneration: Date | null | undefined;
    vi.mocked(generateSharpQuestions).mockImplementationOnce(async () => {
      startedAtDuringGeneration = store.theme?.questionSetLockedAt;
      return [fixtures.newDraftId];
    });

    await regenerateQuestions(fixtures.themeId);

    expect(startedAtDuringGeneration).toBeInstanceOf(Date);
  });
});

describe("regenerateQuestions（同時実行）", () => {
  test("期限内の操作中の印があれば、生成せずに inProgress を返し、印も下書きも変えない", async () => {
    // 前提: 1分前に別の生成が始まっている
    const startedAt = new Date(Date.now() - 60 * 1000);
    store.theme = {
      _id: fixtures.themeId,
      questionSetLockedAt: startedAt,
    };

    const result = await regenerateQuestions(fixtures.themeId);

    expect(result).toEqual({ kind: "inProgress" });
    expect(generateSharpQuestions).not.toHaveBeenCalled();
    expect(store.theme.questionSetLockedAt).toBe(startedAt);
    expect(remainingQuestionIds()).toContain(fixtures.oldDraftId);
  });

  test("期限を過ぎた操作中の印は無いものとして扱い、生成する", async () => {
    // 前提: 期限より1分前に始まった生成の印が、サーバーの停止などで残っている
    store.theme = {
      _id: fixtures.themeId,
      questionSetLockedAt: new Date(
        Date.now() - QUESTION_SET_LOCK_TTL_MS - 60 * 1000
      ),
    };

    const result = await regenerateQuestions(fixtures.themeId);

    expect(result.kind).toBe("done");
    expect(generateSharpQuestions).toHaveBeenCalledWith(fixtures.themeId);
  });

  test("テーマが無ければ、生成せずに themeNotFound を返す", async () => {
    store.theme = null;

    const result = await regenerateQuestions(fixtures.themeId);

    expect(result).toEqual({ kind: "themeNotFound" });
    expect(generateSharpQuestions).not.toHaveBeenCalled();
  });
});
