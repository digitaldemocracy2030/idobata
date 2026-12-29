/**
 * 「その他の意見」の要約の、材料になりうる意見（Issue #512）
 *
 * 目的: 非公開にした意見が要約に残っていないかを、どの箇所でも同じ規則で確かめる。
 * 仕様:
 *   - LLM に渡した意見を記録した版（sourceProblemIds・sourceSolutionIds）では、そのすべてを、どのグループの材料ともみなす。
 *     LLM は渡された意見をすべて読んで要約を書くので、LLM の返した ID から作るグループごとの記録は、
 *     要約の中身とずれることがある（ID を書き落とす、別のグループにだけ書く）。意見の文に仕込んだ指示でも起きる
 *   - その記録が無く、グループごとに材料をすべて記録した版（recordsAllSources）では、グループの problemIds と solutionIds を使う
 *   - どちらの記録も無い以前の版（v2.0.0 まで）では、同じ版のすべてのグループの材料とみなす。2つのグループに入った意見を、
 *     前のグループにだけ記録しているため、どの要約に使われたかを後から区別できない
 * 注意: 要約を見せてよいかを確かめるときは、problemIds・solutionIds を直接読まず、必ずこのファイルの関数を使う。
 */
import type { Types } from "mongoose";
import type { IOtherOpinionGroup, IOtherOpinions } from "../types/index.js";

type GroupSources = Pick<IOtherOpinionGroup, "problemIds" | "solutionIds">;
type VersionSources = Pick<
  IOtherOpinions,
  "groups" | "recordsAllSources" | "sourceProblemIds" | "sourceSolutionIds"
>;

const listSourceIds = ({
  problemIds,
  solutionIds = [],
}: GroupSources): Types.ObjectId[] => [...problemIds, ...solutionIds];

/** 版が、LLM に渡した意見の記録を持つか（空の配列も、記録として扱う） */
const recordsVersionSources = ({
  sourceProblemIds,
  sourceSolutionIds,
}: VersionSources): boolean =>
  sourceProblemIds !== undefined || sourceSolutionIds !== undefined;

/** 版のどれかのグループの材料になりうる課題と解決策の ID を、すべて返す */
export const findVersionSourceIds = (
  version: VersionSources
): Types.ObjectId[] => [
  ...(version.sourceProblemIds ?? []),
  ...(version.sourceSolutionIds ?? []),
  // グループの記録も足す。版の記録に無い ID がグループにあっても（手で直したデータなど）、見せる側に倒さない
  ...version.groups.flatMap(listSourceIds),
];

/** グループの要約の材料になりうる課題と解決策の ID を返す */
export const findGroupSourceIds = (
  version: VersionSources,
  group: GroupSources
): Types.ObjectId[] =>
  !recordsVersionSources(version) && version.recordsAllSources
    ? listSourceIds(group)
    : findVersionSourceIds(version);

/**
 * 指定した意見を材料にしうる版を探す、検索条件を返す
 *
 * @param type - 意見の種類
 * @param opinionId - 意見の ID
 */
export const versionMadeFromOpinionCondition = (
  type: "problem" | "solution",
  opinionId: string
) => ({
  $or:
    type === "problem"
      ? [{ sourceProblemIds: opinionId }, { "groups.problemIds": opinionId }]
      : [{ sourceSolutionIds: opinionId }, { "groups.solutionIds": opinionId }],
});
