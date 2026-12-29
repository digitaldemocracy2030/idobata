/**
 * 「その他の意見」の要約の、材料になりうる意見（Issue #512）
 *
 * 目的: 非公開にした意見が要約に残っていないかを、どの箇所でも同じ規則で確かめる。
 * 仕様:
 *   - 材料をすべて記録した版（recordsAllSources）では、グループの problemIds と solutionIds をそのまま使う
 *   - 記録の無い以前の版（v2.0.0 まで）では、同じ版のすべてのグループの材料とみなす。2つのグループに入った意見を、
 *     前のグループにだけ記録しているため、どの要約に使われたかを後から区別できない
 * 注意: 要約を見せてよいかを確かめるときは、problemIds・solutionIds を直接読まず、必ずこの関数を使う。
 */
import type { Types } from "mongoose";
import type { IOtherOpinionGroup, IOtherOpinions } from "../types/index.js";

type GroupSources = Pick<IOtherOpinionGroup, "problemIds" | "solutionIds">;

const listSourceIds = ({
  problemIds,
  solutionIds = [],
}: GroupSources): Types.ObjectId[] => [...problemIds, ...solutionIds];

/** グループの要約の材料になりうる課題と解決策の ID を返す */
export const findGroupSourceIds = (
  version: Pick<IOtherOpinions, "groups" | "recordsAllSources">,
  group: GroupSources
): Types.ObjectId[] =>
  version.recordsAllSources
    ? listSourceIds(group)
    : version.groups.flatMap(listSourceIds);
