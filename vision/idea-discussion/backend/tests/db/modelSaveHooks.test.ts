/**
 * モデルの保存時のフック（pre("save")）が、本物の MongoDB で期待どおりに動くこと のテスト
 *
 * 目的: AdminUser・User・QuestionLink の保存時のフックを、モックではなく本物の Mongoose と MongoDB で検証する。
 *       - AdminUser: 保存するとパスワードがハッシュ化され、comparePassword で照合できる（管理者のログインの前提）
 *       - User: 表示名の変更を保存でき、updatedAt が進む
 *       - QuestionLink: linkedItemType から参照先のモデル名（linkedItemTypeModel）が決まる
 * 背景: Mongoose 9 では pre フックに next が渡らない。next を呼ぶ書き方のままだと保存が失敗し、
 *       管理者がログインできず、表示名の変更も保存されなかった。モックしたテストでは、この失敗が見えない。
 * 前提: globalSetup.ts が起動した mongod に、このファイル専用のデータベースで接続する。
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import AdminUser from "../../models/AdminUser.js";
import QuestionLink from "../../models/QuestionLink.js";
import User from "../../models/User.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "./realMongo.js";

beforeAll(async () => {
  process.env.PASSWORD_PEPPER = "テスト用のペッパー";
  await connectTestDb();
}, DB_STARTUP_TIMEOUT_MS);

afterAll(async () => {
  await disconnectTestDb();
});

describe("AdminUser の保存", () => {
  it("新しい管理者を保存すると、パスワードがハッシュ化され、元のパスワードで照合できること", async () => {
    const admin = await new AdminUser({
      name: "山田太郎",
      email: "yamada@example.com",
      password: "正しいパスワード123",
      role: "admin",
    }).save();

    // DB に保存されたパスワードは平文ではない
    const stored = await AdminUser.findById(admin._id).select("+password");
    expect(stored?.password).toBeDefined();
    expect(stored?.password).not.toBe("正しいパスワード123");

    // ログインと同じく、DB から読み直した管理者で照合する
    expect(await stored?.comparePassword("正しいパスワード123")).toBe(true);
    expect(await stored?.comparePassword("違うパスワード")).toBe(false);
  });

  it("パスワード以外を変更して保存しても、パスワードのハッシュは変わらないこと", async () => {
    const admin = await new AdminUser({
      name: "佐藤花子",
      email: "sato@example.com",
      password: "花子のパスワード456",
    }).save();
    const before = await AdminUser.findById(admin._id).select("+password");

    if (!before) throw new Error("保存した管理者が見つかりません");
    before.name = "佐藤花子（編集）";
    await before.save();

    const after = await AdminUser.findById(admin._id).select("+password");
    expect(after?.name).toBe("佐藤花子（編集）");
    expect(after?.password).toBe(before.password);
    expect(await after?.comparePassword("花子のパスワード456")).toBe(true);
  });
});

describe("User の保存", () => {
  it("表示名の変更を保存でき、updatedAt が保存した時刻に進むこと", async () => {
    await new User({ userId: "参加者-001" }).save();
    // 前回の保存を過去の時刻にする（フックを通らない updateOne で直接書き換える）
    const pastUpdatedAt = new Date("2026-01-01T00:00:00.000Z");
    await User.updateOne(
      { userId: "参加者-001" },
      { $set: { updatedAt: pastUpdatedAt } }
    );

    const user = await User.findOne({ userId: "参加者-001" });
    if (!user) throw new Error("保存した参加者が見つかりません");
    user.displayName = "まちづくり好きの参加者";
    await user.save();

    const reloaded = await User.findOne({ userId: "参加者-001" });
    expect(reloaded?.displayName).toBe("まちづくり好きの参加者");
    expect(reloaded?.updatedAt.getTime()).toBeGreaterThan(
      pastUpdatedAt.getTime()
    );
  });
});

describe("QuestionLink の保存", () => {
  const baseLink = () => ({
    questionId: new mongoose.Types.ObjectId(),
    linkedItemId: new mongoose.Types.ObjectId(),
    linkType: "prompts_question" as const,
  });

  it("課題（problem）への紐付けは、参照先のモデル名が Problem になること", async () => {
    const link = await new QuestionLink({
      ...baseLink(),
      linkedItemType: "problem",
      linkedItemTypeModel: "Solution",
    }).save();

    const reloaded = await QuestionLink.findById(link._id);
    expect(reloaded?.linkedItemTypeModel).toBe("Problem");
  });

  it("解決策（solution）への紐付けは、参照先のモデル名が Solution になること", async () => {
    const link = await new QuestionLink({
      ...baseLink(),
      linkedItemType: "solution",
      linkedItemTypeModel: "Problem",
    }).save();

    const reloaded = await QuestionLink.findById(link._id);
    expect(reloaded?.linkedItemTypeModel).toBe("Solution");
  });
});
