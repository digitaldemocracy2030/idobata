/**
 * backend の Vitest 設定
 *
 * 目的: テストの対象をソースのテストだけに限定する。
 * 注意: `npm run build` の出力先 `build/` に古いテストのコンパイル結果が残っていても、
 *       実行しないように除外する（issue #172）。
 *       本物の MongoDB を使うテスト（tests/db/）のために、mongod を実行全体で 1 つだけ起動する。
 */
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "build/**"],
    globalSetup: ["./tests/db/globalSetup.ts"],
  },
});
