/**
 * 参考資料の変更履歴モデルのテスト（issue #200）
 *
 * 目的: コントローラーが記録するすべての変更の種類（action）を、変更履歴のスキーマが受け付けることを検証する。
 *       種類の一覧と、スキーマの許可リストが食い違うと、意見募集中の変更が保存できずに失敗するため。
 * 前提: DB には接続せず、Mongoose の検証（validateSync）だけを使う。
 */
import mongoose from "mongoose";
import { describe, expect, test } from "vitest";
import { THEME_DOCUMENT_CHANGE_ACTIONS } from "../constants/themeDocuments.js";
import ThemeDocumentChangeLog from "../models/ThemeDocumentChangeLog.js";

/** 変更履歴1件（変更の種類だけを変える） */
const buildChangeLog = (action: string) =>
  new ThemeDocumentChangeLog({
    themeId: new mongoose.Types.ObjectId(),
    documentId: new mongoose.Types.ObjectId(),
    action,
    fileName: "就業規則.md",
    previousText: "在宅勤務は週2日まで",
    newText: "在宅勤務は週3日まで",
    reason: "規程の改定を反映",
  });

describe("ThemeDocumentChangeLog", () => {
  test.each(["add", "update", "delete", "update_source_guide"])(
    "変更の種類 %s を受け付ける",
    (action) => {
      expect(buildChangeLog(action).validateSync()).toBeUndefined();
    }
  );

  test("変更の種類の一覧のすべてを受け付ける", () => {
    for (const action of THEME_DOCUMENT_CHANGE_ACTIONS) {
      expect(buildChangeLog(action).validateSync()).toBeUndefined();
    }
  });

  test("一覧にない変更の種類は受け付けない", () => {
    expect(buildChangeLog("rename").validateSync()).toBeDefined();
  });
});
