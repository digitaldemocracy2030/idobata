/**
 * 「意見」パネル（Issue #512）
 *
 * 目的: テーマ編集画面で、AI が会話から抜き出した意見（課題・解決策）をすべて確かめ、
 *       個人情報や中傷が入ったものを1件ずつ非公開にし、元に戻せるようにする。
 * 仕様:
 *   - 確認待ちの意見（管理者が確かめてから公開するテーマ）は、読んで選んだものをまとめて公開する。
 *     選べるのは、いま出ているページの意見だけ（読んでいない意見を公開しないため）
 *   - 非公開の意見も、文と理由の区分・日付とともに並べる。並びは API が返す新しい順
 *   - 文での検索と、種類・公開の状態での絞り込みは、読み込んだ一覧に対して画面の中で行う。50件ずつに分けて出す
 *   - 非公開にしたら、作り直しが要る生成物を案内する。続けて非公開にした分もまとめて出し、元に戻した意見の分は除く
 *   - 非公開にした意見への反応から抽出した、公開中の意見も並べ、そこから続けて非公開にできるようにする
 * 注意: 作り直しの案内は、この画面を開いている間だけ残る。作り直したかどうかは調べない。
 */
import { useCallback, useEffect, useState } from "react";
import type { FC } from "react";
import { Link } from "react-router-dom";
import {
  OPINION_HIDING_REASON_LABELS,
  OPINION_TYPE_LABELS,
} from "../../constants/opinionHiding";
import { apiClient } from "../../services/api/apiClient";
import type {
  HiddenOpinionResult,
  Opinion,
  RestoredOpinionResult,
  StaleOutputs,
} from "../../services/api/types";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import HiddenOpinionBadge from "./HiddenOpinionBadge";
import OpinionVisibilityDialog from "./OpinionVisibilityDialog";

interface OpinionsPanelProps {
  themeId: string;
  /** 変わったら、一覧を読み直す（確認待ちの案内から開いたときに、新しい意見を出すため） */
  reloadKey?: number;
  /** 意見の公開の状態を変えたときに呼ぶ（同じ画面のほかのパネルを読み直すため） */
  onVisibilityChanged?: () => void;
}

/** 読み込みの状態 */
type LoadState =
  | { kind: "loading" }
  | { kind: "loaded"; opinions: Opinion[] }
  | { kind: "failed" };

/** 絞り込みの条件。all は絞り込まない */
interface OpinionFilter {
  text: string;
  type: "all" | Opinion["type"];
  visibility: "all" | Opinion["visibility"];
}

const INITIAL_FILTER: OpinionFilter = {
  text: "",
  type: "all",
  visibility: "all",
};

/** 1ページに出す意見の件数 */
const PAGE_SIZE = 50;

/** 全角・半角と大文字・小文字の違いを無視して探せるよう、文をそろえる */
const normalizeForSearch = (text: string): string =>
  text.normalize("NFKC").toLowerCase();

/** 条件に当たる意見を、並びを変えずに取り出す */
const filterOpinions = (
  opinions: Opinion[],
  { text, type, visibility }: OpinionFilter
): Opinion[] => {
  const query = normalizeForSearch(text.trim());
  return opinions.filter(
    (opinion) =>
      (type === "all" || opinion.type === type) &&
      (visibility === "all" || opinion.visibility === visibility) &&
      normalizeForSearch(opinion.statement).includes(query)
  );
};

/** 日時を「2026年12月1日」の形の日本時間の日付にする */
const formatDate = (date: string): string =>
  new Date(date).toLocaleDateString("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Tokyo",
  });

const SELECT_CLASS =
  "ml-2 px-3 py-2 border border-input rounded text-sm focus:outline-none focus:ring-2 focus:ring-ring";

/** 続けて非公開にした意見の、作り直しが要る生成物を、論点ごとに1つにまとめる */
const mergeStaleOutputs = (results: StaleOutputs[]): StaleOutputs => {
  const byQuestion = new Map<string, StaleOutputs["staleOutputs"][number]>();
  for (const output of results.flatMap((result) => result.staleOutputs)) {
    const merged = byQuestion.get(output.questionId);
    byQuestion.set(output.questionId, {
      ...output,
      debate: output.debate || merged?.debate === true,
      report: output.report || merged?.report === true,
      visual: output.visual || merged?.visual === true,
    });
  }
  return {
    staleOutputs: [...byQuestion.values()],
    otherOpinionsStale: results.some((result) => result.otherOpinionsStale),
  };
};

/** 作り直しが要る生成物の案内。無ければ何も出さない */
const StaleOutputsNotice: FC<StaleOutputs & { onClose: () => void }> = ({
  staleOutputs,
  otherOpinionsStale,
  onClose,
}) => {
  if (staleOutputs.length === 0 && !otherOpinionsStale) {
    return null;
  }
  return (
    <section
      aria-label="作り直しが必要なもの"
      className="mb-4 rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
    >
      <h3 className="mb-1 font-semibold">作り直しが必要なもの</h3>
      <p>
        次のものは、非公開にした意見か、非公開の間に文が変わった意見を材料にしているため、作り直すまで参加者に見えません。
      </p>
      <ul className="my-2 list-disc space-y-1 pl-5">
        {staleOutputs.map((output) => (
          <li key={output.questionId}>
            {`「${output.questionText}」の${[
              output.debate && "論点まとめ",
              output.visual && "イラストまとめ",
              output.report && "市民意見レポート",
            ]
              .filter(Boolean)
              .join("・")}`}
          </li>
        ))}
        {otherOpinionsStale && <li>「その他の意見」の要約</li>}
      </ul>
      <p className="mb-2">
        {staleOutputs.length > 0 && (
          <Link to="?tab=questions" className="mr-4 underline">
            「重要論点」タブで作り直す
          </Link>
        )}
        {otherOpinionsStale && (
          <Link to="?tab=opinions" className="underline">
            「その他の意見」タブで作り直す
          </Link>
        )}
      </p>
      {staleOutputs.length > 0 && (
        <p className="mb-2">
          公開中の意見が1件も結び付いていない論点では、作り直せません。意見を元に戻すか、別の意見が結び付いてから作り直すまで、見えないままです。
        </p>
      )}
      <p className="mb-2">
        この案内は、ページを離れると消えます。作り直したら閉じてください。
      </p>
      <Button type="button" variant="outline" size="sm" onClick={onClose}>
        案内を閉じる
      </Button>
    </section>
  );
};

/** 非公開にした意見への反応から抽出した、公開中の意見の案内。無ければ何も出さない */
const DerivedOpinionsNotice: FC<{
  opinions: Opinion[];
  onSelect: (opinion: Opinion) => void;
  onClose: () => void;
}> = ({ opinions, onSelect, onClose }) => {
  if (opinions.length === 0) {
    return null;
  }
  return (
    <section
      aria-label="内容を確かめてほしい意見"
      className="mb-4 rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
    >
      <h3 className="mb-1 font-semibold">内容を確かめてほしい意見</h3>
      <p>
        次の意見は、非公開にした意見に「私もそう思う」などと反応した参加者の会話から抜き出したもので、参加者に見えています。同じ内容が残っていないか確かめてください。
      </p>
      <ul className="my-2 space-y-2">
        {opinions.map((opinion) => (
          <li key={opinion._id} className="flex items-start gap-2">
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
              {opinion.statement}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`確かめてほしい意見「${opinion.statement}」を非公開にする`}
              onClick={() => onSelect(opinion)}
            >
              非公開にする
            </Button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="outline" size="sm" onClick={onClose}>
        確かめたので閉じる
      </Button>
    </section>
  );
};

const OpinionsPanel: FC<OpinionsPanelProps> = ({
  themeId,
  reloadKey = 0,
  onVisibilityChanged,
}) => {
  const [loadState, setLoadState] = useState<LoadState>({ kind: "loading" });
  const [filter, setFilter] = useState<OpinionFilter>(INITIAL_FILTER);
  const [requestedPage, setRequestedPage] = useState(1);
  // 確認ダイアログで操作しようとしている意見。null は閉じている
  const [target, setTarget] = useState<Opinion | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // まとめて公開するために選んだ、確認待ちの意見の ID
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    new Set()
  );
  const [isApproving, setIsApproving] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  // この画面で非公開にした意見ごとの、作り直しが要る生成物
  const [staleByOpinion, setStaleByOpinion] = useState<
    Record<string, StaleOutputs>
  >({});
  // この画面で非公開にした意見ごとの、反応から抽出した意見
  const [derivedByOpinion, setDerivedByOpinion] = useState<
    Record<string, Opinion[]>
  >({});

  /** テーマのすべての意見を読み込む */
  const load = useCallback(async () => {
    setLoadState({ kind: "loading" });
    // 読み直すと文が変わっていることがあるため、選び直してもらう
    setSelectedIds(new Set());
    const result = await apiClient.getOpinions(themeId);
    result.match(
      (opinions) => setLoadState({ kind: "loaded", opinions }),
      (error) => {
        console.error("Failed to fetch opinions for theme %s:", themeId, error);
        setLoadState({ kind: "failed" });
      }
    );
  }, [themeId]);

  // reloadKey は、変わったら読み直すための合図
  useEffect(() => {
    load();
  }, [load, reloadKey]);

  /** 条件を変えたら、最初のページに戻す */
  const changeFilter = (changed: Partial<OpinionFilter>) => {
    setFilter((prev) => ({ ...prev, ...changed }));
    setRequestedPage(1);
  };

  /** 操作した意見を一覧に反映し、ダイアログを閉じる */
  const applyChange = (updated: Opinion, doneMessage: string) => {
    setLoadState((prev) =>
      prev.kind === "loaded"
        ? {
            kind: "loaded",
            // 一覧を読み込んだ後に抽出された意見を、案内から操作したときは、先頭に足す
            opinions: prev.opinions.some(({ _id }) => _id === updated._id)
              ? prev.opinions.map((opinion) =>
                  opinion._id === updated._id ? updated : opinion
                )
              : [updated, ...prev.opinions],
          }
        : prev
    );
    setTarget(null);
    setMessage(doneMessage);
    onVisibilityChanged?.();
  };

  const handleHidden = ({
    staleOutputs,
    otherOpinionsStale,
    derivedOpinions,
    ...opinion
  }: HiddenOpinionResult) => {
    setDerivedByOpinion((prev) => ({
      ...prev,
      [opinion._id]: derivedOpinions,
    }));
    setStaleByOpinion((prev) => ({
      ...prev,
      [opinion._id]: { staleOutputs, otherOpinionsStale },
    }));
    const hasStale = staleOutputs.length > 0 || otherOpinionsStale;
    applyChange(
      opinion,
      hasStale
        ? "意見を非公開にしました。作り直しが必要なものがあります。"
        : "意見を非公開にしました。作り直しが必要なものはありません。"
    );
  };

  const handleRestored = ({
    staleOutputs,
    otherOpinionsStale,
    ...opinion
  }: RestoredOpinionResult) => {
    const hasStale = staleOutputs.length > 0 || otherOpinionsStale;
    // 非公開の間に文が変わった意見は、元に戻しても、戻す前に作ったものが見えないままなので、案内を残す
    setStaleByOpinion(({ [opinion._id]: _restored, ...rest }) =>
      hasStale
        ? { ...rest, [opinion._id]: { staleOutputs, otherOpinionsStale } }
        : rest
    );
    setDerivedByOpinion(({ [opinion._id]: _restored, ...rest }) => rest);
    applyChange(
      opinion,
      hasStale
        ? "意見を元に戻しました。非公開の間に文が変わったため、作り直しが必要なものがあります。"
        : "意見を元に戻しました。"
    );
  };

  /** 選んだ確認待ちの意見を公開する。targets は、いま画面に出ている意見（管理者が読んだ文の版を送る） */
  const approve = async (targets: Opinion[]) => {
    setIsApproving(true);
    setApprovalError(null);
    setMessage(null);
    const result = await apiClient.approveOpinions(themeId, targets);
    setIsApproving(false);
    if (result.isErr()) {
      console.error("Failed to approve opinions:", result.error);
      setApprovalError(
        "意見を公開できませんでした。一覧を読み直して、もう一度試してください。"
      );
      return;
    }
    const { approvedIds, skippedIds } = result.value;
    setMessage(
      skippedIds.length === 0
        ? `${approvedIds.length} 件を公開しました。`
        : `${approvedIds.length} 件を公開しました。${skippedIds.length} 件は、読んだ後に文が変わったか、ほかの管理者が操作したため、公開していません。一覧を読み直したので、もう一度確かめてください。`
    );
    if (skippedIds.length > 0) {
      load();
    } else {
      setSelectedIds(new Set());
      setLoadState((prev) =>
        prev.kind === "loaded"
          ? {
              kind: "loaded",
              opinions: prev.opinions.map((opinion) =>
                approvedIds.includes(opinion._id)
                  ? { ...opinion, visibility: "public" }
                  : opinion
              ),
            }
          : prev
      );
    }
    onVisibilityChanged?.();
  };

  /** 確認待ちの意見を選ぶ・外す */
  const select = (ids: string[], isSelected: boolean) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (isSelected) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const opinions = loadState.kind === "loaded" ? loadState.opinions : [];
  // 案内を出した後に非公開にした意見は除く
  const hiddenIds = new Set(
    opinions
      .filter((opinion) => opinion.visibility === "hidden")
      .map((opinion) => opinion._id)
  );
  const derivedOpinions = [
    ...new Map(
      Object.values(derivedByOpinion)
        .flat()
        .map((opinion) => [opinion._id, opinion])
    ).values(),
  ].filter((opinion) => !hiddenIds.has(opinion._id));
  const filtered = filterOpinions(opinions, filter);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  // 操作や読み直しで件数が減ったときに、無いページを開いたままにしない
  const page = Math.min(requestedPage, pageCount);
  const pageStart = (page - 1) * PAGE_SIZE;
  const shown = filtered.slice(pageStart, pageStart + PAGE_SIZE);
  const hiddenCount = hiddenIds.size;
  const pendingCount = opinions.filter(
    ({ visibility }) => visibility === "pending"
  ).length;
  // 公開できるのは、いま出ている意見だけ。絞り込みやページを変えて見えなくなった意見は、選んであっても公開しない
  const shownPending = shown.filter(
    ({ visibility }) => visibility === "pending"
  );
  const selected = shownPending.filter(({ _id }) => selectedIds.has(_id));

  return (
    <div>
      <h2 className="text-xl font-bold mb-2">意見</h2>
      <p className="text-sm text-muted-foreground mb-4">
        AI
        が会話から抜き出した課題と解決策の一覧です。個人情報や中傷が入った意見は、1件ずつ非公開にできます。非公開にしても文は消えず、元に戻せます。
      </p>

      <div className="flex flex-wrap items-center gap-4 mb-4">
        <div className="flex items-center text-sm">
          <label htmlFor="opinionSearch" className="shrink-0">
            検索
          </label>
          <Input
            id="opinionSearch"
            type="search"
            value={filter.text}
            onChange={(e) => changeFilter({ text: e.target.value })}
            placeholder="意見の文に含まれる語"
            className="ml-2 w-64"
          />
        </div>
        <label className="text-sm">
          種類
          <select
            value={filter.type}
            onChange={(e) =>
              changeFilter({ type: e.target.value as OpinionFilter["type"] })
            }
            className={SELECT_CLASS}
          >
            <option value="all">すべて</option>
            <option value="problem">課題</option>
            <option value="solution">解決策</option>
          </select>
        </label>
        <label className="text-sm">
          状態
          <select
            value={filter.visibility}
            onChange={(e) =>
              changeFilter({
                visibility: e.target.value as OpinionFilter["visibility"],
              })
            }
            className={SELECT_CLASS}
          >
            <option value="all">すべて</option>
            <option value="public">公開</option>
            <option value="pending">確認待ち</option>
            <option value="hidden">非公開</option>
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

      {message && (
        <output className="block text-green-700 mb-4">{message}</output>
      )}
      <StaleOutputsNotice
        {...mergeStaleOutputs(Object.values(staleByOpinion))}
        onClose={() => setStaleByOpinion({})}
      />
      <DerivedOpinionsNotice
        // 一覧が無い間は、どの意見を非公開にしたかを確かめられないので、案内を出さない
        opinions={loadState.kind === "loaded" ? derivedOpinions : []}
        onSelect={setTarget}
        onClose={() => setDerivedByOpinion({})}
      />

      {loadState.kind === "loading" && (
        <p className="text-muted-foreground">読み込み中...</p>
      )}
      {loadState.kind === "failed" && (
        <p className="text-destructive" role="alert">
          意見の読み込みに失敗しました。
        </p>
      )}
      {loadState.kind === "loaded" && opinions.length === 0 && (
        <p className="text-muted-foreground">まだ意見はありません。</p>
      )}
      {loadState.kind === "loaded" && opinions.length > 0 && (
        <>
          <p className="mb-2 text-sm text-muted-foreground">
            {`全 ${opinions.length} 件（うち${pendingCount > 0 ? `確認待ち ${pendingCount} 件、` : ""}非公開 ${hiddenCount} 件）`}
            {filtered.length > 0 &&
              `・条件に合う ${filtered.length} 件のうち ${pageStart + 1}〜${pageStart + shown.length} 件目を表示`}
          </p>
          {pendingCount > 0 && (
            <section
              aria-label="確認待ちの意見の公開"
              className="mb-4 rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
            >
              <p className="mb-3">
                確認待ちの意見は、公開するまで参加者に見えず、重要論点やまとめにも使われません。文を読み、公開するものを選んでください。公開しないものは「非公開にする」を押します。
              </p>
              <div className="flex flex-wrap items-center gap-4">
                {filter.visibility !== "pending" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      changeFilter({
                        text: "",
                        type: "all",
                        visibility: "pending",
                      })
                    }
                  >
                    確認待ちだけを表示
                  </Button>
                )}
                {shownPending.length > 0 && (
                  <>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={selected.length === shownPending.length}
                        onChange={(e) =>
                          select(
                            shownPending.map(({ _id }) => _id),
                            e.target.checked
                          )
                        }
                        disabled={isApproving}
                      />
                      {`このページの確認待ち ${shownPending.length} 件をすべて選ぶ`}
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => approve(selected)}
                      disabled={selected.length === 0 || isApproving}
                    >
                      {isApproving
                        ? "公開しています..."
                        : `選んだ ${selected.length} 件を公開する`}
                    </Button>
                  </>
                )}
              </div>
              {approvalError && (
                <p className="mt-3 text-destructive" role="alert">
                  {approvalError}
                </p>
              )}
            </section>
          )}
          {filtered.length === 0 ? (
            <p className="text-muted-foreground">
              条件に合う意見はありません。
            </p>
          ) : (
            <ul
              aria-label="意見の一覧"
              className="divide-y divide-border rounded-lg border border-border bg-background"
            >
              {shown.map((opinion) => (
                <li
                  key={opinion._id}
                  className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  {opinion.visibility === "pending" && (
                    <input
                      type="checkbox"
                      className="mt-1 shrink-0 self-start"
                      aria-label={`「${opinion.statement}」を公開する意見に選ぶ`}
                      checked={selectedIds.has(opinion._id)}
                      onChange={(e) => select([opinion._id], e.target.checked)}
                      disabled={isApproving}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm whitespace-pre-wrap break-words">
                      <HiddenOpinionBadge visibility={opinion.visibility} />
                      {opinion.statement}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {`${OPINION_TYPE_LABELS[opinion.type]}・${formatDate(opinion.createdAt)}`}
                      {opinion.hiding &&
                        `・${formatDate(opinion.hiding.hiddenAt)}に非公開（理由: ${OPINION_HIDING_REASON_LABELS[opinion.hiding.reason]}）`}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`「${opinion.statement}」を${opinion.visibility === "hidden" ? "元に戻す" : "非公開にする"}`}
                    onClick={() => setTarget(opinion)}
                  >
                    {opinion.visibility === "hidden"
                      ? "元に戻す"
                      : "非公開にする"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {pageCount > 1 && (
            <nav
              aria-label="意見の一覧のページ"
              className="mt-4 flex items-center gap-4 text-sm"
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRequestedPage(page - 1)}
                disabled={page === 1}
              >
                前へ
              </Button>
              <span>{`${page} / ${pageCount} ページ`}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRequestedPage(page + 1)}
                disabled={page === pageCount}
              >
                次へ
              </Button>
            </nav>
          )}
        </>
      )}

      {target && (
        <OpinionVisibilityDialog
          themeId={themeId}
          opinion={target}
          onClose={() => setTarget(null)}
          onHidden={handleHidden}
          onRestored={handleRestored}
        />
      )}
    </div>
  );
};

export default OpinionsPanel;
