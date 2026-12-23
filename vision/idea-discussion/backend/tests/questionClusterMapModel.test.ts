/**
 * 重要論点の散布図の記録モデル（QuestionClusterMap）のテスト（issue #277）
 *
 * 目的: 生成ワーカーが保存する立場の判定の結果（争点になる案・論点の形・意見ごとの立場）を、
 *       スキーマが受け付けることを検証する。形や立場の一覧とスキーマの許可リストが食い違うと、
 *       論点を保存したあとで記録だけが保存できずに失敗するため。
 *       立場の判定を加える前の記録（stance・stanceModel が無い）も読めることを確かめる。
 * 前提: DB には接続せず、Mongoose の検証（validateSync）だけを使う。
 */
import mongoose from "mongoose";
import { describe, expect, test } from "vitest";
import QuestionClusterMap from "../models/QuestionClusterMap.js";
import {
  QUESTION_FORM_NAMES,
  type QuestionForm,
  STANCE_LABELS,
} from "../services/clusterStance.js";

/** 論点にした1つのクラスタの記録（立場の判定を変えられる） */
const buildMap = (stance: unknown, stanceModel?: string) =>
  new QuestionClusterMap({
    themeId: new mongoose.Types.ObjectId(),
    embeddingModel: "openai/text-embedding-3-large",
    seed: 0,
    threshold: { kind: "opinions", min: 3 },
    ...(stanceModel === undefined ? {} : { stanceModel }),
    points: [
      { problemId: new mongoose.Types.ObjectId(), x: 1.5, y: -0.5, label: 0 },
    ],
    clusters: [
      {
        label: 0,
        problemCount: 1,
        writerCount: 1,
        questionId: new mongoose.Types.ObjectId(),
        ...(stance === undefined ? {} : { stance }),
      },
    ],
  });

/** 駅前の再開発のクラスタの、立場の判定の結果 */
const buildStance = (form: string, stance: string) => ({
  proposal: "駅前への大型店の誘致",
  form,
  items: [
    {
      itemId: new mongoose.Types.ObjectId(),
      itemType: "problem",
      stance,
    },
    {
      itemId: new mongoose.Types.ObjectId(),
      itemType: "solution",
      stance: "neutral",
    },
  ],
});

describe("QuestionClusterMap の立場の判定", () => {
  test.each(Object.keys(QUESTION_FORM_NAMES) as QuestionForm[])(
    "論点の形 %s を受け付ける",
    (form) => {
      expect(
        buildMap(
          buildStance(form, "support"),
          "google/gemini-3.8-flash"
        ).validateSync()
      ).toBeUndefined();
    }
  );

  test.each(STANCE_LABELS)("意見の立場 %s を受け付ける", (stance) => {
    expect(
      buildMap(
        buildStance("contested", stance),
        "google/gemini-3.8-flash"
      ).validateSync()
    ).toBeUndefined();
  });

  test("一覧にない論点の形は受け付けない", () => {
    expect(
      buildMap(buildStance("望ましいか型", "support")).validateSync()
    ).toBeDefined();
  });

  test("一覧にない意見の立場は受け付けない", () => {
    expect(
      buildMap(buildStance("contested", "賛成")).validateSync()
    ).toBeDefined();
  });

  test("論点の候補にならなかったクラスタ（立場の判定が null）を受け付ける", () => {
    expect(
      buildMap(null, "google/gemini-3.8-flash").validateSync()
    ).toBeUndefined();
  });

  test("立場の判定を加える前の記録（stance・stanceModel が無い）を受け付け、どちらも null として読む", () => {
    const map = buildMap(undefined);

    expect(map.validateSync()).toBeUndefined();
    expect(map.stanceModel).toBeNull();
    expect(map.clusters[0].stance).toBeNull();
  });
});
