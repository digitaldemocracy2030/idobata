/**
 * 非公開の意見が 1 件も無い状態を再現するテスト用の差し替え（Issue #512）
 *
 * 目的: モデルを mock にした単体テストで、services/opinionVisibilityService.ts が DB を読まないようにする。
 * 使い方: vi.mock("../services/opinionVisibilityService.js", () => import("./helpers/noHiddenOpinions.js"));
 * 注意: 非公開の意見があるときの動作は、本物の DB を使う tests/integration/opinionHiding.test.ts などが確かめる。
 */
export const findOpinionIdsNotShown = async (): Promise<never[]> => [];

export const includesOpinionNotShown = async (): Promise<boolean> => false;

/** 生成物を見せられなくする意見（非公開の意見と、非公開の間に文が変わったまま元に戻した意見）も無いものとする */
export const includesOpinionBlockingOutput = async (): Promise<boolean> =>
  false;

export const findOpinionIdsBlockingOutput = async (): Promise<Set<string>> =>
  new Set();

export const countHiddenOpinions = async () => ({
  total: 0,
  byReason: { personal_info: 0, defamation: 0, author_request: 0, other: 0 },
});
