import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // 結合テスト（tests/integration/）の mongod を 1 つだけ起動する
    globalSetup: ["./tests/integration/globalSetup.js"],
    // 結合テストは bcrypt のハッシュ化や非同期の抽出を待つので、既定の 5 秒では CI で足りないことがある
    testTimeout: 30_000,
  },
});
