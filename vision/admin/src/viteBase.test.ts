// @vitest-environment node
/**
 * 本番ビルドのベースパスの検査（管理画面）
 *
 * 目的: 本番ビルドの base が、配信する側（deploy/vision/nginx.conf の 8081）と同じ「/」であることを検証する。
 *       base だけが /admin/ などになると、index.html が読みに行く JavaScript と CSS の場所に
 *       nginx が index.html を返し、管理画面が真っ白になる（Issue #557）。
 * 注意: base はルーターの basename（App.tsx の import.meta.env.BASE_URL）にも使われる。
 */
import path from "node:path";
import { resolveConfig } from "vite";
import { afterEach, describe, expect, test, vi } from "vitest";

const adminRoot = path.resolve(__dirname, "..");

describe("管理画面の Vite の base", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("本番ビルドでは、ホストの直下（/）を指すこと", async () => {
    // vite build と同じ条件にする（vitest は NODE_ENV を test にするため）
    vi.stubEnv("NODE_ENV", "production");

    const config = await resolveConfig(
      {
        root: adminRoot,
        configFile: path.join(adminRoot, "vite.config.ts"),
      },
      "build",
      "production",
      "production"
    );

    expect(config.isProduction).toBe(true);
    expect(config.base).toBe("/");
  });
});
