// E2E テストで、LLM と埋め込みの代わりに答える OpenAI 互換のサーバー。
//
// - 答えには、受け取った意見の文をそのまま入れる。画面に出た文から、データが最後まで届いたことを確かめられる
// - 何の処理の呼び出しかを、プロンプトの目印で見分ける。見分けられない呼び出しには 400 を返す
//   （新しい処理を足したのに、適当な答えでテストが通ってしまうのを防ぐ）
// - 確かめられるのは「つながって動くこと」だけ。AI の答えの質は確かめられない
import { createHash } from "node:crypto";
import { createServer } from "node:http";

/** この語を含む意見は、どの重要論点にも結び付けない（「その他の意見」に入る） */
const UNRELATED = "論点の外";

const textOf = (content) =>
  typeof content === "string"
    ? content
    : (content ?? []).map((part) => part.text ?? "").join("\n");

const sourceIds = (text) => [
  ...new Set([...text.matchAll(/\[([PS]\d+)\]/g)].map((m) => m[1])),
];

/** 構造化出力（json_schema）を使う処理 */
const bySchema = {
  cluster_stance: (_all, last) => ({
    proposal: "便を増やす",
    labels: [...last.matchAll(/^(\d+)\. （(?:課題|解決策)）/gm)].map((m) => ({
      index: Number(m[1]),
      stance: "neutral",
    })),
  }),
  cluster_questions: (_all, last) => ({
    questions: [...last.matchAll(/^## グループ (\d+)/gm)].map((m) => ({
      clusterId: Number(m[1]),
      question: `どうすればグループ${m[1]}の困りごとを減らせるだろうか？`,
      tagLine: `グループ${m[1]}の論点`,
      tags: ["交通"],
    })),
  }),
  linking_judgement: (_all, last) => {
    const relevant = !last.includes(UNRELATED);
    return {
      is_relevant: relevant,
      link_type: !relevant
        ? null
        : last.includes("Statement (solution)")
          ? "answers_question"
          : "prompts_question",
      rationale: "E2E の判定",
      relevanceScore: relevant ? 0.9 : 0,
    };
  },
};

/** プロンプトの目印で見分ける処理。上から順に見る */
const byMarker = [
  {
    // 会話からの意見の抽出。1 つの発言から、課題と解決策を 1 件ずつ作る
    marker: "Latest User Message:",
    answer: (all) => {
      const message = all
        .split("Latest User Message:\n---\n")[1]
        .split("\n---")[0];
      return {
        additions: [
          { type: "problem", statement: `課題「${message}」` },
          { type: "solution", statement: `解決策「${message}」` },
        ],
        updates: [],
      };
    },
  },
  {
    marker: "please generate relevant questions",
    answer: () => ({
      questions: ["朝の移動", "夜の移動"].map((topic) => ({
        question: `どうすれば${topic}をしやすくできるだろうか？`,
        tagLine: `${topic}の論点`,
        tags: ["交通"],
      })),
    }),
  },
  {
    marker: "Generate a report example",
    answer: (_all, last) => ({
      introduction: "E2E の意見まとめの導入",
      issues: [
        {
          title: "E2E の意見まとめの項目",
          description: `もとの意見は ${sourceIds(last).length} 件です。`,
          sources: sourceIds(last),
        },
      ],
    }),
  },
  {
    marker: "## 入力テキスト",
    answer: (_all, last) => {
      const sources = sourceIds(last.split("## 入力テキスト")[1]);
      return {
        axes: [
          {
            title: "E2E の対立軸",
            options: [
              { label: "増やす", description: "便を増やす", sources },
              { label: "保つ", description: "今の便を保つ", sources },
            ],
          },
        ],
        agreementPoints: [{ text: "E2E の合意点", sources }],
        disagreementPoints: [{ text: "E2E の対立点", sources }],
      };
    },
  },
  {
    marker: "## 変換する文章/記事",
    answer: () =>
      "<!DOCTYPE html><html><body><h1>E2E のイラスト要約</h1></body></html>",
  },
  {
    marker: '{"opinions":',
    answer: (_all, last) => ({
      groups: JSON.parse(last.slice(0, last.lastIndexOf("}") + 1)).opinions.map(
        ({ id, text }) => ({ summary: `その他: ${text}`, memberIds: [id] })
      ),
    }),
  },
  {
    marker: "<参考資料 資料名=",
    json: true,
    answer: () => ({ summary: "E2E の資料の概要", topics: ["バス"] }),
  },
];

/**
 * 更新テストのデータを作るとき（e2e/upgrade/make-data.sh）だけ使う、前の版のプロンプトへの答え。
 * 前の版は、答えの形が今と違う。いつもの E2E では使わず、今の版の誤りを隠さないようにする
 */
const byOldMarker = [
  {
    // v1.0 の、論点と意見の結び付け（json_schema を使わない）
    marker: "Analyze the relationship and provide the JSON output.",
    answer: (all, last) => bySchema.linking_judgement(all, last),
  },
  {
    // v2.0.0 までの論点まとめ。意見の番号（出典）が無く、合意点と対立点はただの文字列
    marker: "## 入力テキスト",
    answer: () => ({
      axes: [
        {
          title: "E2E の対立軸",
          options: [
            { label: "増やす", description: "便を増やす" },
            { label: "保つ", description: "今の便を保つ" },
          ],
        },
      ],
      agreementPoints: ["E2E の合意点"],
      disagreementPoints: ["E2E の対立点"],
    }),
  },
];
const markers = process.env.OLD_PROMPTS
  ? [...byOldMarker, ...byMarker]
  : byMarker;

const chatAnswer = (body) => {
  const messages = body.messages ?? [];
  const all = messages.map((m) => textOf(m.content)).join("\n");
  const last = textOf(messages.at(-1)?.content);

  const schemaName = body.response_format?.json_schema?.name;
  if (schemaName) {
    return bySchema[schemaName]?.(all, last);
  }
  const isJson = Boolean(body.response_format);
  // 参考資料は参加者との会話のプロンプトにも入るので、JSON を求める呼び出しに限る目印がある
  const handler = markers.find(
    ({ marker, json }) => all.includes(marker) && (!json || isJson)
  );
  if (handler) return handler.answer(all, last);
  // 残りは参加者との会話
  if (!isJson && messages.at(-1)?.role === "user") {
    return `「${last}」について、もう少し詳しく教えてください。`;
  }
  return undefined;
};

/** 同じ文には同じ向きの、長さ 1 のベクトルを返す */
const embed = (text, dimensions) => {
  const hash = createHash("sha512").update(String(text)).digest();
  const raw = Array.from(
    { length: dimensions },
    (_, i) => hash[i % 64] / 128 - 1 + Math.sin(i + hash[0])
  );
  const norm = Math.hypot(...raw);
  return raw.map((x) => x / norm);
};

const handle = (url, body) => {
  if (url.endsWith("/models")) {
    return {
      object: "list",
      data: [
        { id: "fake-chat", object: "model" },
        { id: "fake-embedding", object: "model" },
      ],
    };
  }
  if (url.endsWith("/embeddings")) {
    return {
      object: "list",
      model: body.model,
      data: [body.input].flat().map((text, index) => ({
        object: "embedding",
        index,
        embedding: embed(text, body.dimensions ?? 256),
      })),
      usage: { prompt_tokens: 1, total_tokens: 1 },
    };
  }
  if (!url.endsWith("/chat/completions")) return undefined;
  const answer = chatAnswer(body);
  if (answer === undefined) return undefined;
  return {
    id: "fake",
    object: "chat.completion",
    created: 1,
    model: body.model,
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: {
          role: "assistant",
          content: typeof answer === "string" ? answer : JSON.stringify(answer),
        },
      },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  };
};

createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  let result;
  try {
    result = handle(req.url, raw ? JSON.parse(raw) : {});
  } catch (error) {
    console.error(error);
  }
  if (!result) {
    console.error("答え方の分からない呼び出し:", req.url, raw.slice(0, 3000));
  }
  res.writeHead(result ? 200 : 400, { "content-type": "application/json" });
  res.end(
    JSON.stringify(
      result ?? { error: { message: "e2e/fake-llm.mjs に答え方がありません" } }
    )
  );
}).listen(8000);
