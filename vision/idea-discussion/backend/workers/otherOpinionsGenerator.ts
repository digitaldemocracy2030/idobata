/**
 * 「その他の意見」の生成
 *
 * 目的: 重要論点に拾われなかった意見を、テーマごとにまとめる（issue #147）。
 *       #146 の追加実験では、匿名投稿の40%がどの重要論点にもリンクされず、参加者向けの集約に現れなかった。
 * 仕様:
 *   - 材料は、テーマの課題のうち、表示される重要論点のどれにも関連度の基準
 *     （constants/questionLinkRelevance.ts）を満たすリンクがないもの。
 *     リンクがない課題・弱いリンクしかない課題が入る
 *   - LLM で趣旨が近い課題をグループに分け、グループごとに要約させる
 *   - 結果は上書きせず、版を重ねて保存する
 * 注意: プロンプトはパイプライン設定（Theme.pipelineConfig）で上書きできない。
 */
import { shownOpinionCondition } from "../constants/opinionVisibility.js";
import { isRelevantQuestionLink } from "../constants/questionLinkRelevance.js";
import { isActiveQuestion } from "../constants/questionStatuses.js";
import OtherOpinions from "../models/OtherOpinions.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import { resolveTierModel } from "../services/llmConnectionService.js";
import { type LLMMessage, callLLM } from "../services/llmService.js";
import type { IOtherOpinions } from "../types/index.js";

/** 「その他の意見」の生成に使う、OpenRouter のときの既定モデル（レポート例と同じ）。標準の段のモデルを登録していればそちらを使う */
const OTHER_OPINIONS_MODEL = "google/gemini-3.8-flash";

/** LLM に渡す1件の意見 */
interface OpinionInput {
  id: string;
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

入力の意見は、それぞれ ID（id）を持ちます。
次の規則で意見をグループに分け、グループごとに要約を書いてください。

${[
  "趣旨が近い意見を同じグループにまとめてください。1つの意見は、1つのグループにだけ入れてください。",
  "趣旨の近い意見がない意見は、その意見だけでグループにしてください。",
  "要約には、グループの意見の多くに共通する趣旨を書いてください。",
  "意見の言い回しを写さず、自分の言葉で書いてください。",
  "要約は1〜3文の日本語で書いてください。",
]
  .map((rule, i) => `${i + 1}. ${rule}`)
  .join("\n")}

出力は次の形式の JSON だけにしてください。
{"groups": [{"summary": "要約", "memberIds": ["意見の ID", ...]}]}`;

/**
 * 表示される重要論点のどれにも強くリンクされていない課題を集める
 *
 * @param themeId - 対象のテーマ
 * @returns 材料にする課題（_id・statement・sourceType・sourceOriginId）
 */
const findUncoveredProblems = async (themeId: string) => {
  // 下書きの論点（issue #272）は参加者に見せていないため、その論点で扱われた課題も「拾われなかった意見」とする
  const questions = (
    await SharpQuestion.find({ themeId }).select("_id themeId status").lean()
  ).filter(isActiveQuestion);

  const links = await QuestionLink.find({
    questionId: { $in: questions.map((q) => q._id) },
    linkedItemType: "problem",
  }).lean();
  // スコアの閾値はクエリではなくここで判定する（スコアのないリンクを確実に除くため）
  const coveredProblemIds = new Set(
    links
      .filter(isRelevantQuestionLink)
      .map((link) => String(link.linkedItemId))
  );

  // 非公開にした意見（Issue #512）は材料にしない
  const problems = await Problem.find({ themeId, ...shownOpinionCondition })
    .select("statement sourceType sourceOriginId")
    .lean();
  return problems.filter((p) => !coveredProblemIds.has(String(p._id)));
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
  const uncoveredProblems = await findUncoveredProblems(themeId);

  const opinions: OpinionInput[] = uncoveredProblems.map((p) => ({
    id: String(p._id),
    text: p.statement,
  }));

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
  // 前のグループに入った意見も、要約の材料になっているため problemIds に残す。
  // 残さないと、その意見を非公開にしても（Issue #512）、この要約が参加者に見え続ける
  const materialIds = new Set(opinions.map((o) => o.id));
  const usedIds = new Set<string>();
  const acceptedGroups = groups.flatMap((group) => {
    const memberIds = [...new Set(group.memberIds)].filter((id) =>
      materialIds.has(id)
    );
    if (memberIds.every((id) => usedIds.has(id))) {
      return [];
    }
    for (const id of memberIds) {
      usedIds.add(id);
    }
    return [{ summary: group.summary, problemIds: memberIds }];
  });

  const latest = await OtherOpinions.findOne({ themeId }).sort({
    version: -1,
  });
  const otherOpinions = new OtherOpinions({
    themeId,
    groups: acceptedGroups,
    recordsAllSources: true,
    version: latest ? latest.version + 1 : 1,
  });
  await otherOpinions.save();
  console.log(
    `[OtherOpinionsGenerator] Saved other opinions (version ${otherOpinions.version}, ${acceptedGroups.length} groups) for theme ${themeId}`
  );
  return otherOpinions;
};
