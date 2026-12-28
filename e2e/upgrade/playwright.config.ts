import { defineConfig } from "@playwright/test";
import base from "../playwright.config";

/** 更新テスト。版ごとに別のプロセスで並べて走らせるので、結果の置き場所を分ける（run.sh） */
const version = process.env.UPGRADE_FROM ?? "";

export default defineConfig({
  ...base,
  testDir: ".",
  outputDir: `../test-results/upgrade-${version}`,
  reporter: [
    ["list"],
    [
      "html",
      {
        open: "never",
        outputFolder: `../playwright-report/upgrade-${version}`,
      },
    ],
  ],
});
