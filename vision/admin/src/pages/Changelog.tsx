/**
 * 更新履歴ページ
 *
 * 目的: いどばたに加わった新機能・改善・修正を、管理者に日付ごとに知らせる。
 * 内容: changelog.ts の更新履歴を日付ごとにまとめ、種別のラベルと説明文を新しい順に表示する。
 * 注意: 表示する内容はビルド時に同梱されるため、本番で表示される履歴は本番で動いている版と一致する。
 */
import type { FC } from "react";
import {
  type ChangelogCategory,
  changelogCategories,
  changelogEntries,
  groupChangelogByDate,
} from "../changelog";

/** 種別ごとのラベルの配色 */
const categoryClassNames: Record<ChangelogCategory, string> = {
  feature: "bg-primary/20 text-primary",
  improvement: "bg-secondary text-secondary-foreground",
  fix: "bg-muted text-foreground",
};

/**
 * YYYY-MM-DD を「2026年12月9日」の形にする
 * 注意: Date を介すとタイムゾーンで日付がずれるおそれがあるため、文字列を分けて組み立てる。
 */
const formatDate = (date: string): string => {
  const [year, month, day] = date.split("-");
  return `${year}年${Number(month)}月${Number(day)}日`;
};

const Changelog: FC = () => {
  const groups = groupChangelogByDate(changelogEntries);

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">更新履歴</h1>
      <div className="space-y-6">
        {groups.map((group) => {
          const headingId = `changelog-${group.date}`;
          return (
            <section
              key={group.date}
              aria-labelledby={headingId}
              className="bg-white shadow rounded-lg p-6"
            >
              <h2 id={headingId} className="text-lg font-semibold mb-4">
                <time dateTime={group.date}>{formatDate(group.date)}</time>
              </h2>
              <ul className="space-y-3">
                {group.entries.map((entry) => (
                  <li
                    key={entry.description}
                    className="flex items-start gap-3"
                  >
                    <span
                      className={`w-14 shrink-0 rounded-md py-0.5 text-center text-xs font-medium ${categoryClassNames[entry.category]}`}
                    >
                      {changelogCategories[entry.category]}
                    </span>
                    <span className="text-foreground">{entry.description}</span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
};

export default Changelog;
