import { defineConfig, devices } from "@playwright/test";

/** 利用者画面と管理画面の URL（ポートは compose.e2e.yml と同じ変数で変えられる） */
export const FRONTEND_URL = `http://localhost:${process.env.E2E_FRONTEND_PORT ?? 18580}`;
export const ADMIN_URL = `http://localhost:${process.env.E2E_ADMIN_PORT ?? 18581}`;

export default defineConfig({
  testDir: "./tests",
  outputDir: "./test-results",
  // 1 つの環境（データベース）を順に使うので、並べて走らせない
  workers: 1,
  // やり直しで通ったことにしない。時々落ちるテストは、テストか製品のどちらかを直す
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "./playwright-report" }],
  ],
  use: {
    ...devices["Desktop Chrome"],
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    actionTimeout: 15_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
