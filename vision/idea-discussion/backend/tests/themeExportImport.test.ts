/**
 * テーマ エクスポート/インポート 型定義・バリデーション ユニットテスト
 *
 * 目的: ThemeExportData 型と validateExportData バリデーション関数の動作を検証する。
 *       - 有効なエクスポートデータは ok を返す
 *       - version/theme フィールド欠落時は err を返す
 *       - _exportId 参照整合性エラー時は err を返す
 *       - 「その他の意見」（otherOpinions）は省略可能で、材料の課題への参照を検証する
 *       - テーマの参考資料（themeDocuments）は省略可能で、資料ごとの形と合計文字数の上限を検証する
 */
import { describe, expect, test } from "vitest";
import { MAX_THEME_DOCUMENT_TOTAL_CHARS } from "../constants/themeDocuments.js";
import {
  ExportValidationError,
  type ThemeExportData,
  validateExportData,
} from "../types/themeExport.js";

/**
 * 最小限の有効なエクスポートデータを生成するヘルパー関数
 */
const createMinimalExportData = (): ThemeExportData => ({
  version: "1.0.0",
  exportedAt: "2026-01-01T00:00:00.000Z",
  theme: {
    title: "テスト用テーマ",
    description: "テスト用の説明文",
    status: "closed",
    tags: ["政策", "地域"],
    customPrompt: null,
    pipelineConfig: {},
    embeddingModel: null,
    showTransparency: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
  chatThreads: [],
  importedItems: [],
  problems: [],
  solutions: [],
  sharpQuestions: [],
  pipelineConfigChangeLogs: [],
  policyDrafts: [],
  digestDrafts: [],
  debateAnalyses: [],
  questionVisualReports: [],
  questionLinks: [],
  reportExamples: [],
  likes: [],
  otherOpinions: [],
  themeDocuments: [],
});

describe("validateExportData", () => {
  describe("正常系", () => {
    test("有効な最小限のデータで ok を返す", () => {
      // 準備
      const data = createMinimalExportData();

      // 実行
      const result = validateExportData(data);

      // 検証
      expect(result.isOk()).toBe(true);
    });

    test("全コレクションにデータがある有効なデータで ok を返す", () => {
      // 準備: chatThread -> problem/solution, sharpQuestion の参照が整合しているデータ
      const data: ThemeExportData = {
        ...createMinimalExportData(),
        chatThreads: [
          {
            _exportId: "ct_001",
            _originalId: "507f1f77bcf86cd799439011",
            userId: "ユーザー001",
            messages: [
              {
                role: "user",
                content: "地域の交通問題について意見を述べます",
                timestamp: "2026-01-01T10:00:00.000Z",
              },
            ],
            extractedProblemIds: ["p_001"],
            extractedSolutionIds: ["s_001"],
            sessionId: "セッション001",
            questionId: "q_001",
            createdAt: "2026-01-01T10:00:00.000Z",
            updatedAt: "2026-01-01T10:05:00.000Z",
          },
        ],
        problems: [
          {
            _exportId: "p_001",
            _originalId: "507f1f77bcf86cd799439012",
            statement: "公共交通の本数が少なく、高齢者の移動が困難",
            sourceOriginId: "ct_001",
            sourceType: "chat",
            originalSnippets: ["交通が不便", "バスが少ない"],
            sourceMetadata: {},
            version: 1,
            createdAt: "2026-01-01T10:01:00.000Z",
            updatedAt: "2026-01-01T10:01:00.000Z",
          },
        ],
        solutions: [
          {
            _exportId: "s_001",
            _originalId: "507f1f77bcf86cd799439013",
            statement: "デマンド型交通サービスの導入",
            sourceOriginId: "ct_001",
            sourceType: "chat",
            originalSnippets: ["デマンドバスが良い"],
            sourceMetadata: {},
            version: 1,
            createdAt: "2026-01-01T10:01:00.000Z",
            updatedAt: "2026-01-01T10:01:00.000Z",
          },
        ],
        sharpQuestions: [
          {
            _exportId: "q_001",
            _originalId: "507f1f77bcf86cd799439014",
            questionText: "どのようにすれば高齢者の移動手段を確保できるか？",
            tagLine: "移動手段の確保",
            tags: ["交通", "高齢者"],
            sourceProblemIds: ["p_001"],
            createdAt: "2026-01-02T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z",
          },
        ],
      };

      // 実行
      const result = validateExportData(data);

      // 検証
      expect(result.isOk()).toBe(true);
    });

    test("likes が含まれているデータで ok を返す", () => {
      // 準備
      const data: ThemeExportData = {
        ...createMinimalExportData(),
        sharpQuestions: [
          {
            _exportId: "q_001",
            _originalId: "507f1f77bcf86cd799439014",
            questionText: "どのようにすれば課題を解決できるか？",
            tagLine: null,
            tags: [],
            sourceProblemIds: [],
            createdAt: "2026-01-02T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z",
          },
        ],
        likes: [
          {
            _exportId: "lk_001",
            _originalId: "507f1f77bcf86cd799439015",
            userId: "ユーザー001",
            targetId: "q_001",
            targetType: "question",
            createdAt: "2026-01-03T00:00:00.000Z",
            updatedAt: "2026-01-03T00:00:00.000Z",
          },
        ],
      };

      // 実行
      const result = validateExportData(data);

      // 検証
      expect(result.isOk()).toBe(true);
    });
  });

  describe("異常系: 必須フィールド欠落", () => {
    test("version フィールドが欠落している場合は err を返す", () => {
      // 準備
      const data = createMinimalExportData();
      // @ts-expect-error: テスト目的で意図的に undefined に設定
      data.version = undefined;

      // 実行
      const result = validateExportData(data as unknown as ThemeExportData);

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("version");
      }
    });

    test("theme フィールドが欠落している場合は err を返す", () => {
      // 準備
      const data = createMinimalExportData();
      // @ts-expect-error: テスト目的で意図的に undefined に設定
      data.theme = undefined;

      // 実行
      const result = validateExportData(data as unknown as ThemeExportData);

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("theme");
      }
    });

    test("theme.title が欠落している場合は err を返す", () => {
      // 準備
      const data = createMinimalExportData();
      // @ts-expect-error: テスト目的で意図的に undefined に設定
      data.theme.title = undefined;

      // 実行
      const result = validateExportData(data as unknown as ThemeExportData);

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("theme.title");
      }
    });

    test("サポートされていない version の場合は err を返す", () => {
      // 準備
      const data = createMinimalExportData();
      // @ts-expect-error: テスト目的で不正な値を設定
      data.version = "99.0.0";

      // 実行
      const result = validateExportData(data);

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("99.0.0");
      }
    });
  });

  describe("異常系: 重要論点の状態（issue #272）", () => {
    /** 状態と取り下げの記録を指定した重要論点を1件持つデータ */
    const createDataWithQuestion = (
      question: Record<string, unknown>
    ): unknown => ({
      ...createMinimalExportData(),
      sharpQuestions: [
        {
          _exportId: "q_001",
          _originalId: "507f1f77bcf86cd799439014",
          questionText: "どのようにすれば高齢者の移動手段を確保できるか？",
          tagLine: "移動手段の確保",
          tags: [],
          sourceProblemIds: [],
          createdAt: "2026-01-02T00:00:00.000Z",
          updatedAt: "2026-01-02T00:00:00.000Z",
          ...question,
        },
      ],
    });

    test("知らない状態の重要論点があれば、書き込む前に err を返す", () => {
      const result = validateExportData(
        createDataWithQuestion({ status: "非公開" })
      );

      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("q_001");
      }
    });

    test("取り下げた重要論点に取り下げの記録が無ければ err を返す", () => {
      const result = validateExportData(
        createDataWithQuestion({ status: "withdrawn" })
      );

      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("q_001");
      }
    });

    test("取り下げの記録がそろった取り下げた重要論点と、状態の無い以前の論点は ok を返す", () => {
      const withdrawn = validateExportData(
        createDataWithQuestion({
          status: "withdrawn",
          withdrawal: {
            reason: "ほかの論点と内容が重なっているため",
            withdrawnAt: "2026-12-01T01:00:00.000Z",
            withdrawnBy: null,
          },
        })
      );
      const legacy = validateExportData(createDataWithQuestion({}));

      expect(withdrawn.isOk()).toBe(true);
      expect(legacy.isOk()).toBe(true);
    });

    test("文を伏せた記録（Issue #596）は、理由と日時がそろった、取り下げた論点のものだけを受け付ける", () => {
      const withdrawal = {
        reason: "内容を見直すため",
        withdrawnAt: "2026-12-01T01:00:00.000Z",
        withdrawnBy: null,
      };
      const redaction = {
        reason: "個人を特定できる内容が含まれていたため",
        redactedAt: "2026-12-02T01:00:00.000Z",
        redactedBy: null,
        restoredAt: null,
        restoredBy: null,
      };
      const isAccepted = (question: Record<string, unknown>) =>
        validateExportData(
          createDataWithQuestion({
            status: "withdrawn",
            withdrawal,
            ...question,
          })
        ).isOk();

      expect(isAccepted({ redaction })).toBe(true);
      expect(
        isAccepted({
          redaction: { ...redaction, restoredAt: "2026-12-03T01:00:00.000Z" },
        })
      ).toBe(true);
      // 壊れた記録を無いものとして取り込むと、伏せた文が参加者に見えるため、取り込まない
      for (const broken of [
        null,
        {},
        "伏せた",
        { ...redaction, reason: "" },
        { ...redaction, redactedAt: "いつか" },
        { ...redaction, restoredAt: "いつか" },
      ]) {
        expect(isAccepted({ redaction: broken })).toBe(false);
      }
      for (const status of ["published", undefined]) {
        expect(isAccepted({ status, redaction })).toBe(false);
      }
    });

    test("重要論点の要素が null なら、例外を投げずに err を返す（issue #283）", () => {
      const data = { ...createMinimalExportData(), sharpQuestions: [null] };

      const result = validateExportData(data);

      expect(result.isErr()).toBe(true);
    });

    test("重要論点の要素がオブジェクトでない（文字列）なら err を返す（issue #283）", () => {
      const data = {
        ...createMinimalExportData(),
        sharpQuestions: ["高齢者の移動手段"],
      };

      const result = validateExportData(data);

      expect(result.isErr()).toBe(true);
    });
  });

  describe("重要論点の生成方法（issue #296）", () => {
    /** テーマの questionGenerationMethod だけを差し替えたエクスポートデータ */
    const createDataWithMethod = (questionGenerationMethod: unknown) => {
      const data = createMinimalExportData();
      return { ...data, theme: { ...data.theme, questionGenerationMethod } };
    };

    test("定義にある生成方法（llm・clustering）は受け付ける", () => {
      expect(validateExportData(createDataWithMethod("llm")).isOk()).toBe(true);
      expect(
        validateExportData(createDataWithMethod("clustering")).isOk()
      ).toBe(true);
    });

    test("生成方法が無い・null（この項目より前に書き出したファイル）は受け付ける", () => {
      expect(validateExportData(createDataWithMethod(undefined)).isOk()).toBe(
        true
      );
      expect(validateExportData(createDataWithMethod(null)).isOk()).toBe(true);
    });

    test("定義にない生成方法なら、取り込みを始める前に err を返す", () => {
      const result = validateExportData(createDataWithMethod("手作業"));

      expect(result.isErr()).toBe(true);
      expect(result._unsafeUnwrapErr()).toBeInstanceOf(ExportValidationError);
    });

    test("文字列にできないオブジェクトでも、例外を投げずに err を返す", () => {
      // JSON から読んだ {"toString": null} は、String() に渡すと TypeError になる
      const result = validateExportData(
        createDataWithMethod({ toString: null })
      );

      expect(result.isErr()).toBe(true);
      expect(result._unsafeUnwrapErr()).toBeInstanceOf(ExportValidationError);
    });
  });

  describe("異常系: 参照整合性エラー", () => {
    test("chatThread の extractedProblemIds に存在しない _exportId が含まれる場合は err を返す", () => {
      // 準備: p_999 は problems に存在しない
      const data: ThemeExportData = {
        ...createMinimalExportData(),
        chatThreads: [
          {
            _exportId: "ct_001",
            _originalId: "507f1f77bcf86cd799439011",
            userId: "ユーザー001",
            messages: [],
            extractedProblemIds: ["p_999"],
            extractedSolutionIds: [],
            sessionId: null,
            questionId: null,
            createdAt: "2026-01-01T10:00:00.000Z",
            updatedAt: "2026-01-01T10:00:00.000Z",
          },
        ],
        problems: [],
      };

      // 実行
      const result = validateExportData(data);

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("p_999");
      }
    });

    test("problem の sourceOriginId に存在しない _exportId が含まれる場合は err を返す", () => {
      // 準備: ct_999 は chatThreads/importedItems に存在しない
      const data: ThemeExportData = {
        ...createMinimalExportData(),
        problems: [
          {
            _exportId: "p_001",
            _originalId: "507f1f77bcf86cd799439012",
            statement: "課題文",
            sourceOriginId: "ct_999",
            sourceType: "chat",
            originalSnippets: [],
            sourceMetadata: {},
            version: 1,
            createdAt: "2026-01-01T10:01:00.000Z",
            updatedAt: "2026-01-01T10:01:00.000Z",
          },
        ],
        chatThreads: [],
        importedItems: [],
      };

      // 実行
      const result = validateExportData(data);

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("ct_999");
      }
    });

    test("sharpQuestion の sourceProblemIds に存在しない _exportId が含まれる場合は err を返す", () => {
      // 準備: p_999 は problems に存在しない
      const data: ThemeExportData = {
        ...createMinimalExportData(),
        sharpQuestions: [
          {
            _exportId: "q_001",
            _originalId: "507f1f77bcf86cd799439014",
            questionText: "重要論点テキスト",
            tagLine: null,
            tags: [],
            sourceProblemIds: ["p_999"],
            createdAt: "2026-01-02T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z",
          },
        ],
        problems: [],
      };

      // 実行
      const result = validateExportData(data);

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("p_999");
      }
    });

    test("policyDraft の questionId に存在しない _exportId が含まれる場合は err を返す", () => {
      // 準備: q_999 は sharpQuestions に存在しない
      const data: ThemeExportData = {
        ...createMinimalExportData(),
        policyDrafts: [
          {
            _exportId: "pd_001",
            _originalId: "507f1f77bcf86cd799439015",
            questionId: "q_999",
            title: "政策ドラフトタイトル",
            content: "政策ドラフト本文",
            sourceProblemIds: [],
            sourceSolutionIds: [],
            version: 1,
            createdAt: "2026-01-03T00:00:00.000Z",
            updatedAt: "2026-01-03T00:00:00.000Z",
          },
        ],
        sharpQuestions: [],
      };

      // 実行
      const result = validateExportData(data);

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("q_999");
      }
    });

    test("like の targetId に存在しない _exportId が含まれる場合は err を返す", () => {
      // 準備: q_999 は sharpQuestions に存在しない
      const data: ThemeExportData = {
        ...createMinimalExportData(),
        likes: [
          {
            _exportId: "lk_001",
            _originalId: "507f1f77bcf86cd799439015",
            userId: "ユーザー001",
            targetId: "q_999",
            targetType: "question",
            createdAt: "2026-01-03T00:00:00.000Z",
            updatedAt: "2026-01-03T00:00:00.000Z",
          },
        ],
        sharpQuestions: [],
      };

      // 実行
      const result = validateExportData(data);

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("q_999");
      }
    });

    test("debateAnalysis の sourceProblemIds に存在しない _exportId が含まれる場合は err を返す", () => {
      // 準備: p_999 は problems に存在しない
      const data: ThemeExportData = {
        ...createMinimalExportData(),
        sharpQuestions: [
          {
            _exportId: "q_001",
            _originalId: "507f1f77bcf86cd799439014",
            questionText: "重要論点テキスト",
            tagLine: null,
            tags: [],
            sourceProblemIds: [],
            createdAt: "2026-01-02T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z",
          },
        ],
        debateAnalyses: [
          {
            _exportId: "da_001",
            _originalId: "507f1f77bcf86cd799439016",
            questionId: "q_001",
            questionText: "重要論点テキスト",
            axes: [],
            agreementPoints: [],
            disagreementPoints: [],
            sourceProblemIds: ["p_999"],
            sourceSolutionIds: [],
            version: 1,
            createdAt: "2026-01-03T00:00:00.000Z",
            updatedAt: "2026-01-03T00:00:00.000Z",
          },
        ],
        problems: [],
      };

      // 実行
      const result = validateExportData(data);

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("p_999");
      }
    });

    test("questionVisualReport の sourceSolutionIds に存在しない _exportId が含まれる場合は err を返す", () => {
      // 準備: s_999 は solutions に存在しない
      const data: ThemeExportData = {
        ...createMinimalExportData(),
        sharpQuestions: [
          {
            _exportId: "q_001",
            _originalId: "507f1f77bcf86cd799439014",
            questionText: "重要論点テキスト",
            tagLine: null,
            tags: [],
            sourceProblemIds: [],
            createdAt: "2026-01-02T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z",
          },
        ],
        questionVisualReports: [
          {
            _exportId: "qvr_001",
            _originalId: "507f1f77bcf86cd799439017",
            questionId: "q_001",
            questionText: "重要論点テキスト",
            overallAnalysis: "全体分析",
            sourceProblemIds: [],
            sourceSolutionIds: ["s_999"],
            version: 1,
            createdAt: "2026-01-03T00:00:00.000Z",
            updatedAt: "2026-01-03T00:00:00.000Z",
          },
        ],
        solutions: [],
      };

      // 実行
      const result = validateExportData(data);

      // 検証
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("s_999");
      }
    });
  });
});

describe("validateExportData: 起点の意見への参照（issue #177）", () => {
  /** 佐藤さんが鈴木さんの課題（p_001）に反応して始め、課題（p_002）が抽出されたデータ */
  const createOriginData = (
    originExportId: string,
    originType: "problem" | "solution" | "question" | "otherOpinion" = "problem"
  ): ThemeExportData => ({
    ...createMinimalExportData(),
    chatThreads: [
      {
        _exportId: "ct_001",
        _originalId: "507f1f77bcf86cd799439011",
        userId: "uuid-営業部の佐藤さんの端末",
        messages: [
          {
            role: "user",
            content: "私もそう思う",
            timestamp: "2026-01-01T10:00:00.000Z",
            origin: { type: originType, id: originExportId, reaction: "agree" },
          },
        ],
        extractedProblemIds: ["p_002"],
        extractedSolutionIds: [],
        sessionId: null,
        questionId: null,
        createdAt: "2026-01-01T10:00:00.000Z",
        updatedAt: "2026-01-01T10:00:00.000Z",
      },
    ],
    problems: [
      {
        _exportId: "p_001",
        _originalId: "507f1f77bcf86cd799439012",
        statement: "評価面談が年1回しかない。",
        sourceOriginId: "ct_001",
        sourceType: "chat",
        originalSnippets: [],
        sourceMetadata: {},
        version: 1,
        createdAt: "2026-01-01T09:00:00.000Z",
        updatedAt: "2026-01-01T09:00:00.000Z",
      },
      {
        _exportId: "p_002",
        _originalId: "507f1f77bcf86cd799439013",
        statement: "半年前の成果が評価で忘れられている。",
        sourceOriginId: "ct_001",
        sourceType: "chat",
        originalSnippets: [],
        sourceMetadata: {},
        version: 1,
        originOpinion: { type: originType, id: originExportId },
        createdAt: "2026-01-01T10:01:00.000Z",
        updatedAt: "2026-01-01T10:01:00.000Z",
      },
    ],
  });

  test("起点が存在する課題を指していれば ok を返す", () => {
    expect(validateExportData(createOriginData("p_001")).isOk()).toBe(true);
  });

  test("起点が存在しない _exportId を指している場合は err を返す", () => {
    const result = validateExportData(createOriginData("p_999"));

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toContain("p_999");
    }
  });

  test("起点の種類と参照先の種類が合わない場合は err を返す", () => {
    // 準備: 種類は解決策なのに、課題の _exportId を指している
    const result = validateExportData(createOriginData("p_001", "solution"));

    expect(result.isErr()).toBe(true);
  });

  /** 重要論点（q_001）と「その他の意見」のグループ（oog_001）も持つデータ */
  const createAggregateOriginData = (
    originExportId: string,
    originType: "question" | "otherOpinion"
  ): ThemeExportData => ({
    ...createOriginData(originExportId, originType),
    sharpQuestions: [
      {
        _exportId: "q_001",
        _originalId: "507f1f77bcf86cd799439014",
        questionText: "評価への納得感を高めるにはどうすればよいか？",
        tagLine: null,
        tags: [],
        sourceProblemIds: [],
        createdAt: "2026-01-02T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ],
    otherOpinions: [
      {
        _exportId: "oo_001",
        _originalId: "507f1f77bcf86cd799439020",
        groups: [
          {
            _exportId: "oog_001",
            _originalId: "507f1f77bcf86cd799439021",
            summary: "在宅勤務の日は成果を伝えにくいという意見",
            problemIds: ["p_001"],
          },
        ],
        version: 1,
        createdAt: "2026-01-03T00:00:00.000Z",
        updatedAt: "2026-01-03T00:00:00.000Z",
      },
    ],
  });

  test("起点が存在する重要論点を指していれば ok を返す", () => {
    const result = validateExportData(
      createAggregateOriginData("q_001", "question")
    );

    expect(result.isOk()).toBe(true);
  });

  test("起点が存在する「その他の意見」のグループを指していれば ok を返す", () => {
    const result = validateExportData(
      createAggregateOriginData("oog_001", "otherOpinion")
    );

    expect(result.isOk()).toBe(true);
  });

  test("起点が存在しない「その他の意見」のグループを指している場合は err を返す", () => {
    const result = validateExportData(
      createAggregateOriginData("oog_999", "otherOpinion")
    );

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toContain("oog_999");
    }
  });

  test("種類が重要論点なのに課題を指している場合は err を返す", () => {
    const result = validateExportData(
      createAggregateOriginData("p_001", "question")
    );

    expect(result.isErr()).toBe(true);
  });
});

describe("validateExportData: その他の意見", () => {
  /** 課題を1件だけ持つデータ（「その他の意見」の材料として参照する） */
  const createDataWithProblem = (): ThemeExportData => ({
    ...createMinimalExportData(),
    chatThreads: [
      {
        _exportId: "ct_001",
        _originalId: "507f1f77bcf86cd799439011",
        userId: "uuid-営業部の佐藤さんの端末",
        messages: [],
        extractedProblemIds: ["p_001"],
        extractedSolutionIds: [],
        sessionId: null,
        questionId: null,
        createdAt: "2026-01-01T10:00:00.000Z",
        updatedAt: "2026-01-01T10:00:00.000Z",
      },
    ],
    problems: [
      {
        _exportId: "p_001",
        _originalId: "507f1f77bcf86cd799439012",
        statement: "駅の駐輪場が足りず、路上に自転車があふれている。",
        sourceOriginId: "ct_001",
        sourceType: "chat",
        originalSnippets: [],
        sourceMetadata: {},
        version: 1,
        createdAt: "2026-01-01T10:01:00.000Z",
        updatedAt: "2026-01-01T10:01:00.000Z",
      },
    ],
  });

  /** 指定した課題を材料にした「その他の意見」の版を1つ作る */
  const createOtherOpinions = (problemIds: string[]) => [
    {
      _exportId: "oo_001",
      _originalId: "507f1f77bcf86cd799439020",
      groups: [
        {
          _exportId: "oog_001",
          _originalId: "507f1f77bcf86cd799439021",
          summary: "駐輪場の不足で、歩道に自転車があふれているという意見",
          problemIds,
        },
      ],
      version: 1,
      createdAt: "2026-01-03T00:00:00.000Z",
      updatedAt: "2026-01-03T00:00:00.000Z",
    },
  ];

  test("存在する課題を材料にした「その他の意見」を含むデータで ok を返す", () => {
    const data: ThemeExportData = {
      ...createDataWithProblem(),
      otherOpinions: createOtherOpinions(["p_001"]),
    };

    const result = validateExportData(data);

    expect(result.isOk()).toBe(true);
  });

  test("otherOpinions が無い（この項目を加える前に書き出した）ファイルは、空配列として ok を返す", () => {
    const { otherOpinions: _omitted, ...legacyData } = createDataWithProblem();

    const result = validateExportData(legacyData);

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.otherOpinions).toEqual([]);
    }
  });

  test("otherOpinions が配列でない場合は err を返す", () => {
    const data = { ...createDataWithProblem(), otherOpinions: "壊れた値" };

    const result = validateExportData(data);

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toContain("otherOpinions");
    }
  });

  test("グループの材料に存在しない解決策の _exportId が含まれる場合は err を返す", () => {
    const [version] = createOtherOpinions(["p_001"]);
    const data: ThemeExportData = {
      ...createDataWithProblem(),
      otherOpinions: [
        {
          ...version,
          groups: [{ ...version.groups[0], solutionIds: ["s_999"] }],
        },
      ],
    };

    const result = validateExportData(data);

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toContain("s_999");
    }
  });

  test.each(["sourceProblemIds", "sourceSolutionIds"] as const)(
    "版の材料の記録（%s）に存在しない _exportId が含まれる場合は err を返す",
    (field) => {
      const [version] = createOtherOpinions(["p_001"]);
      const data: ThemeExportData = {
        ...createDataWithProblem(),
        otherOpinions: [{ ...version, [field]: ["x_999"] }],
      };

      const result = validateExportData(data);

      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("x_999");
      }
    }
  );

  test("版の材料の記録が配列でない場合は err を返す（無いものとして取り込むと、止めていた要約が見えるため）", () => {
    const [version] = createOtherOpinions(["p_001"]);
    const data = {
      ...createDataWithProblem(),
      otherOpinions: [{ ...version, sourceProblemIds: "p_001" }],
    };

    const result = validateExportData(data);

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toContain("sourceProblemIds");
    }
  });

  test("版の材料の記録が正しい場合は ok を返す", () => {
    const [version] = createOtherOpinions(["p_001"]);
    const data: ThemeExportData = {
      ...createDataWithProblem(),
      otherOpinions: [
        { ...version, sourceProblemIds: ["p_001"], sourceSolutionIds: [] },
      ],
    };

    expect(validateExportData(data).isOk()).toBe(true);
  });

  test("グループの solutionIds が配列でない場合は err を返す", () => {
    const [version] = createOtherOpinions(["p_001"]);
    const data = {
      ...createDataWithProblem(),
      otherOpinions: [
        { ...version, groups: [{ ...version.groups[0], solutionIds: "" }] },
      ],
    };

    const result = validateExportData(data);

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toContain("solutionIds");
    }
  });

  test("グループの材料に存在しない課題の _exportId が含まれる場合は err を返す", () => {
    // 準備: p_999 は problems に存在しない
    const data: ThemeExportData = {
      ...createDataWithProblem(),
      otherOpinions: createOtherOpinions(["p_999"]),
    };

    const result = validateExportData(data);

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toContain("p_999");
    }
  });
});

describe("validateExportData: テーマの参考資料（issue #200）", () => {
  /** 参考資料1件（就業規則）を作る */
  const createThemeDocument = (overrides: Record<string, unknown> = {}) => ({
    fileName: "就業規則.md",
    fileType: "md",
    text: "在宅勤務は週2日まで認められています。",
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    ...overrides,
  });

  test("ソースガイドが無い（この項目を加える前に書き出した）資料と null の資料は、ソースガイドなしとして ok を返す", () => {
    const data = {
      ...createMinimalExportData(),
      themeDocuments: [
        createThemeDocument(),
        createThemeDocument({ fileName: "経緯.md", sourceGuide: null }),
      ],
    };

    const result = validateExportData(data);

    expect(
      result._unsafeUnwrap().themeDocuments.map((doc) => doc.sourceGuide)
    ).toEqual([null, null]);
  });

  test("ソースガイドを含む資料は、そのソースガイドを保つ", () => {
    const sourceGuide = {
      summary: "在宅勤務の日数を定めた規程です。",
      topics: ["在宅勤務の日数"],
    };
    const data = {
      ...createMinimalExportData(),
      themeDocuments: [createThemeDocument({ sourceGuide })],
    };

    const result = validateExportData(data);

    expect(result._unsafeUnwrap().themeDocuments[0].sourceGuide).toEqual(
      sourceGuide
    );
  });

  test("参考資料を含むデータで ok を返す", () => {
    const data = {
      ...createMinimalExportData(),
      themeDocuments: [createThemeDocument()],
    };

    const result = validateExportData(data);

    expect(result._unsafeUnwrap().themeDocuments).toHaveLength(1);
  });

  test("themeDocuments が無い（この項目を加える前に書き出した）ファイルは、空配列として ok を返す", () => {
    const { themeDocuments: _omitted, ...legacyData } =
      createMinimalExportData();

    const result = validateExportData(legacyData);

    expect(result._unsafeUnwrap().themeDocuments).toEqual([]);
  });

  test("themeDocuments が配列でない場合は err を返す", () => {
    const data = { ...createMinimalExportData(), themeDocuments: "壊れた値" };

    const result = validateExportData(data);

    expect(result.isErr()).toBe(true);
  });

  test.each([
    ["ファイル名が空", { fileName: "" }],
    ["対応していない形式", { fileType: "xlsx" }],
    ["テキストが空", { text: "   " }],
    ["テキストが文字列でない", { text: 123 }],
    ["作成日時が無い", { createdAt: undefined }],
    [
      "ソースガイドの要約が空",
      { sourceGuide: { summary: " ", topics: ["在宅勤務"] } },
    ],
    [
      "ソースガイドのトピックが0件",
      { sourceGuide: { summary: "規程の要約", topics: [] } },
    ],
    ["ソースガイドがオブジェクトでない", { sourceGuide: "規程の要約" }],
  ])("%s の参考資料を含む場合は err を返す", (_label, overrides) => {
    const data = {
      ...createMinimalExportData(),
      themeDocuments: [createThemeDocument(overrides)],
    };

    const result = validateExportData(data);

    expect(result.isErr()).toBe(true);
  });

  test("参考資料の合計文字数が上限を超える場合は err を返す（チャットに渡せる量を超えるため）", () => {
    const data = {
      ...createMinimalExportData(),
      themeDocuments: [
        createThemeDocument({
          text: "あ".repeat(MAX_THEME_DOCUMENT_TOTAL_CHARS),
        }),
        createThemeDocument({ fileName: "追加の資料.md", text: "い" }),
      ],
    };

    const result = validateExportData(data);

    expect(result.isErr()).toBe(true);
  });
});

describe("validateExportData: AI の発言の引用（issue #273）", () => {
  /** 制度要領（引用される参考資料） */
  const guidelineDocument = {
    _exportId: "td_001",
    textRevision: 2,
    fileName: "制度要領.pdf",
    fileType: "pdf",
    text: "支給の対象は市内在住の方です。",
    sourceGuide: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
  };

  /** 制度要領の段落12を引用した AI の発言を含むデータを作る */
  const createDataWithCitation = (
    citationOverrides: Record<string, unknown>
  ) => ({
    ...createMinimalExportData(),
    themeDocuments: [guidelineDocument],
    chatThreads: [
      {
        _exportId: "ct_001",
        _originalId: "507f1f77bcf86cd799439011",
        userId: "uuid-子育て中の山田さんの端末",
        messages: [
          {
            role: "assistant",
            content: "市内在住の方が対象です[資料1-段落12]。",
            timestamp: "2026-12-02T10:00:05.000Z",
            referenceCitations: [
              {
                label: "資料1-段落12",
                documentId: "td_001",
                fileName: "制度要領.pdf",
                textRevision: 2,
                paragraphIndex: 12,
                ...citationOverrides,
              },
            ],
          },
        ],
        extractedProblemIds: [],
        extractedSolutionIds: [],
        sessionId: null,
        questionId: null,
        createdAt: "2026-12-02T10:00:00.000Z",
        updatedAt: "2026-12-02T10:00:05.000Z",
      },
    ],
  });

  test("引用が書き出した参考資料を指していれば ok を返し、資料の _exportId と本文の版を保つ", () => {
    const result = validateExportData(createDataWithCitation({}));

    expect(result.isOk()).toBe(true);
    expect(result._unsafeUnwrap().themeDocuments[0]).toMatchObject({
      _exportId: "td_001",
      textRevision: 2,
    });
    // 発言の引用も、取り込みに渡すデータに残す
    expect(
      result._unsafeUnwrap().chatThreads[0].messages[0].referenceCitations
    ).toEqual([
      {
        label: "資料1-段落12",
        documentId: "td_001",
        fileName: "制度要領.pdf",
        textRevision: 2,
        paragraphIndex: 12,
      },
    ]);
  });

  test("引用が、ファイルにない参考資料を指していれば err を返す", () => {
    const result = validateExportData(
      createDataWithCitation({ documentId: "td_999" })
    );

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toContain("td_999");
    }
  });

  test.each([
    ["段落番号が負の数", { paragraphIndex: -1 }],
    ["段落番号が整数でない", { paragraphIndex: 1.5 }],
    ["本文の版が文字列", { textRevision: "2" }],
    ["ラベルが空", { label: "" }],
    ["資料名がない", { fileName: undefined }],
  ])("引用の形が不正（%s）なら err を返す", (_label, overrides) => {
    const result = validateExportData(createDataWithCitation(overrides));

    expect(result.isErr()).toBe(true);
  });

  test.each([
    ["_exportId が文字列でない", { _exportId: 1 }],
    ["本文の版が負の数", { textRevision: -1 }],
  ])("参考資料の %s なら err を返す", (_label, overrides) => {
    const data = {
      ...createMinimalExportData(),
      themeDocuments: [{ ...guidelineDocument, ...overrides }],
    };

    expect(validateExportData(data).isErr()).toBe(true);
  });

  test("参考資料の _exportId が重なっていれば err を返す（引用がどちらを指すか決まらないため）", () => {
    const data = {
      ...createMinimalExportData(),
      themeDocuments: [
        guidelineDocument,
        { ...guidelineDocument, fileName: "申請の手引き.pdf" },
      ],
    };

    expect(validateExportData(data).isErr()).toBe(true);
  });
});
