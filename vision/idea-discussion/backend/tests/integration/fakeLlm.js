// 結合テスト用の偽の LLM。services/llmService.js の callLLM の代わりに使う。
// プロンプトに含まれる目印の語で、どの処理からの呼び出しかを見分け、その処理が期待する形の値を返す。
// 目印が見つからない JSON の呼び出しは、黙って通さずに例外にする（プロンプトが変わったら気づけるように）。

export const FAKE = {
  chatReply: "テスト用の AI の返答です。どんな場面で困りましたか？",
  problem: "駅前の広場にベンチが無く、高齢者が休めない",
  solution: "広場の木陰にベンチを置く",
  question:
    "現状は駅前の広場に座る場所が無いが、誰もが休める場所にするにはどうすればよいだろうか",
};

export const calls = [];

export function resetFakeLlm() {
  calls.length = 0;
}

const text = (messages) => messages.map((m) => m.content).join("\n");

export async function fakeCallLLM(messages, jsonOutput, model) {
  const prompt = text(messages);
  let kind;
  let result;

  if (!jsonOutput) {
    kind = "chat";
    result = FAKE.chatReply;
  } else if (prompt.includes('"is_relevant"')) {
    kind = "linking";
    const linkType = prompt.includes("Statement (solution)")
      ? "answers_question"
      : "prompts_question";
    result = {
      is_relevant: true,
      link_type: linkType,
      relevanceScore: 0.9,
      rationale: "テスト",
    };
  } else if (prompt.includes("How Might We")) {
    kind = "questions";
    result = {
      questions: [{ question: FAKE.question, tagLine: "広場", tags: ["広場"] }],
    };
  } else if (prompt.includes("additions")) {
    kind = "extraction";
    result = {
      additions: [
        { type: "problem", statement: FAKE.problem },
        { type: "solution", statement: FAKE.solution },
      ],
      updates: [],
    };
  } else {
    throw new Error(
      `fakeCallLLM: どの処理からの呼び出しか見分けられない（先頭: ${prompt.slice(0, 80)}）`
    );
  }

  calls.push({ kind, model, jsonOutput });
  return result;
}
