/**
 * 「意見への反応」パネル（Issue #275）
 *
 * 目的: テーマ編集画面で、どの意見に「私もそう思う」「自分の場合は少し違う」が付いたかを、
 *       管理者が確かめられるようにする。
 * 注意: 反応が付いた意見だけを表示する。件数は端末・ブラウザごとの区別で数えたもので、
 *       正確な人数ではないため、そのことを画面にも書く。
 *       自動では読み直さず、管理者が「再読み込み」で最新の件数を取り直す。
 *       ただし、同じ画面で意見の公開の状態を変えたとき（opinionsVersion が変わったとき）は読み直す。
 */
import { useCallback, useEffect, useState } from "react";
import { apiClient } from "../../services/api/apiClient";
import type { OpinionReactionSummary } from "../../services/api/types";
import { Button } from "../ui/button";
import HiddenOpinionBadge from "./HiddenOpinionBadge";

interface OpinionReactionsPanelProps {
  themeId: string;
  /** 変えると、意見を読み直す（意見を非公開にした・元に戻したとき。Issue #512） */
  opinionsVersion?: number;
}

/** 読み込みの状態 */
type LoadState =
  | { kind: "loading" }
  | { kind: "loaded"; opinions: OpinionReactionSummary[] }
  | { kind: "failed" };

/** 意見の種類の表示名 */
const OPINION_TYPE_LABELS: Record<OpinionReactionSummary["type"], string> = {
  problem: "課題",
  solution: "解決策",
  otherOpinion: "その他の意見",
};

/** 並べ替えの選択肢 */
const SORT_OPTIONS = [
  { value: "agree", label: "「私もそう思う」の多い順" },
  { value: "differ", label: "「自分の場合は少し違う」の多い順" },
  { value: "newest", label: "意見の新しい順" },
] as const;

type SortOrder = (typeof SORT_OPTIONS)[number]["value"];

/**
 * 意見を並べ替える
 *
 * 注意: API は新しい順に返す。件数が同じ意見は、その順のまま並ぶ。
 */
const sortOpinions = (
  opinions: OpinionReactionSummary[],
  order: SortOrder
): OpinionReactionSummary[] => {
  switch (order) {
    case "agree":
      return [...opinions].sort((a, b) => b.agreeCount - a.agreeCount);
    case "differ":
      return [...opinions].sort((a, b) => b.differCount - a.differCount);
    case "newest":
      return opinions;
    default: {
      const _exhaustive: never = order;
      return _exhaustive;
    }
  }
};

const HEADER_CELL_CLASS =
  "px-4 py-3 text-left text-sm font-medium text-muted-foreground";

const OpinionReactionsPanel = ({
  themeId,
  opinionsVersion = 0,
}: OpinionReactionsPanelProps) => {
  const [loadState, setLoadState] = useState<LoadState>({ kind: "loading" });
  const [sortOrder, setSortOrder] = useState<SortOrder>("agree");

  /** 反応が付いた意見と件数を読み込む */
  const load = useCallback(async () => {
    setLoadState({ kind: "loading" });
    const result = await apiClient.getOpinionReactions(themeId);
    result.match(
      (opinions) => setLoadState({ kind: "loaded", opinions }),
      (error) => {
        console.error(
          "Failed to fetch opinion reactions for theme %s:",
          themeId,
          error
        );
        setLoadState({ kind: "failed" });
      }
    );
  }, [themeId]);

  // opinionsVersion は、変わったら読み直すための合図
  useEffect(() => {
    load();
  }, [load, opinionsVersion]);

  return (
    <div>
      <h2 className="text-xl font-bold mb-2">意見への反応</h2>
      <p className="text-sm text-muted-foreground">
        参加者が「私もそう思う」「自分の場合は少し違う」を選んだ意見の一覧です。反応が付いていない意見は表示しません。「その他の意見」は、作り直す前のものも含みます。
      </p>
      <p className="text-sm text-muted-foreground mb-4">
        件数は端末ごとに数えたもので、正確な人数ではありません。同じ端末から同じ意見への反応は、最後の1件だけを数えます。
      </p>

      <div className="flex flex-wrap items-center gap-4 mb-4">
        <label className="text-sm">
          並べ替え
          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as SortOrder)}
            className="ml-2 px-3 py-2 border border-input rounded text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <Button
          type="button"
          variant="outline"
          onClick={load}
          disabled={loadState.kind === "loading"}
        >
          再読み込み
        </Button>
      </div>

      {loadState.kind === "loading" && (
        <p className="text-muted-foreground">読み込み中...</p>
      )}
      {loadState.kind === "failed" && (
        <p className="text-destructive" role="alert">
          意見への反応の読み込みに失敗しました。
        </p>
      )}
      {loadState.kind === "loaded" && loadState.opinions.length === 0 && (
        <p className="text-muted-foreground">
          まだ反応が付いた意見はありません。
        </p>
      )}
      {loadState.kind === "loaded" && loadState.opinions.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="min-w-full divide-y divide-border">
            <thead className="bg-muted">
              <tr>
                <th scope="col" className={HEADER_CELL_CLASS}>
                  意見
                </th>
                <th
                  scope="col"
                  className={`${HEADER_CELL_CLASS} whitespace-nowrap`}
                >
                  種類
                </th>
                <th
                  scope="col"
                  className={`${HEADER_CELL_CLASS} whitespace-nowrap`}
                >
                  私もそう思う
                </th>
                <th
                  scope="col"
                  className={`${HEADER_CELL_CLASS} whitespace-nowrap`}
                >
                  自分の場合は少し違う
                </th>
              </tr>
            </thead>
            <tbody className="bg-background divide-y divide-border">
              {sortOpinions(loadState.opinions, sortOrder).map((opinion) => (
                <tr key={`${opinion.type}:${opinion.id}`}>
                  <td className="px-4 py-3 text-sm min-w-[20rem]">
                    <HiddenOpinionBadge visibility={opinion.visibility} />
                    {opinion.statement}
                  </td>
                  <td className="px-4 py-3 text-sm text-muted-foreground whitespace-nowrap">
                    {OPINION_TYPE_LABELS[opinion.type]}
                  </td>
                  <td className="px-4 py-3 text-sm">{opinion.agreeCount}</td>
                  <td className="px-4 py-3 text-sm">{opinion.differCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default OpinionReactionsPanel;
