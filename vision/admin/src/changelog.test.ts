/**
 * 更新履歴データのユニットテスト
 *
 * 目的: 手書きで追記していく更新履歴（changelog.ts）が、
 *       日付の形式・新しい順の並び・種別・説明文の決まりを守っていることを検証する。
 *       あわせて、日付ごとにまとめる関数の振る舞いを検証する。
 */
import { describe, expect, test } from "vitest";
import {
  type ChangelogEntry,
  changelogCategories,
  changelogEntries,
  groupChangelogByDate,
} from "./changelog";

/** YYYY-MM-DD 形式で、かつ暦の上で存在する日付かどうか */
const isValidDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
};

describe("changelogEntries（更新履歴データ）", () => {
  test("1件以上の更新履歴があること", () => {
    expect(changelogEntries.length).toBeGreaterThan(0);
  });

  test("すべての日付が YYYY-MM-DD 形式の実在する日付であること", () => {
    const invalidDates = changelogEntries
      .map((entry) => entry.date)
      .filter((date) => !isValidDate(date));
    expect(invalidDates).toEqual([]);
  });

  test("新しい日付が先頭に来る順で並んでいること", () => {
    const dates = changelogEntries.map((entry) => entry.date);
    const sortedDates = [...dates].sort((a, b) => b.localeCompare(a));
    expect(dates).toEqual(sortedDates);
  });

  test("すべての種別が、決められた種別のいずれかであること", () => {
    const categoryKeys = Object.keys(changelogCategories);
    const unknownCategories = changelogEntries
      .map((entry) => entry.category)
      .filter((category) => !categoryKeys.includes(category));
    expect(unknownCategories).toEqual([]);
  });

  test("すべての説明文が空でないこと", () => {
    const emptyDescriptions = changelogEntries.filter(
      (entry) => entry.description.trim() === ""
    );
    expect(emptyDescriptions).toEqual([]);
  });
});

describe("groupChangelogByDate", () => {
  test("同じ日付の更新を1つにまとめ、元の並び順を保つこと", () => {
    const entries: ChangelogEntry[] = [
      {
        date: "2026-12-09",
        category: "feature",
        description: "ダッシュボードに利用状況を表示します",
      },
      {
        date: "2026-12-09",
        category: "fix",
        description: "タグ入力の不具合を直しました",
      },
      {
        date: "2026-12-01",
        category: "improvement",
        description: "通知を短くしました",
      },
    ];

    expect(groupChangelogByDate(entries)).toEqual([
      { date: "2026-12-09", entries: [entries[0], entries[1]] },
      { date: "2026-12-01", entries: [entries[2]] },
    ]);
  });

  test("更新が0件のときは空の配列を返すこと", () => {
    expect(groupChangelogByDate([])).toEqual([]);
  });
});
