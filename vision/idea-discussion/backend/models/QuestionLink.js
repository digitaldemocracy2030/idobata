import mongoose from "mongoose";

const questionLinkSchema = new mongoose.Schema(
  {
    questionId: {
      // 関連する `sharp_questions` のID
      type: mongoose.Schema.Types.ObjectId,
      ref: "SharpQuestion",
      required: true,
    },
    linkedItemId: {
      // 関連する `problems` または `solutions` のID
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      // 参照先は linkedItemType で決まる（problem なら Problem、solution なら Solution）
    },
    linkedItemType: {
      // 関連アイテムの種類
      type: String,
      required: true,
      enum: ["problem", "solution"],
    },
    linkType: {
      // 関連の種類 (課題が重要論点を提起 / 解決策が重要論点に回答)
      type: String,
      required: true,
      enum: ["prompts_question", "answers_question"],
    },
    relevanceScore: {
      // (任意) LLMによる関連度スコア
      type: Number,
      min: 0,
      max: 1,
    },
    rationale: {
      // (任意) LLMによる関連性の根拠説明
      type: String,
    },
  },
  { timestamps: true }
); // createdAt, updatedAt を自動追加 (todo.md指示)

const QuestionLink = mongoose.model("QuestionLink", questionLinkSchema);

export default QuestionLink;
