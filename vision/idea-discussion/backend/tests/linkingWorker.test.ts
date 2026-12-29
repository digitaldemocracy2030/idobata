/**
 * linkingWorker のユニットテスト
 *
 * 目的: linkQuestionToAllItems の N+1 DB アクセスが解消されていることを検証する。
 *       resolveStageConfig と SharpQuestion.findById がそれぞれ1回のみ呼ばれることを確認する。
 *       linkItemToQuestions がリンク付けの後に、抽出元のスレッドへ更新を通知することも確認する。
 *       判定の LLM を待つ間に論点が削除された場合は、保存したリンクを消すことも確認する（issue #276）。
 *       新しい意見を、取り下げた論点に結び付けないことも確認する（issue #272）。
 * 注意: DB・LLM・pipelineConfigService をモックして外部依存を排除している。
 */

import { beforeEach, describe, expect, test, vi } from "vitest";

// DB モデルのモック
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    findById: vi.fn(),
    find: vi.fn(),
    // 論点の状態は、下の setQuestionState で決める
    exists: vi.fn(),
  },
}));
vi.mock("../models/Problem.js", () => ({
  default: {
    find: vi.fn(),
    findById: vi.fn(),
    exists: vi.fn(async (filter: { _id: unknown }) => ({ _id: filter._id })),
  },
}));
vi.mock("../models/Solution.js", () => ({
  default: {
    find: vi.fn(),
    findById: vi.fn(),
    exists: vi.fn(async (filter: { _id: unknown }) => ({ _id: filter._id })),
  },
}));
vi.mock("../models/QuestionLink.js", () => ({
  default: { findOneAndUpdate: vi.fn(), deleteOne: vi.fn() },
}));

// LLM サービスのモック
vi.mock("../services/llmService.js", () => ({
  callLLM: vi.fn(),
}));

// pipelineConfigService のモック
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn(),
}));

// Socket サービスのモック（emitExtractionUpdate は副作用のため無視）
vi.mock("../services/socketService.js", () => ({
  emitExtractionUpdate: vi.fn(),
}));

import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import { callLLM } from "../services/llmService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import { emitExtractionUpdate } from "../services/socketService.js";
import {
  linkItemToQuestions,
  linkQuestionToAllItems,
} from "../workers/linkingWorker.js";

/**
 * SharpQuestion.exists の偽物を、論点の今の状態から作る
 *
 * 注意: 結び付けは、論点が取り下げられていないこと（status が withdrawn の論点を探す）と、
 *       削除されていないこと（削除の印の無い論点を探す）を、別々の条件で確かめる。
 * @param state.deleted - 論点が削除済み
 * @param state.deletionStarted - 論点は残っているが、削除の印（deletionStartedAt）が付いている
 */
const setQuestionState = (state: {
  deleted?: boolean;
  deletionStarted?: boolean;
}) => {
  vi.mocked(SharpQuestion.exists).mockImplementation(((
    filter: Record<string, unknown>
  ) => {
    const found = { _id: filter._id };
    if (state.deleted) return Promise.resolve(null);
    if (filter.status === "withdrawn") return Promise.resolve(null);
    if ("deletionStartedAt" in filter && state.deletionStarted) {
      return Promise.resolve(null);
    }
    return Promise.resolve(found);
  }) as never);
};

// 既定では、リンクを保存した後も論点が残っていて、取り下げられてもいない
beforeEach(() => {
  setQuestionState({});
});

describe("linkQuestionToAllItems", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("resolveStageConfig は問題数+解決策数に関わらず1回のみ呼ばれる", async () => {
    const テーマID = "テーマID001";
    const 質問ID = "質問ID001";

    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      _id: 質問ID,
      questionText: "どのようにすれば市民参加を促進できるか？",
      themeId: テーマID,
    });

    (Problem.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: "課題ID001", statement: "市民の関心が低い", themeId: テーマID },
      { _id: "課題ID002", statement: "情報アクセスが困難", themeId: テーマID },
    ]);

    (Solution.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: "解決策ID001",
        statement: "オンライン参加の仕組みを整備する",
        themeId: テーマID,
      },
    ]);

    (resolveStageConfig as ReturnType<typeof vi.fn>).mockResolvedValue({
      model: "テスト用モデル",
      prompt: "テスト用プロンプト",
    });

    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue({
      is_relevant: true,
      link_type: "prompts_question",
      relevanceScore: 0.9,
      rationale: "関連性が高い",
    });

    (
      QuestionLink.findOneAndUpdate as ReturnType<typeof vi.fn>
    ).mockResolvedValue({});

    await linkQuestionToAllItems(質問ID);

    // resolveStageConfig は問題2件+解決策1件=3タスクに対して1回のみ
    expect(resolveStageConfig).toHaveBeenCalledTimes(1);
    expect(resolveStageConfig).toHaveBeenCalledWith(テーマID, "linking");
  });

  test("SharpQuestion.findById は1回のみ呼ばれる", async () => {
    const テーマID = "テーマID001";
    const 質問ID = "質問ID001";

    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      _id: 質問ID,
      questionText: "どのようにすれば市民参加を促進できるか？",
      themeId: テーマID,
    });

    (Problem.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: "課題ID001", statement: "市民の関心が低い", themeId: テーマID },
      { _id: "課題ID002", statement: "情報アクセスが困難", themeId: テーマID },
    ]);

    (Solution.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    (resolveStageConfig as ReturnType<typeof vi.fn>).mockResolvedValue({
      model: "テスト用モデル",
      prompt: "テスト用プロンプト",
    });

    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue({
      is_relevant: false,
    });
    (
      QuestionLink.findOneAndUpdate as ReturnType<typeof vi.fn>
    ).mockResolvedValue({});

    await linkQuestionToAllItems(質問ID);

    // SharpQuestion.findById は最初の1回のみ（各タスクで再取得しない）
    expect(SharpQuestion.findById).toHaveBeenCalledTimes(1);
    expect(SharpQuestion.findById).toHaveBeenCalledWith(質問ID);
  });

  test("各 problem/solution に対して callLLM が呼ばれる", async () => {
    const テーマID = "テーマID001";
    const 質問ID = "質問ID001";

    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      _id: 質問ID,
      questionText: "どのようにすれば市民参加を促進できるか？",
      themeId: テーマID,
    });

    (Problem.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: "課題ID001", statement: "市民の関心が低い", themeId: テーマID },
      { _id: "課題ID002", statement: "情報アクセスが困難", themeId: テーマID },
    ]);

    (Solution.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: "解決策ID001",
        statement: "オンライン参加の仕組みを整備する",
        themeId: テーマID,
      },
    ]);

    (resolveStageConfig as ReturnType<typeof vi.fn>).mockResolvedValue({
      model: "テスト用モデル",
      prompt: "テスト用プロンプト",
    });

    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue({
      is_relevant: false,
    });
    (
      QuestionLink.findOneAndUpdate as ReturnType<typeof vi.fn>
    ).mockResolvedValue({});

    await linkQuestionToAllItems(質問ID);

    // 課題2件 + 解決策1件 = 合計3回 callLLM が呼ばれる
    expect(callLLM).toHaveBeenCalledTimes(3);
  });

  test("question.themeId が存在しない場合 → 早期リターンし DB/LLM を呼ばない", async () => {
    const 質問ID = "質問ID001";

    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      _id: 質問ID,
      questionText: "どのようにすれば市民参加を促進できるか？",
      themeId: null, // themeId なし
    });

    await linkQuestionToAllItems(質問ID);

    // themeId がないため Problem.find/Solution.find/resolveStageConfig/callLLM は呼ばれない
    expect(Problem.find).not.toHaveBeenCalled();
    expect(Solution.find).not.toHaveBeenCalled();
    expect(resolveStageConfig).not.toHaveBeenCalled();
    expect(callLLM).not.toHaveBeenCalled();
    expect(QuestionLink.findOneAndUpdate).not.toHaveBeenCalled();
  });

  test("resolveStageConfig がエラーをスローした場合 → callLLM/QuestionLink は呼ばれない", async () => {
    const テーマID = "テーマID001";
    const 質問ID = "質問ID001";

    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      _id: 質問ID,
      questionText: "どのようにすれば市民参加を促進できるか？",
      themeId: テーマID,
    });

    (Problem.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      { _id: "課題ID001", statement: "市民の関心が低い", themeId: テーマID },
    ]);

    (Solution.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    (resolveStageConfig as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("model is empty for stage=linking")
    );

    // エラーが発生してもクラッシュしない（内部でキャッチされる）
    await expect(linkQuestionToAllItems(質問ID)).resolves.toBeUndefined();

    // resolveStageConfig エラー後は callLLM/QuestionLink は呼ばれない
    expect(callLLM).not.toHaveBeenCalled();
    expect(QuestionLink.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe("linkItemToQuestions の更新通知", () => {
  const themeId = "650000000000000000000001";
  const threadId = "650000000000000000000099";

  beforeEach(() => {
    vi.clearAllMocks();
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: "質問ID001",
        questionText: "評価への納得感を高めるにはどうすればよいだろうか？",
        themeId,
      },
    ]);
    (resolveStageConfig as ReturnType<typeof vi.fn>).mockResolvedValue({
      model: "テスト用モデル",
      prompt: "テスト用プロンプト",
    });
    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue({
      is_relevant: false,
    });
  });

  test("チャットから抽出した課題は、抽出元のスレッドを指定して更新を通知すること", async () => {
    // 前提: 本人の画面が自分の発言からの抽出だと見分けられるよう、スレッドのルームにも届ける
    const problem = {
      _id: "課題ID001",
      statement: "評価基準が不透明であることが課題です。",
      themeId,
      sourceType: "chat",
      sourceOriginId: threadId,
    };
    (Problem.findById as ReturnType<typeof vi.fn>).mockResolvedValue(problem);

    await linkItemToQuestions("課題ID001", "problem");

    expect(emitExtractionUpdate).toHaveBeenCalledWith(
      themeId,
      threadId,
      "problem",
      problem
    );
  });

  test("インポートから抽出した課題は、スレッドを指定せずに更新を通知すること", async () => {
    const problem = {
      _id: "課題ID002",
      statement: "避難所の場所が分かりにくいです。",
      themeId,
      sourceType: "tweet",
      sourceOriginId: "650000000000000000000077",
    };
    (Problem.findById as ReturnType<typeof vi.fn>).mockResolvedValue(problem);

    await linkItemToQuestions("課題ID002", "problem");

    expect(emitExtractionUpdate).toHaveBeenCalledWith(
      themeId,
      null,
      "problem",
      problem
    );
  });

  test("テーマに論点が1件もなくても、更新した課題を通知すること（issue #284）", async () => {
    // 前提: 論点がまだ作られていないテーマで、チャットから既存の課題の文を更新した
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    const problem = {
      _id: "課題ID003",
      statement: "バスの本数が少なく、通院に困っています。",
      themeId,
      sourceType: "chat",
      sourceOriginId: threadId,
    };
    (Problem.findById as ReturnType<typeof vi.fn>).mockResolvedValue(problem);

    await linkItemToQuestions("課題ID003", "problem");

    // 検証: 結び付ける論点が無いので LLM は呼ばないが、画面への通知は送る
    expect(callLLM).not.toHaveBeenCalled();
    expect(emitExtractionUpdate).toHaveBeenCalledWith(
      themeId,
      threadId,
      "problem",
      problem
    );
  });

  test("論点がすべて取り下げ済みでも、更新した解決策を通知すること（issue #284）", async () => {
    // 前提: テーマの論点は1件だけで、それは取り下げ済み
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: "質問ID002",
        questionText: "地域の移動手段をどう確保するか？",
        themeId,
        status: "withdrawn",
      },
    ]);
    const solution = {
      _id: "解決策ID001",
      statement: "乗り合いタクシーを週3回運行するとよいと思います。",
      themeId,
      sourceType: "chat",
      sourceOriginId: threadId,
    };
    (Solution.findById as ReturnType<typeof vi.fn>).mockResolvedValue(solution);

    await linkItemToQuestions("解決策ID001", "solution");

    // 検証: 取り下げた論点には結び付けないが、画面への通知は送る
    expect(callLLM).not.toHaveBeenCalled();
    expect(emitExtractionUpdate).toHaveBeenCalledWith(
      themeId,
      threadId,
      "solution",
      solution
    );
  });
});

describe("linkItemToQuestions の紐付けの保存（issue #263）", () => {
  const themeId = "650000000000000000000001";

  beforeEach(() => {
    vi.clearAllMocks();
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: "質問ID001",
        questionText:
          "現状は在宅勤務の通信費を会社が負担しているが、それが自己負担になるのは望ましいだろうか？",
        themeId,
      },
    ]);
    (resolveStageConfig as ReturnType<typeof vi.fn>).mockResolvedValue({
      model: "テスト用モデル",
      prompt: "テスト用プロンプト",
    });
    (Problem.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      _id: "課題ID001",
      statement: "在宅勤務の通信費を自己負担にすると、家計を圧迫します。",
      themeId,
      sourceType: "chat",
      sourceOriginId: "650000000000000000000099",
    });
  });

  /** 保存した紐付けの内容（findOneAndUpdate の更新内容）を返す */
  const savedLink = () =>
    (QuestionLink.findOneAndUpdate as ReturnType<typeof vi.fn>).mock
      .calls[0][1];

  test("LLM が関連ありとした紐付けは、関連度が閾値未満でも、その関連度のまま保存すること", async () => {
    // 前提: 閾値は読む側でかけるため、保存時には除かない
    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue({
      is_relevant: true,
      link_type: "prompts_question",
      relevanceScore: 0.5,
      rationale: "通信費の負担に触れている",
    });

    await linkItemToQuestions("課題ID001", "problem");

    expect(savedLink().relevanceScore).toBe(0.5);
  });

  test.each([
    {
      condition: "関連度を返さない",
      response: { is_relevant: true, link_type: "prompts_question" },
    },
    {
      condition: "関連度が 0〜1 の範囲外",
      response: {
        is_relevant: true,
        link_type: "prompts_question",
        relevanceScore: 90,
      },
    },
    {
      condition: "関連度が数値でない",
      response: {
        is_relevant: true,
        link_type: "prompts_question",
        relevanceScore: "高い",
      },
    },
    {
      condition: '関連ありかどうかが真偽値でない（文字列の "false"）',
      response: {
        is_relevant: "false",
        link_type: "prompts_question",
        relevanceScore: 0.9,
      },
    },
  ])(
    "LLM の応答の形が不正（$condition）なら、紐付けを保存しないこと",
    async ({ response }) => {
      // 前提: 不正な応答を保存すると、関連度の基準をすり抜けたり、関連なしの判定が関連ありとして扱われたりする
      (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue(response);

      await linkItemToQuestions("課題ID001", "problem");

      expect(QuestionLink.findOneAndUpdate).not.toHaveBeenCalled();
    }
  );

  test.each([
    { itemType: "problem" as const, expected: "prompts_question" },
    { itemType: "solution" as const, expected: "answers_question" },
  ])(
    "$itemType の紐付けは、LLM が返した関係の種類にかかわらず $expected として保存すること",
    async ({ itemType, expected }) => {
      // 前提: 関係の種類は課題か解決策かで決まる。実際の LLM は、課題にも answers_question を返すことがあった
      const item = {
        _id: "意見ID001",
        statement: "在宅勤務の通信費を自己負担にすると、家計を圧迫します。",
        themeId,
        sourceType: "chat",
        sourceOriginId: "650000000000000000000099",
      };
      (Problem.findById as ReturnType<typeof vi.fn>).mockResolvedValue(item);
      (Solution.findById as ReturnType<typeof vi.fn>).mockResolvedValue(item);
      (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue({
        is_relevant: true,
        link_type:
          expected === "prompts_question"
            ? "answers_question"
            : "prompts_question",
        relevanceScore: 0.9,
        rationale: "通信費の負担に直接触れている",
      });

      await linkItemToQuestions("意見ID001", itemType);

      expect(savedLink().linkType).toBe(expected);
    }
  );

  test("判定の形（真偽値・関係の種類・関連度）を JSON Schema で LLM に指定すること", async () => {
    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue({
      is_relevant: false,
      link_type: null,
      relevanceScore: 0.1,
      rationale: "別の問題を述べている",
    });

    await linkItemToQuestions("課題ID001", "problem");

    // 検証: LLM 呼び出しの4番目の引数で、判定の各項目の型と範囲を指定している
    const [, , , options] = (callLLM as ReturnType<typeof vi.fn>).mock.calls[0];
    const { properties, required } = options.jsonSchema.schema;
    expect(properties.is_relevant).toEqual({ type: "boolean" });
    expect(properties.relevanceScore).toMatchObject({ type: "number" });
    expect(required).toEqual(
      expect.arrayContaining(["is_relevant", "link_type", "relevanceScore"])
    );
  });

  test("判定の形を、Anthropic（Claude）のプロバイダーも受け付ける JSON Schema で指定すること", async () => {
    // 前提: Anthropic の structured outputs は、type に null を含む配列と enum の組み合わせ、
    //       数値の制約（minimum / maximum）を受け付けず、400 エラーを返す（issue #269）
    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue({
      is_relevant: false,
      link_type: null,
      relevanceScore: 0.1,
      rationale: "別の問題を述べている",
    });

    await linkItemToQuestions("課題ID001", "problem");

    const [, , , options] = (callLLM as ReturnType<typeof vi.fn>).mock.calls[0];
    const { properties } = options.jsonSchema.schema;
    // 検証: 関係の種類は「2種類の文字列のどれか」または null を、anyOf で表している
    expect(properties.link_type).toEqual({
      anyOf: [
        { type: "string", enum: ["prompts_question", "answers_question"] },
        { type: "null" },
      ],
    });
    // 検証: 関連度の範囲（0〜1）は、スキーマではなく応答の検証で確かめる
    expect(properties.relevanceScore).not.toHaveProperty("minimum");
    expect(properties.relevanceScore).not.toHaveProperty("maximum");
  });

  test("LLM が関連なしとした紐付けは、保存しないこと", async () => {
    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue({
      is_relevant: false,
      link_type: null,
      relevanceScore: 0.2,
      rationale: "別の問題を述べている",
    });

    await linkItemToQuestions("課題ID001", "problem");

    expect(QuestionLink.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe("判定の途中で論点が削除された場合（issue #276）", () => {
  const themeId = "650000000000000000000001";
  const questionId = "650000000000000000000011";
  const problemId = "650000000000000000000021";

  beforeEach(() => {
    vi.clearAllMocks();
    // 前提: 下書きの論点と、テーマの課題が1件ある。LLM は関連ありと判定する
    vi.mocked(SharpQuestion.findById).mockResolvedValue({
      _id: questionId,
      questionText: "在宅勤務の日でも、上司に気軽に相談できるようにするには？",
      themeId,
    } as never);
    vi.mocked(Problem.find).mockResolvedValue([
      {
        _id: problemId,
        statement: "在宅勤務の日に、上司へ相談しづらい。",
        themeId,
      },
    ] as never);
    vi.mocked(Solution.find).mockResolvedValue([] as never);
    vi.mocked(resolveStageConfig).mockResolvedValue({
      model: "テスト用モデル",
      prompt: "テスト用プロンプト",
    } as never);
    vi.mocked(callLLM).mockResolvedValue({
      is_relevant: true,
      relevanceScore: 0.9,
      rationale: "在宅勤務の日の相談しづらさを直接述べている",
    });
    vi.mocked(QuestionLink.findOneAndUpdate).mockResolvedValue({} as never);
  });

  test("リンクを保存した時点で論点が削除されていたら、保存したリンクを消す", async () => {
    // 前提: LLM の判定を待つ間に、管理者が下書きの論点を削除した
    setQuestionState({ deleted: true });

    await linkQuestionToAllItems(questionId);

    expect(QuestionLink.deleteOne).toHaveBeenCalledWith({
      questionId,
      linkedItemId: problemId,
    });
  });

  test("リンクを保存した時点で論点の削除が始まっていたら、論点がまだ残っていても保存したリンクを消す", async () => {
    // 前提: 削除の処理がリンクを消し終えた後、論点を消す前に、このリンクが保存された。
    //       削除が始まった論点には印（deletionStartedAt）が付いている
    setQuestionState({ deletionStarted: true });

    await linkQuestionToAllItems(questionId);

    expect(QuestionLink.deleteOne).toHaveBeenCalledWith({
      questionId,
      linkedItemId: problemId,
    });
  });

  test("論点が残っていれば、保存したリンクを消さない", async () => {
    await linkQuestionToAllItems(questionId);

    expect(QuestionLink.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(QuestionLink.deleteOne).not.toHaveBeenCalled();
  });
});

describe("取り下げた論点への結び付け（issue #272）", () => {
  const themeId = "650000000000000000000001";

  test("新しい意見は、取り下げた論点には結び付けず、公開中・下書きの論点にだけ結び付ける", async () => {
    // 前提: テーマに、公開中・下書き・取り下げた論点が1件ずつある。LLM はどれにも関連ありと判定する
    vi.clearAllMocks();
    (SharpQuestion.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: "650000000000000000000011",
        questionText:
          "在宅勤務の日でも、上司に気軽に相談できるようにするには？",
        themeId,
        status: "published",
      },
      {
        _id: "650000000000000000000012",
        questionText: "在宅勤務の手当をどう決めればよいだろうか？",
        themeId,
        status: "draft",
      },
      {
        _id: "650000000000000000000013",
        questionText: "在宅勤務を廃止するべきだろうか？",
        themeId,
        status: "withdrawn",
      },
    ]);
    (resolveStageConfig as ReturnType<typeof vi.fn>).mockResolvedValue({
      model: "テスト用モデル",
      prompt: "テスト用プロンプト",
    });
    (Problem.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      _id: "650000000000000000000021",
      statement: "在宅勤務の日に、上司へ相談しづらい。",
      themeId,
      sourceType: "import",
    });
    (callLLM as ReturnType<typeof vi.fn>).mockResolvedValue({
      is_relevant: true,
      relevanceScore: 0.9,
      rationale: "在宅勤務の日の相談しづらさを述べている",
    });
    (
      QuestionLink.findOneAndUpdate as ReturnType<typeof vi.fn>
    ).mockResolvedValue({});

    await linkItemToQuestions("650000000000000000000021", "problem");

    const linkedQuestionIds = (
      QuestionLink.findOneAndUpdate as ReturnType<typeof vi.fn>
    ).mock.calls.map(([filter]) => String(filter.questionId));
    expect(linkedQuestionIds.sort()).toEqual([
      "650000000000000000000011",
      "650000000000000000000012",
    ]);
  });

  test("取り下げた論点を指定して全意見と結び付けようとしても、結び付けない", async () => {
    vi.clearAllMocks();
    (SharpQuestion.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      _id: "650000000000000000000013",
      questionText: "在宅勤務を廃止するべきだろうか？",
      themeId,
      status: "withdrawn",
    });
    (Problem.find as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        _id: "650000000000000000000021",
        statement: "在宅勤務の日に、上司へ相談しづらい。",
        themeId,
      },
    ]);
    (Solution.find as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (resolveStageConfig as ReturnType<typeof vi.fn>).mockResolvedValue({
      model: "テスト用モデル",
      prompt: "テスト用プロンプト",
    });

    await linkQuestionToAllItems("650000000000000000000013");

    expect(callLLM).not.toHaveBeenCalled();
    expect(QuestionLink.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
