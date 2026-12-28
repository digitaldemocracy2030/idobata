/**
 * 重要論点の散布図のセクション（issue #301・#277）
 *
 * 目的: クラスタリング方式で重要論点を作ったときの意見の散布図と、まとまりの一覧を並べて表示し、
 *       管理者が下書きを公開するかを判断できるようにする。判断に使うのは、論点にならなかった大きなまとまりが
 *       無いか（漏れ）、下書きの文がまとまりの意見に合っているか（忠実さ）、下書きどうしが重なっていないか、
 *       まとまりの規模（意見の件数・書き手の人数）である。
 * 仕様:
 *   - 論点が1件でも残っている、最新のクラスタリングの記録を表示する（API が選ぶ）
 *   - 左にまとまりの一覧（番号・色・表題・論点の文・状態・意見の件数・書き手の人数、論点にしなかった理由）、
 *     右に散布図を置く（狭い画面では縦に並べる）。表題には論点の見出しを使う
 *   - 立場の判定をしたまとまりには、論点の形（争点提示型・方向型）と立場ごとの意見の件数、争点の案を出す（issue #277）。
 *     形を決めた根拠を管理者が確かめられるようにするため。件数だけを出し、意見ごとの立場は出さない
 *   - 一覧でまとまりを選ぶと、散布図でそのまとまりを強調し、そのまとまりの意見（課題文の最初の1文）を並べる。
 *     論点にしなかったまとまりも選べる（論点の漏れを確かめるため）。もう一度選ぶと解除する
 *   - placement で置き場所を変える
 *     - draftReview: 「下書きの確認」の中に置く。下書きのまとまりを含まない記録（下書きを LLM 方式で作り、
 *       残っているのが前に公開した論点の記録のとき）は、公開の判断の材料にならないため出さない
 *     - reference: 論点の一覧の下に、閉じた形で置く（下書きが無いとき）
 *   - 記録が無ければ（LLM 方式で作った論点しか無いなど）、クラスタリング方式で作ると表示されることを案内する
 *   - 論点のセットが変わったら（reloadKey が変わったら）読み込み直す
 * 注意: 一覧は散布図の凡例を兼ね、色だけに頼らずに、まとまりの内容を読めるようにする。
 */
import { useEffect, useState } from "react";
import type { FC } from "react";
import { apiClient } from "../../services/api/apiClient";
import type {
  ClusterMapCluster,
  ClusterMapStance,
  Question,
  QuestionClusterMap,
} from "../../services/api/types";
import HiddenOpinionBadge from "./HiddenOpinionBadge";
import QuestionClusterScatterPlot, {
  type ClusterLegendEntry,
  buildLegendEntries,
  describeEntry,
} from "./QuestionClusterScatterPlot";

/** 散布図の置き場所 */
type ClusterMapPlacement = "draftReview" | "reference";

/** 論点の状態の表示名 */
const QUESTION_STATUS_LABELS: Record<
  NonNullable<Question["status"]>,
  string
> = {
  draft: "下書き",
  published: "公開中",
  withdrawn: "取り下げ",
};

/** 論点の形の表示名（backend の QUESTION_FORM_NAMES と同じ名前） */
const QUESTION_FORM_LABELS: Record<ClusterMapStance["form"], string> = {
  contested: "争点提示型",
  directional: "方向型",
};

/** 論点の形と、形を決めた根拠（立場ごとの意見の件数・争点の案） */
const StanceSummary: FC<{ stance: ClusterMapStance }> = ({ stance }) => (
  <span className="mt-1 block text-muted-foreground">
    {`論点の形: ${QUESTION_FORM_LABELS[stance.form]}（推進 ${stance.supportCount}件・慎重 ${stance.concernCount}件・どちらでもない ${stance.neutralCount}件）`}
    {stance.proposal === null ? null : (
      <span className="block">{`争点の案: ${stance.proposal}`}</span>
    )}
  </span>
);

/** 読み込みの状態 */
type LoadState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "loaded"; clusterMap: QuestionClusterMap | null };

/** 論点にしなかった理由（下限）を書く */
const describeThreshold = (threshold: QuestionClusterMap["threshold"]) =>
  `意見が${threshold.min}件に届かない`;

/** まとまりの論点の欄に書く内容 */
const QuestionCell: FC<{
  cluster: ClusterMapCluster;
  threshold: QuestionClusterMap["threshold"];
}> = ({ cluster, threshold }) => {
  switch (cluster.question.kind) {
    case "exists":
      return (
        <>
          <span className="mr-2 inline-block rounded border border-border px-1.5 text-xs text-muted-foreground">
            {QUESTION_STATUS_LABELS[cluster.question.status]}
          </span>
          {cluster.question.questionText}
        </>
      );
    case "deleted":
      return (
        <span className="text-muted-foreground">
          論点を作ったが、破棄された
        </span>
      );
    case "none":
      return (
        <span className="text-muted-foreground">
          {`論点にしなかった（${describeThreshold(threshold)}）`}
        </span>
      );
    default: {
      const exhaustive: never = cluster.question;
      return exhaustive;
    }
  }
};

interface QuestionClusterMapSectionProps {
  themeId: string;
  /** 論点のセットが変わったことを伝える値。変わったら読み込み直す */
  reloadKey: unknown;
  /** 置き場所（「下書きの確認」の中か、論点の一覧の下か） */
  placement: ClusterMapPlacement;
}

/** 見出しの要素の ID（aria-labelledby で使う） */
const HEADING_ID = "question-cluster-map-heading";

const QuestionClusterMapSection: FC<QuestionClusterMapSectionProps> = ({
  themeId,
  reloadKey,
  placement,
}) => {
  const [state, setState] = useState<LoadState>({ kind: "loading" });

  // reloadKey は値そのものを使わず、変わったことだけを読み込み直しの合図にする
  useEffect(() => {
    // テーマの切り替え・読み込み直しが重なったときに、古い応答で上書きしない
    let isCurrent = true;
    setState({ kind: "loading" });
    apiClient.getQuestionClusterMap(themeId).then((result) => {
      if (!isCurrent) {
        return;
      }
      if (result.isErr()) {
        console.error("Failed to fetch question cluster map:", result.error);
        setState({ kind: "error" });
        return;
      }
      setState({ kind: "loaded", clusterMap: result.value });
    });
    return () => {
      isCurrent = false;
    };
  }, [themeId, reloadKey]);

  if (placement === "reference") {
    // 下書きが無いときは公開の判断に使わないため、閉じた形で置き、見たいときに開いてもらう
    return (
      <details className="mt-8 rounded-lg border border-border bg-background p-4 shadow-sm">
        <summary className="cursor-pointer">
          <h3
            id={HEADING_ID}
            className="inline text-lg font-semibold text-primary-dark"
          >
            意見の散布図（クラスタリング方式）
          </h3>
        </summary>
        <div className="mt-3">
          <QuestionClusterMapBody state={state} placement={placement} />
        </div>
      </details>
    );
  }
  return (
    <section className="mt-4" aria-labelledby={HEADING_ID}>
      <h4 id={HEADING_ID} className="text-base font-semibold mb-2">
        意見のまとまりと散布図
      </h4>
      <QuestionClusterMapBody state={state} placement={placement} />
    </section>
  );
};

/** 記録に、下書きの論点のまとまりが含まれるか */
const hasDraftCluster = (clusterMap: QuestionClusterMap) =>
  clusterMap.clusters.some(
    (cluster) =>
      cluster.question.kind === "exists" && cluster.question.status === "draft"
  );

/** クラスタリング方式で作ると散布図を見られることの案内 */
const CLUSTERING_GUIDE =
  "クラスタリング方式で重要論点を作ると、意見のまとまりと論点の対応を散布図で確かめられます。";

/** 読み込みの状態に応じた本文 */
const QuestionClusterMapBody: FC<{
  state: LoadState;
  placement: ClusterMapPlacement;
}> = ({ state, placement }) => {
  if (state.kind === "loading") {
    return <p className="text-sm text-muted-foreground">読み込み中...</p>;
  }
  if (state.kind === "error") {
    return (
      <p className="text-sm text-destructive">
        意見の散布図の読み込みに失敗しました。
      </p>
    );
  }
  const { clusterMap } = state;
  // 「下書きの確認」では、下書きを作ったときの記録だけを公開の判断の材料として出す
  const isShown =
    clusterMap !== null &&
    (placement === "reference" || hasDraftCluster(clusterMap));
  if (!isShown) {
    return (
      <p className="p-4 text-sm text-muted-foreground border border-dashed border-border rounded-lg">
        {placement === "draftReview"
          ? `この下書きには散布図がありません。${CLUSTERING_GUIDE}`
          : CLUSTERING_GUIDE}
      </p>
    );
  }
  // 読み込み直したら選択を解除するため、記録ごとに作り直す
  return <ClusterReview key={clusterMap.createdAt} clusterMap={clusterMap} />;
};

/** まとまりの一覧と散布図を並べ、選んだまとまりを強調して、その意見を並べる */
const ClusterReview: FC<{ clusterMap: QuestionClusterMap }> = ({
  clusterMap,
}) => {
  const [selectedLabel, setSelectedLabel] = useState<number | null>(null);
  const entries = buildLegendEntries(clusterMap.clusters);
  const selectedEntry =
    entries.find((entry) => entry.cluster.label === selectedLabel) ?? null;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {`${new Date(clusterMap.createdAt).toLocaleString("ja-JP")} に論点を作ったときのクラスタリングの結果です（埋め込みモデル: ${clusterMap.embeddingModel}）。`}
        点の1つが1件の意見で、位置が近いほど内容の近い意見です。縦横の軸そのものに意味はありません。
        まとまりを選ぶと、散布図で強調し、そのまとまりの意見を並べます。
      </p>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <ul
          aria-label="意見のまとまり"
          className="space-y-2 lg:max-h-[36rem] lg:overflow-y-auto"
        >
          {entries.map((entry) => {
            const isSelected = entry.cluster.label === selectedLabel;
            return (
              <li key={entry.cluster.label}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() =>
                    setSelectedLabel(isSelected ? null : entry.cluster.label)
                  }
                  className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-muted/50 focus:outline-none focus:ring-2 focus:ring-ring ${isSelected ? "border-primary bg-muted/50" : "border-border"}`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <span
                      aria-hidden="true"
                      className="inline-block h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: entry.color }}
                    />
                    {entry.name === null ? null : (
                      <span className="shrink-0">{entry.name}</span>
                    )}
                    {entry.title === null ? null : <span>{entry.title}</span>}
                  </span>
                  <span className="mt-1 block">
                    <QuestionCell
                      cluster={entry.cluster}
                      threshold={clusterMap.threshold}
                    />
                  </span>
                  <span className="mt-1 block text-muted-foreground">
                    {`意見 ${entry.cluster.problemCount}件・書き手 `}
                    {/* 書き手が分からない意見（インポート由来など）は人数に数えないため、0 人は「分からない」を表す */}
                    {entry.cluster.writerCount > 0
                      ? `${entry.cluster.writerCount}人`
                      : "不明"}
                  </span>
                  {entry.cluster.stance === null ? null : (
                    <StanceSummary stance={entry.cluster.stance} />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="space-y-3">
          <QuestionClusterScatterPlot
            clusterMap={clusterMap}
            entries={entries}
            selectedLabel={selectedLabel}
          />
          <SelectedClusterOpinions
            clusterMap={clusterMap}
            entry={selectedEntry}
          />
        </div>
      </div>
    </div>
  );
};

/** 選んだまとまりの意見を並べる（意見の文を隠すテーマでは件数だけを伝える） */
const SelectedClusterOpinions: FC<{
  clusterMap: QuestionClusterMap;
  entry: ClusterLegendEntry | null;
}> = ({ clusterMap, entry }) => {
  if (entry === null) {
    return (
      <p className="text-sm text-muted-foreground">
        一覧でまとまりを選ぶと、そのまとまりの意見をここに並べます。
      </p>
    );
  }
  const name = describeEntry(entry);
  const members = clusterMap.points.filter(
    (point) => point.label === entry.cluster.label
  );
  return (
    <div>
      <p className="text-sm font-medium">{`${name}の意見（${members.length}件）`}</p>
      <ul
        aria-label={`${name}の意見`}
        className="mt-1 max-h-64 list-disc space-y-1 overflow-y-auto pl-5 text-sm"
      >
        {members.map((point, index) => (
          // 同じ文の意見がありうるため、まとまりの中の順番をキーにする（並びは記録の順で変わらない）
          // biome-ignore lint/suspicious/noArrayIndexKey: 意見は ID を持たず、並びは変わらない
          <li key={index}>
            <HiddenOpinionBadge visibility={point.visibility} />
            {point.text ?? "（削除された意見）"}
          </li>
        ))}
      </ul>
    </div>
  );
};

export default QuestionClusterMapSection;
