import { describe, expect, it, vi } from "vitest";

// socketService は server.js を読み込み、サーバーの起動と DB への接続をしてしまう
vi.mock("../services/socketService.js", () => ({
  emitNewExtraction: vi.fn(),
  emitExtractionUpdate: vi.fn(),
}));

import { admin, protect } from "../middleware/authMiddleware.js";
import authRoutes from "./authRoutes.js";
import likeRoutes from "./likeRoutes.js";
import questionEmbeddingRoutes from "./questionEmbeddingRoutes.js";
import siteConfigRoutes from "./siteConfigRoutes.js";
import themeChatRoutes from "./themeChatRoutes.js";
import themeDigestRoutes from "./themeDigestRoutes.js";
import themeEmbeddingRoutes from "./themeEmbeddingRoutes.js";
import themeGenerateQuestionsRoutes from "./themeGenerateQuestionsRoutes.js";
import themeImportRoutes from "./themeImportRoutes.js";
import themePolicyRoutes from "./themePolicyRoutes.js";
import themeProblemRoutes from "./themeProblemRoutes.js";
import themeQuestionRoutes from "./themeQuestionRoutes.js";
import themeRoutes from "./themeRoutes.js";
import themeSolutionRoutes from "./themeSolutionRoutes.js";
import topPageRoutes from "./topPageRoutes.js";
import userRoutes from "./userRoutes.js";

// server.js と同じ mount の位置
const routers = [
  ["/api/themes", themeRoutes],
  ["/api/auth", authRoutes],
  ["/api/themes/:themeId/questions", themeQuestionRoutes],
  ["/api/themes/:themeId/problems", themeProblemRoutes],
  ["/api/themes/:themeId/solutions", themeSolutionRoutes],
  ["/api/themes/:themeId/generate-questions", themeGenerateQuestionsRoutes],
  ["/api/themes/:themeId/policy-drafts", themePolicyRoutes],
  ["/api/themes/:themeId/digest-drafts", themeDigestRoutes],
  ["/api/themes/:themeId/import", themeImportRoutes],
  ["/api/themes/:themeId/chat", themeChatRoutes],
  ["/api/themes/:themeId", themeEmbeddingRoutes],
  ["/api/questions/:questionId", questionEmbeddingRoutes],
  ["/api/site-config", siteConfigRoutes],
  ["/api/top-page-data", topPageRoutes],
  ["/api/users", userRoutes],
  ["/api/likes", likeRoutes],
];

// 管理者でなくても呼べる書き込み（参加者の操作と、ログイン・初期化）
const publicWrites = new Set([
  "POST /api/auth/login",
  "POST /api/auth/initialize",
  "POST /api/themes/:themeId/chat/messages",
  "POST /api/likes/:targetType/:targetId",
  "PUT /api/users/:userId",
  "POST /api/users/:userId/profile-image",
]);

// 読み出しでも費用がかかるので管理者に限るもの
const adminReads = new Set([
  "GET /api/themes/:themeId/search",
  "GET /api/questions/:questionId/search",
]);

const routes = routers.flatMap(([base, router]) =>
  router.stack
    .filter((layer) => layer.route)
    .flatMap((layer) =>
      Object.keys(layer.route.methods).map((method) => ({
        key: `${method.toUpperCase()} ${base}${layer.route.path === "/" ? "" : layer.route.path}`,
        handles: layer.route.stack.map((s) => s.handle),
      }))
    )
);

const isWrite = (key) => !key.startsWith("GET ");

describe("route authentication", () => {
  it("finds the routes", () => {
    expect(routes.length).toBeGreaterThan(30);
  });

  const mustBeAdmin = routes.filter(
    (r) => (isWrite(r.key) && !publicWrites.has(r.key)) || adminReads.has(r.key)
  );

  it.each(mustBeAdmin.map((r) => [r.key, r]))(
    "%s requires protect and admin",
    (_key, r) => {
      const p = r.handles.indexOf(protect);
      const a = r.handles.indexOf(admin);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(a).toBeGreaterThan(p);
      expect(a).toBeLessThan(r.handles.length - 1);
    }
  );

  it("lists only existing public writes", () => {
    const keys = new Set(routes.map((r) => r.key));
    for (const key of [...publicWrites, ...adminReads]) {
      expect(keys.has(key)).toBe(true);
    }
  });
});
