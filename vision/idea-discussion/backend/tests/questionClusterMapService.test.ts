/**
 * 重要論点の散布図を管理画面に返すサービスのテスト（issue #301）
 *
 * 目的: getLatestClusterMap が次のように動くことを確かめる。
 *       - テーマの論点が1件でも残っている記録のうち、最新のものを選ぶ
 *       - クラスタごとに、作った論点の文・見出し（まとまりの表題として使う）・状態を添える。論点にしなかったクラスタと、
 *         作ったが破棄された論点のクラスタを区別する。状態を持たない既存の論点は公開中として扱う
 *       - 意見の点に、課題文の最初の1文を添える。課題が削除されていれば文は null にする
 *       - クラスタに、立場の判定の結果（論点の形・争点・立場ごとの意見の件数）を添える。意見の ID は返さない（issue #277）
 *       - 記録が無ければ null、テーマが無ければ themeNotFound を返す
 * 前提: Mongoose のモデルはモックする。課題・論点は架空のものを使う。
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

const ids = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  busQuestionId: "650000000000000000000011",
  fareQuestionId: "650000000000000000000012",
  busProblem1: "650000000000000000000101",
  busProblem2: "650000000000000000000102",
  fareProblem: "650000000000000000000103",
  smallTopicProblem: "650000000000000000000104",
  busSolution1: "650000000000000000000201",
  busSolution2: "650000000000000000000202",
  busSolution3: "650000000000000000000203",
}));

/** Mongoose のクエリを模したオブジェクト。select・sort・lean を連鎖させても同じ値を返す */
const queryResolvingTo = (value: unknown) => {
  const query = {
    select: () => query,
    sort: () => query,
    lean: () => query,
    // biome-ignore lint/suspicious/noThenProperty: Mongoose のクエリは thenable なので再現する
    then: (resolve: (value: unknown) => unknown) => resolve(value),
  };
  return query;
};

const mocks = vi.hoisted(() => ({
  themeFindById: vi.fn(),
  questionFind: vi.fn(),
  mapFindOne: vi.fn(),
  problemFind: vi.fn(),
}));

vi.mock("../models/Theme.js", () => ({
  default: {
    findById: (...args: unknown[]) =>
      queryResolvingTo(mocks.themeFindById(...args)),
  },
}));
vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    find: (...args: unknown[]) => queryResolvingTo(mocks.questionFind(...args)),
  },
}));
vi.mock("../models/QuestionClusterMap.js", () => ({
  default: {
    findOne: (...args: unknown[]) =>
      queryResolvingTo(mocks.mapFindOne(...args)),
  },
}));
vi.mock("../models/Problem.js", () => ({
  default: {
    find: (...args: unknown[]) => queryResolvingTo(mocks.problemFind(...args)),
  },
}));

import { getLatestClusterMap } from "../services/questionClusterMapService.js";

const CREATED_AT = new Date("2026-12-01T10:00:00Z");

/** 保存済みの記録: 本数の話題（論点あり）・運賃の話題（論点を作ったが破棄済み）・小さな話題（論点にしなかった） */
const STORED_MAP = {
  themeId: ids.themeId,
  embeddingModel: "openai/text-embedding-3-small",
  seed: 0,
  threshold: { kind: "opinions", min: 2 },
  createdAt: CREATED_AT,
  points: [
    { problemId: ids.busProblem1, x: 1, y: 2, label: 0 },
    { problemId: ids.busProblem2, x: 1.5, y: 2.5, label: 0 },
    { problemId: ids.fareProblem, x: -3, y: 0, label: 1 },
    { problemId: ids.smallTopicProblem, x: 4, y: -2, label: 2 },
  ],
  clusters: [
    {
      label: 0,
      problemCount: 2,
      writerCount: 2,
      questionId: ids.busQuestionId,
      // 本数の話題は、便を減らして運行を続ける案で立場が分かれた
      stance: {
        proposal: "利用の少ない便を減らして路線を残す",
        form: "contested",
        items: [
          { itemId: ids.busProblem1, itemType: "problem", stance: "concern" },
          { itemId: ids.busProblem2, itemType: "problem", stance: "concern" },
          { itemId: ids.busSolution1, itemType: "solution", stance: "support" },
          { itemId: ids.busSolution2, itemType: "solution", stance: "support" },
          { itemId: ids.busSolution3, itemType: "solution", stance: "neutral" },
        ],
      },
    },
    {
      label: 1,
      problemCount: 1,
      writerCount: 1,
      questionId: ids.fareQuestionId,
      // 立場の判定を加える前の記録には stance が無い
    },
    {
      label: 2,
      problemCount: 1,
      writerCount: 1,
      questionId: null,
      // 論点の候補にならなかったクラスタ
      stance: null,
    },
  ],
};

describe("getLatestClusterMap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.themeFindById.mockReturnValue({ _id: ids.themeId });
    // 残っている論点は本数の論点だけ（状態を持たない既存の論点）。運賃の論点は破棄された
    mocks.questionFind.mockReturnValue([
      {
        _id: ids.busQuestionId,
        questionText: "どうすれば、通院に使えるバスの便を保てるか？",
        tagLine: "通院に使えるバスの便",
      },
    ]);
    mocks.mapFindOne.mockReturnValue(STORED_MAP);
    mocks.problemFind.mockReturnValue([
      {
        _id: ids.busProblem1,
        statement:
          "バスの本数が少なく通院に困る。この課題は、ユーザーが通院の話をした際に述べたものである。",
      },
      { _id: ids.busProblem2, statement: "夕方の便がなく買い物に行けない。" },
      { _id: ids.fareProblem, statement: "運賃が高く通学の負担が重い。" },
      // smallTopicProblem は削除された
    ]);
  });

  test("テーマの論点が残っている記録のうち、最新のものを探す", async () => {
    await getLatestClusterMap(ids.themeId);

    const [condition] = mocks.mapFindOne.mock.calls[0];
    expect(condition).toEqual({
      themeId: ids.themeId,
      "clusters.questionId": { $in: [ids.busQuestionId] },
    });
  });

  test("クラスタに、論点の文・見出し・状態を添え、論点にしなかったクラスタと破棄された論点を区別する", async () => {
    const result = await getLatestClusterMap(ids.themeId);

    expect(result).toMatchObject({
      kind: "found",
      map: {
        createdAt: CREATED_AT,
        embeddingModel: "openai/text-embedding-3-small",
        threshold: { kind: "opinions", min: 2 },
        clusters: [
          {
            label: 0,
            problemCount: 2,
            writerCount: 2,
            // 状態を持たない既存の論点は公開中として扱う
            question: {
              kind: "exists",
              id: ids.busQuestionId,
              questionText: "どうすれば、通院に使えるバスの便を保てるか？",
              tagLine: "通院に使えるバスの便",
              status: "published",
            },
          },
          {
            label: 1,
            problemCount: 1,
            writerCount: 1,
            question: { kind: "deleted" },
          },
          {
            label: 2,
            problemCount: 1,
            writerCount: 1,
            question: { kind: "none" },
          },
        ],
      },
    });
  });

  test("クラスタに、論点の形・争点・立場ごとの意見の件数を添え、判定が無いクラスタは null にする", async () => {
    const result = await getLatestClusterMap(ids.themeId);

    expect(
      result.kind === "found" &&
        result.map?.clusters.map((cluster) => cluster.stance)
    ).toEqual([
      {
        form: "contested",
        proposal: "利用の少ない便を減らして路線を残す",
        supportCount: 2,
        concernCount: 2,
        neutralCount: 1,
      },
      // 立場の判定を加える前の記録
      null,
      // 論点の候補にならなかったクラスタ
      null,
    ]);
  });

  test("意見の点に課題文の最初の1文と公開の状態を添え、削除された課題ではどちらも null にする。課題の ID は返さない", async () => {
    const result = await getLatestClusterMap(ids.themeId);

    expect(result.kind === "found" && result.map?.points).toEqual([
      {
        x: 1,
        y: 2,
        label: 0,
        text: "バスの本数が少なく通院に困る。",
        visibility: "public",
      },
      {
        x: 1.5,
        y: 2.5,
        label: 0,
        text: "夕方の便がなく買い物に行けない。",
        visibility: "public",
      },
      {
        x: -3,
        y: 0,
        label: 1,
        text: "運賃が高く通学の負担が重い。",
        visibility: "public",
      },
      { x: 4, y: -2, label: 2, text: null, visibility: null },
    ]);
  });

  test("見出しを持たない・空の見出しの論点は、見出しを null として返す", async () => {
    for (const question of [
      // 見出しの仕組みより前に作った論点など、見出しを持たない
      {
        _id: ids.busQuestionId,
        questionText: "どうすれば、通院に使えるバスの便を保てるか？",
      },
      // LLM が見出しを返さず、空の文字列で保存した論点
      {
        _id: ids.busQuestionId,
        questionText: "どうすれば、通院に使えるバスの便を保てるか？",
        tagLine: "",
      },
    ]) {
      mocks.questionFind.mockReturnValue([question]);

      const result = await getLatestClusterMap(ids.themeId);

      expect(
        result.kind === "found" && result.map?.clusters[0].question
      ).toMatchObject({ kind: "exists", tagLine: null });
    }
  });

  test("下書きの論点は、状態を下書きとして返す", async () => {
    mocks.questionFind.mockReturnValue([
      {
        _id: ids.busQuestionId,
        questionText: "どうすれば、通院に使えるバスの便を保てるか？",
        status: "draft",
      },
    ]);

    const result = await getLatestClusterMap(ids.themeId);

    expect(
      result.kind === "found" && result.map?.clusters[0].question
    ).toMatchObject({ kind: "exists", status: "draft" });
  });

  test("論点が残っている記録が無ければ、記録なしを返す", async () => {
    mocks.mapFindOne.mockReturnValue(null);

    await expect(getLatestClusterMap(ids.themeId)).resolves.toEqual({
      kind: "found",
      map: null,
    });
  });

  test("テーマが無ければ themeNotFound を返す", async () => {
    mocks.themeFindById.mockReturnValue(null);

    await expect(getLatestClusterMap(ids.themeId)).resolves.toEqual({
      kind: "themeNotFound",
    });
  });
});
