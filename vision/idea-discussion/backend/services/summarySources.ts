/**
 * まとめの各項目と、もとの意見の対応
 *
 * 目的: 論点まとめ・意見まとめに、もとの意見が無い項目（誰も言っていない対立や要望）を残さない。
 * 仕組み: 意見に番号（課題は P1、解決策は S1 から）を付けて LLM に渡し、項目ごとに、もとにした番号を返させる。
 *         番号の無い項目と、渡していない番号だけの項目は、保存する前に落とす。
 * 注意: 確かめるのは番号が実在することだけ。項目の文が、その意見の内容と合っているかは確かめられない。
 */

/** 番号を付けた意見 */
export interface NumberedOpinions {
  /** 「[P1] 文」の形の課題 */
  problems: string[];
  /** 「[S1] 文」の形の解決策 */
  solutions: string[];
  /** 渡した番号のすべて */
  ids: ReadonlySet<string>;
}

/** 課題と解決策に、LLM へ渡すための番号を付ける */
export function numberOpinions(
  problems: string[],
  solutions: string[]
): NumberedOpinions {
  const problemIds = problems.map((_, index) => `P${index + 1}`);
  const solutionIds = solutions.map((_, index) => `S${index + 1}`);
  return {
    problems: problems.map((text, index) => `[${problemIds[index]}] ${text}`),
    solutions: solutions.map(
      (text, index) => `[${solutionIds[index]}] ${text}`
    ),
    ids: new Set([...problemIds, ...solutionIds]),
  };
}

/**
 * LLM が返した項目の sources から、実在する番号を重複なく取り出す
 * @param item - LLM が返した項目（形が違うこともある）
 * @param ids - 渡した番号
 */
export function readSources(item: unknown, ids: ReadonlySet<string>): string[] {
  const sources = (item as { sources?: unknown } | null | undefined)?.sources;
  // 「[P1]」や「P1, S2」のように書かれることもあるので、番号の部分だけを読む。
  // 改行やタブは JSON にすると「\n」「\t」の文字になり、次の番号とつながって読めなくなるので、空白に戻す
  const text = JSON.stringify(sources ?? "").replace(/\\[nrt]/g, " ");
  const found = text.match(/\b[PS]\d+\b/gi) ?? [];
  return [...new Set(found.map((id) => id.toUpperCase()))].filter((id) =>
    ids.has(id)
  );
}
