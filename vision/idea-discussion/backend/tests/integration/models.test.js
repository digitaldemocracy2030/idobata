// モデルの保存まわりを、本物の MongoDB で確かめる（Issue 519 の候補）。
// mongoose のメジャー更新のような破壊的変更は、DB に触れない単体テストでは見つからない。

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import AdminUser from "../../models/AdminUser.js";
import Problem from "../../models/Problem.js";
import QuestionLink from "../../models/QuestionLink.js";
import SharpQuestion from "../../models/SharpQuestion.js";
import Theme from "../../models/Theme.js";
import {
  DB_STARTUP_TIMEOUT,
  clearDb,
  setTestEnv,
  startDb,
  stopDb,
} from "./helpers.js";

setTestEnv();

beforeAll(startDb, DB_STARTUP_TIMEOUT);
afterAll(stopDb);
beforeEach(clearDb);

async function newTheme() {
  return Theme.create({ title: "テーマ", slug: `t-${Date.now()}` });
}

describe("AdminUser のパスワード", () => {
  it("保存するとハッシュ化され、元のパスワードで照合できる", async () => {
    await AdminUser.create({
      name: "管理者",
      email: "admin@example.com",
      password: "secret-password",
      role: "admin",
    });
    const user = await AdminUser.findOne({
      email: "admin@example.com",
    }).select("+password");
    expect(user.password).not.toBe("secret-password");
    expect(await user.comparePassword("secret-password")).toBe(true);
    expect(await user.comparePassword("wrong-password")).toBe(false);
  });

  it("パスワード以外を変えて保存しても、再ハッシュしない", async () => {
    await AdminUser.create({
      name: "管理者",
      email: "admin@example.com",
      password: "secret-password",
    });
    const user = await AdminUser.findOne({
      email: "admin@example.com",
    }).select("+password");
    const hashed = user.password;
    user.name = "名前を変えた";
    await user.save();
    const reloaded = await AdminUser.findById(user._id).select("+password");
    expect(reloaded.password).toBe(hashed);
    expect(await reloaded.comparePassword("secret-password")).toBe(true);
  });
});

describe("timestamps", () => {
  it("保存し直すと updatedAt が進み、createdAt は変わらない", async () => {
    const theme = await newTheme();
    const { createdAt, updatedAt } = theme;
    await new Promise((resolve) => setTimeout(resolve, 10));
    theme.title = "変えた";
    await theme.save();
    expect(theme.createdAt.getTime()).toBe(createdAt.getTime());
    expect(theme.updatedAt.getTime()).toBeGreaterThan(updatedAt.getTime());
  });
});

describe("findOneAndUpdate の upsert", () => {
  it("returnDocument: after で、作った文書を返す。同じ条件の 2 回目は増やさない", async () => {
    const theme = await newTheme();
    const upsert = () =>
      SharpQuestion.findOneAndUpdate(
        { questionText: "どうすればよいだろうか", themeId: theme._id },
        {
          $setOnInsert: {
            questionText: "どうすればよいだろうか",
            themeId: theme._id,
          },
        },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      );
    const first = await upsert();
    expect(first).not.toBeNull();
    expect(first.questionText).toBe("どうすればよいだろうか");
    const second = await upsert();
    expect(second._id.toString()).toBe(first._id.toString());
    expect(await SharpQuestion.countDocuments({ themeId: theme._id })).toBe(1);
  });
});

describe("QuestionLink の型", () => {
  async function newLinkTargets() {
    const theme = await newTheme();
    const question = await SharpQuestion.create({
      questionText: "どうすればよいだろうか",
      themeId: theme._id,
    });
    const problem = await Problem.create({
      statement: "課題",
      sourceOriginId: new mongoose.Types.ObjectId(),
      sourceType: "chat",
      themeId: theme._id,
    });
    return { question, problem };
  }

  it("linkedItemType が problem / solution 以外なら保存できない", async () => {
    const { question, problem } = await newLinkTargets();
    await expect(
      QuestionLink.create({
        questionId: question._id,
        linkedItemId: problem._id,
        linkedItemType: "opinion",
        linkedItemTypeModel: "Problem",
        linkType: "prompts_question",
      })
    ).rejects.toThrow(mongoose.Error.ValidationError);
  });

  // Issue 514 の不具合を、今の振る舞いのまま書いておく。
  // pre("save") で linkedItemTypeModel を埋める作りだが、検証（required）が先に走るので、
  // linkedItemTypeModel を渡さないと保存できない。linkingWorker は findOneAndUpdate の upsert で
  // 作るので pre("save") も検証も走らず、linkedItemTypeModel の無い文書ができる。
  // it.fails にしないのは、別の理由（準備の失敗など）で落ちても「期待どおりに落ちた」と通ってしまうから。
  // 直したら、下の 2 件の期待を反転する
  describe("Issue 514（今の誤った振る舞い）", () => {
    it("linkedItemTypeModel を渡さないと、linkedItemTypeModel の required で保存できない", async () => {
      const { question, problem } = await newLinkTargets();
      const error = await QuestionLink.create({
        questionId: question._id,
        linkedItemId: problem._id,
        linkedItemType: "problem",
        linkType: "prompts_question",
      }).catch((e) => e);
      expect(error).toBeInstanceOf(mongoose.Error.ValidationError);
      expect(Object.keys(error.errors)).toEqual(["linkedItemTypeModel"]);
    });

    it("linkingWorker と同じ upsert で作ると、linkedItemTypeModel の無い文書ができる", async () => {
      const { question, problem } = await newLinkTargets();
      const link = await QuestionLink.findOneAndUpdate(
        { questionId: question._id, linkedItemId: problem._id },
        {
          questionId: question._id,
          linkedItemId: problem._id,
          linkedItemType: "problem",
          linkType: "prompts_question",
        },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      );
      expect(link.linkedItemType).toBe("problem");
      expect(link.linkedItemTypeModel).toBeUndefined();
    });
  });
});
