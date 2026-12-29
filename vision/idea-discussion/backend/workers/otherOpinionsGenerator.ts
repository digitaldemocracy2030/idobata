/**
 * 「その他の意見」の生成
 *
 * 目的: 重要論点に拾われなかった意見を、テーマごとにまとめる（issue #147）。
 *       #146 の追加実験では、匿名投稿の40%がどの重要論点にもリンクされず、参加者向けの集約に現れなかった。
 * 仕様:
 *   - 材料は、テーマの課題と解決策のうち、表示される重要論点のどれにも関連度の基準
 *     （constants/questionLinkRelevance.ts）を満たすリンクがないもの。
 *     リンクがない意見・弱いリンクしかない意見が入る。
 *     「続けてほしい」「反対」のような賛否は解決策として抽出されるため、課題だけを材料にすると、
 *     重要論点に結び付かなかった賛否が、どのまとめにも出ない
 *   - LLM で趣旨が近い意見をグループに分け、グループごとに要約させる
 *   - 結果は上書きせず、版を重ねて保存する
 *   - 版ごとに、LLM に渡した意見をすべて材料として記録する（sourceProblemIds・sourceSolutionIds）。
 *     1件でも非公開になったら、その版の要約をすべて見せない（services/otherOpinionSources.ts）
 * 注意: プロンプトはパイプライン設定（Theme.pipelineConfig）で上書きできない。
 */
import { shownOpinionCondition } from "../constants/opinionVisibility.js";
import { isRelevantQuestionLink } from "../constants/questionLinkRelevance.js";
import { isActiveQuestion } from "../constants/questionStatuses.js";
import OtherOpinions from "../models/OtherOpinions.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import { resolveTierModel } from "../services/llmConnectionService.js";
import { type LLMMessage, callLLM } from "../services/llmService.js";
import type { IOtherOpinions } from "../types/index.js";

/** 「その他の意見」の生成に使う、OpenRouter のときの既定モデル（レポート例と同じ）。標準の段のモデルを登録していればそちらを使う */
const OTHER_OPINIONS_MODEL = "google/gemini-3.8-flash";

/** LLM に渡す1件の意見 */
interface OpinionInput {
  id: string;
  kind: "課題" | "解決策";
  text: string;
}

/** LLM が返すグループ */
interface GroupOutput {
  summary: string;
  memberIds: string[];
}

/** LLM の出力が、想定どおりのグループの一覧かを確かめる */
const isGroupsOutput = (value: unknown): value is { groups: GroupOutput[] } => {
  if (typeof value !== "object" || value === null || !("groups" in value)) {
    return false;
  }
  const { groups } = value;
  return (
    Array.isArray(groups) &&
    groups.every(
      (group: unknown) =>
        typeof group === "object" &&
        group !== null &&
        "summary" in group &&
        typeof group.summary === "string" &&
        group.summary !== "" &&
        "memberIds" in group &&
        Array.isArray(group.memberIds) &&
        group.memberIds.every((id: unknown) => typeof id === "string")
    )
  );
};

/** システムプロンプト */
const SYSTEM_PROMPT = `あなたは、職場で集めた意見のうち、重要論点に拾われなかったものをまとめる担当です。

入力の意見は、それぞれ ID（id）と種類（kind）を持ちます。種類は、困りごとを述べた「課題」か、提案・要望・賛否を述べた「解決策」です。
次の規則で意見をグループに分け、グループごとに要約を書いてください。

${[
  "趣旨が近い意見を同じグループにまとめてください。1つの意見は、1つのグループにだけ入れてください。",
  "趣旨の近い意見がない意見は、その意見だけでグループにしてください。",
  "賛成と反対のように立場が違う意見は、同じグループにしないでください。",
  "要約には、グループの意見の多くに共通する趣旨を書いてください。",
  "意見の言い回しを写さず、自分の言葉で書いてください。",
  "要約は1〜3文の日本語で書いてください。",
]
  .map((rule, i) => `${i + 1}. ${rule}`)
  .join("\n")}

出力は次の形式の JSON だけにしてください。
{"groups": [{"summary": "要約", "memberIds": ["意見の ID", ...]}]}`;

/**
 * 表示される重要論点のどれにも強くリンクされていない課題と解決策を集める
 *
 * @param themeId - 対象のテーマ
 * @returns 材料にする課題と解決策
 */
const findUncoveredOpinions = async (
  themeId: string
): Promise<OpinionInput[]> => {
  // 下書きの論点（issue #272）は参加者に見せていないため、その論点で扱われた意見も「拾われなかった意見」とする
  const questions = (
    await SharpQuestion.find({ themeId }).select("_id themeId status").lean()
  ).filter(isActiveQuestion);

  const links = await QuestionLink.find({
    questionId: { $in: questions.map((q) => q._id) },
  }).lean();
  // スコアの閾値はクエリではなくここで判定する（スコアのないリンクを確実に除くため）
  const coveredIds = new Set(
    links
      .filter(isRelevantQuestionLink)
      .map((link) => String(link.linkedItemId))
  );

  // 非公開にした意見（Issue #512）は材料にしない
  const condition = { themeId, ...shownOpinionCondition };
  const [problems, solutions] = await Promise.all([
    Problem.find(condition).select("statement").lean(),
    Solution.find(condition).select("statement").lean(),
  ]);
  return [
    ...problems.map(({ _id, statement }) => ({
      id: String(_id),
      kind: "課題" as const,
      text: statement,
    })),
    ...solutions.map(({ _id, statement }) => ({
      id: String(_id),
      kind: "解決策" as const,
      text: statement,
    })),
  ].filter(({ id }) => !coveredIds.has(id));
};

/**
 * テーマの「その他の意見」を生成して保存する
 *
 * @param themeId - 対象のテーマ
 * @returns 保存した「その他の意見」
 * @throws テーマが見つからない場合、LLM の出力が想定の形でない場合
 */
export const generateOtherOpinions = async (
  themeId: string
): Promise<IOtherOpinions> => {
  const theme = await Theme.findById(themeId).select("_id").lean();
  if (theme === null) {
    throw new Error(`Theme not found: ${themeId}`);
  }
  const opinions = await findUncoveredOpinions(themeId);

  let groups: GroupOutput[] = [];
  if (opinions.length > 0) {
    const messages: LLMMessage[] = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: JSON.stringify({ opinions }) },
    ];
    const response = await callLLM(
      messages,
      true,
      await resolveTierModel("standard", OTHER_OPINIONS_MODEL),
      { purpose: "other_opinions" }
    );
    if (!isGroupsOutput(response)) {
      throw new Error(
        "Invalid response format from LLM for other opinions generation."
      );
    }
    groups = response.groups;
  } else {
    console.log(
      `[OtherOpinionsGenerator] Theme ${themeId} has no opinions that can be summarized. Saving an empty version.`
    );
  }

  // 材料にない ID を捨て、前のグループに入った意見しかないグループは保存しない。
  // 前のグループに入った意見も、要約の材料になっているため、記録に残す。
  // 残さないと、その意見を非公開にしても（Issue #512）、この要約が参加者に見え続ける
  const kindById = new Map(opinions.map(({ id, kind }) => [id, kind]));
  const usedIds = new Set<string>();
  const acceptedGroups = groups.flatMap((group) => {
    const memberIds = [...new Set(group.memberIds)].filter((id) =>
      kindById.has(id)
    );
    if (memberIds.every((id) => usedIds.has(id))) {
      return [];
    }
    for (const id of memberIds) {
      usedIds.add(id);
    }
    return [
      {
        summary: group.summary,
        problemIds: memberIds.filter((id) => kindById.get(id) === "課題"),
        solutionIds: memberIds.filter((id) => kindById.get(id) === "解決策"),
      },
    ];
  });

  const latest = await OtherOpinions.findOne({ themeId }).sort({
    version: -1,
  });
  const otherOpinions = new OtherOpinions({
    themeId,
    groups: acceptedGroups,
    recordsAllSources: true,
    // 材料の記録は、LLM の返した memberIds ではなく、LLM に渡した一覧から作る。
    // LLM は渡された意見をすべて読むため、ID を書き落とした意見や、別のグループに書いた意見の中身が、要約に入ることがある
    sourceProblemIds: opinions
      .filter(({ kind }) => kind === "課題")
      .map(({ id }) => id),
    sourceSolutionIds: opinions
      .filter(({ kind }) => kind === "解決策")
      .map(({ id }) => id),
    version: latest ? latest.version + 1 : 1,
  });
  await otherOpinions.save();
  console.log(
    `[OtherOpinionsGenerator] Saved other opinions (version ${otherOpinions.version}, ${acceptedGroups.length} groups) for theme ${themeId}`
  );
  return otherOpinions;
};
