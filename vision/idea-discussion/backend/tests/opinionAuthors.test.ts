/**
 * 意見の書き手の対応づけ（opinionAuthors）のユニットテスト
 *
 * 目的: 課題・解決策を、抽出元スレッドの参加者（userId）に対応づける処理を検証する。
 *       この対応は、クラスタリング方式の重要論点で、代表的な意見を書き手が重ならないように選ぶことや、
 *       立場の判定・散布図の書き手の人数に使う。
 *       - チャットから抽出されたものは、抽出元スレッドの userId に対応づける
 *       - チャット以外（インポート等）から抽出されたものと、userId が空のスレッドのものは対応づけない
 * 前提: ChatThread モデルはモックする。モックはクエリの条件に関係なく、与えたデータを返す。
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../models/ChatThread.js", () => ({ default: { find: vi.fn() } }));

import ChatThread from "../models/ChatThread.js";
import { resolveAuthorIds } from "../services/opinionAuthors.js";

/** find(...).select(...).lean() に対応するクエリのモック */
const mockThreads = (threads: unknown[]) => {
  const lean = vi.fn().mockResolvedValue(threads);
  vi.mocked(ChatThread.find).mockReturnValue({
    select: () => ({ lean }),
  } as unknown as ReturnType<typeof ChatThread.find>);
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("resolveAuthorIds", () => {
  test("チャットから抽出された課題・解決策を、抽出元スレッドの userId に対応づけること", async () => {
    mockThreads([
      { _id: "thread-1", userId: "佐藤" },
      { _id: "thread-2", userId: "鈴木" },
    ]);

    const authors = await resolveAuthorIds([
      { _id: "problem-1", sourceType: "chat", sourceOriginId: "thread-1" },
      { _id: "solution-1", sourceType: "chat", sourceOriginId: "thread-2" },
    ]);

    expect(authors).toEqual(
      new Map([
        ["problem-1", "佐藤"],
        ["solution-1", "鈴木"],
      ])
    );
  });

  test("チャット以外から抽出されたものと、userId が空のスレッドのものは対応づけないこと", async () => {
    mockThreads([
      { _id: "thread-1", userId: "" },
      { _id: "import-1", userId: "佐藤" },
    ]);

    const authors = await resolveAuthorIds([
      { _id: "problem-1", sourceType: "chat", sourceOriginId: "thread-1" },
      { _id: "problem-2", sourceType: "import", sourceOriginId: "import-1" },
    ]);

    expect(authors).toEqual(new Map());
  });
});
