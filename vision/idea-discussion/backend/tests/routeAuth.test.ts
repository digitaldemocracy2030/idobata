/**
 * ルートの認証の網羅テスト（本家 PR #527 の routeAuth.test.js を TypeScript 版に移したもの）
 *
 * 目的: app.ts に mount したすべてのルーターを調べ、管理用の書き込み API が
 *       protect → admin の順に認証と管理者の確認を通ることを確かめる。
 *       新しいルートを足したときに、認証を付け忘れると落ちる。
 * 内容:
 *   - 書き込み（GET 以外）は、参加者の操作とログイン・初期化（PUBLIC_WRITES）を除き、管理者に限る
 *   - 読み出しでも、費用がかかるものと参加者に見せない件数（ADMIN_READS）は管理者に限る
 *   - protect より前に置いてよいのは、本文を読むだけの処理（ALLOWED_BEFORE_PROTECT）に限る。
 *     本体の処理が認証より前に置かれると、admin の後に関数があっても認証のない要求で本体が動くため
 * 注意:
 *   - mount の位置は app.ts と同じにする（app の内部の情報から mount のパスを読み出すより、書き写す方が読みやすいため）
 *   - 参加者の書き込みは、それぞれの経路のテストで、本人のものしか操作できないことを確かめている
 *   - 本家の版はルートに直接付けたミドルウェアだけを見ていた。フォークの版は router.use でルーター全体に
 *     付けているところがあるため、それも並びに含める
 */
import type { RequestHandler, Router } from "express";
import { describe, expect, it, vi } from "vitest";

// socketService は Socket.IO のサーバーを読み込むため、通知の関数だけを差し替える
vi.mock("../services/socketService.js", () => ({
  emitNewExtraction: vi.fn(),
  emitExtractionUpdate: vi.fn(),
  emitNewQuestionLinks: vi.fn(),
}));

import { admin, protect } from "../middleware/authMiddleware.js";
import authRoutes from "../routes/authRoutes.js";
import likeRoutes from "../routes/likeRoutes.js";
import questionEmbeddingRoutes from "../routes/questionEmbeddingRoutes.js";
import siteConfigRoutes from "../routes/siteConfigRoutes.js";
import systemConfigRoutes from "../routes/systemConfigRoutes.js";
import themeChatRoutes from "../routes/themeChatRoutes.js";
import themeDocumentRoutes from "../routes/themeDocumentRoutes.js";
import themeDraftRoutes from "../routes/themeDraftRoutes.js";
import themeEmbeddingRoutes from "../routes/themeEmbeddingRoutes.js";
import themeGenerateQuestionsRoutes from "../routes/themeGenerateQuestionsRoutes.js";
import themeImportRoutes from "../routes/themeImportRoutes.js";
import themeOpinionRoutes from "../routes/themeOpinionRoutes.js";
import themeOtherOpinionsRoutes from "../routes/themeOtherOpinionsRoutes.js";
import themeProblemRoutes from "../routes/themeProblemRoutes.js";
import themeQuestionRoutes from "../routes/themeQuestionRoutes.js";
import themeReferenceDocumentRoutes from "../routes/themeReferenceDocumentRoutes.js";
import themeRoutes from "../routes/themeRoutes.js";
import themeSolutionRoutes from "../routes/themeSolutionRoutes.js";
import topPageRoutes from "../routes/topPageRoutes.js";
import transparencyRoutes from "../routes/transparencyRoutes.js";
import userRoutes from "../routes/userRoutes.js";

/** app.ts と同じ mount の位置 */
const MOUNTED_ROUTERS: ReadonlyArray<readonly [string, Router]> = [
  ["/api/themes", themeRoutes],
  ["/api/themes", themeDraftRoutes],
  ["/api/auth", authRoutes],
  ["/api/themes/:themeId/questions", themeQuestionRoutes],
  ["/api/themes/:themeId/problems", themeProblemRoutes],
  ["/api/themes/:themeId/solutions", themeSolutionRoutes],
  ["/api/themes/:themeId/opinions", themeOpinionRoutes],
  ["/api/themes/:themeId/generate-questions", themeGenerateQuestionsRoutes],
  ["/api/themes/:themeId/generate-other-opinions", themeOtherOpinionsRoutes],
  ["/api/themes/:themeId/import", themeImportRoutes],
  ["/api/themes/:themeId/chat", themeChatRoutes],
  ["/api/themes/:themeId/documents", themeDocumentRoutes],
  ["/api/themes/:themeId/reference-documents", themeReferenceDocumentRoutes],
  ["/api/themes/:themeId", themeEmbeddingRoutes],
  ["/api/questions/:questionId", questionEmbeddingRoutes],
  ["/api/transparency", transparencyRoutes],
  ["/api/site-config", siteConfigRoutes],
  ["/api/system-config", systemConfigRoutes],
  ["/api/top-page-data", topPageRoutes],
  ["/api/users", userRoutes],
  ["/api/likes", likeRoutes],
];

/** 管理者でなくても呼べる書き込み（参加者の操作と、ログイン・初期化） */
const PUBLIC_WRITES = new Set<string>([
  "POST /api/auth/login",
  "POST /api/auth/initialize",
  "POST /api/themes/:themeId/chat/messages",
  "POST /api/likes/:targetType/:targetId",
  "PUT /api/users/:userId",
  "POST /api/users/:userId/profile-image",
]);

/** 読み出しでも、費用がかかる・参加者に見せないので管理者に限るもの */
const ADMIN_READS = new Set<string>([
  "GET /api/themes/:themeId/search",
  "GET /api/themes/:themeId/opinion-reactions",
  "GET /api/themes/:themeId/questions/debate-analysis-summaries",
  "GET /api/themes/:themeId/opinions",
  "GET /api/questions/:questionId/search",
]);

/**
 * ログインしていなくても読める API
 *
 * 新しい API を足して落ちたら、意見の文・ID か、意見から作ったものを返すかを確かめる。返すなら、非公開の意見
 * （Issue #512）を除き、tests/integration/opinionHiding.property.test.ts の readAll にも足す。
 */
const PUBLIC_READS = new Set<string>([
  // 意見に関わるもの（readAll が読む）
  "GET /api/themes",
  "GET /api/themes/:themeId",
  "GET /api/themes/:themeId/detail",
  "GET /api/themes/:themeId/questions",
  "GET /api/themes/:themeId/questions/:questionId/details",
  "GET /api/themes/:themeId/questions/:questionId/visual-report",
  "GET /api/themes/:themeId/problems",
  "GET /api/themes/:themeId/solutions",
  "GET /api/themes/:themeId/chat/thread",
  "GET /api/themes/:themeId/chat/thread-by-question",
  "GET /api/themes/:themeId/chat/threads/:threadId/extractions",
  "GET /api/themes/:themeId/chat/threads/:threadId/messages",
  "GET /api/top-page-data",
  // 意見の文も、意見から作ったものも返さないもの
  "GET /api/auth/setup-status",
  "GET /api/likes/:targetType/:targetId",
  "GET /api/site-config",
  "GET /api/themes/:themeId/reference-documents",
  "GET /api/themes/:themeId/reference-documents/:documentId",
  "GET /api/transparency/pipeline-stages",
  "GET /api/users/:userId",
]);

/**
 * 認証（protect）より前に通ってよい関数の名前
 *
 * 本体の処理が認証より前に置かれると、認証のない要求でも本体が動いてしまう。
 * そのため protect より前にあるのは、要求の本文を読むだけの処理に限る。
 * express.json() は呼ぶたびに別の関数を作るので、関数そのものではなく名前で見る。
 * 名前の無い関数（無名の関数）は一覧に無いので、protect より前にあれば落ちる。
 */
const ALLOWED_BEFORE_PROTECT = new Set<string>(["jsonParser"]);

/** Express の内部のレイヤーのうち、このテストで読むところ */
interface RouteLayer {
  handle: RequestHandler;
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: RequestHandler }>;
  };
}

/** 「メソッド パス」と、そのルートを通る関数の並び */
interface MountedRoute {
  key: string;
  handles: RequestHandler[];
}

/**
 * ルーターのレイヤーを先頭から順にたどり、各ルートを通る関数の並びを作る。
 * router.use(protect, admin) のようにルーター全体に付けたミドルウェアは、
 * それより後に登録したルートの前に通るので、並びの先頭に入れる。
 * （このテストが読むルーターの router.use は、どれもパスを付けずに全体に付けている）
 */
const collectRoutes = (base: string, router: Router): MountedRoute[] => {
  const routerLevelHandles: RequestHandler[] = [];
  const found: MountedRoute[] = [];
  for (const layer of router.stack as RouteLayer[]) {
    const route = layer.route;
    if (!route) {
      routerLevelHandles.push(layer.handle);
      continue;
    }
    for (const method of Object.keys(route.methods)) {
      found.push({
        key: `${method.toUpperCase()} ${base}${route.path === "/" ? "" : route.path}`,
        handles: [...routerLevelHandles, ...route.stack.map((s) => s.handle)],
      });
    }
  }
  return found;
};

const routes: MountedRoute[] = MOUNTED_ROUTERS.flatMap(([base, router]) =>
  collectRoutes(base, router)
);

const isWrite = (key: string): boolean => !key.startsWith("GET ");

describe("ルートの認証", () => {
  it("mount したルーターからルートを見つけられること", () => {
    // 前提: 見つけられないと、下の検査が空のまま通ってしまう
    expect(routes.length).toBeGreaterThan(30);
  });

  const mustBeAdmin = routes.filter(
    (r) =>
      (isWrite(r.key) && !PUBLIC_WRITES.has(r.key)) || ADMIN_READS.has(r.key)
  );

  it.each(mustBeAdmin.map((r) => [r.key, r] as const))(
    "%s は protect → admin を通ること",
    (_key, r) => {
      const protectAt = r.handles.indexOf(protect);
      const adminAt = r.handles.indexOf(admin);
      expect(protectAt).toBeGreaterThanOrEqual(0);
      expect(adminAt).toBeGreaterThan(protectAt);
      // admin の後に、本体の処理が続くこと
      expect(adminAt).toBeLessThan(r.handles.length - 1);
      // protect より前に、本体などの処理が置かれていないこと（本文を読むだけの処理は通してよい）
      const beforeProtect = r.handles
        .slice(0, protectAt)
        .map((handle) => handle.name || "(無名の関数)");
      expect(
        beforeProtect.filter((name) => !ALLOWED_BEFORE_PROTECT.has(name))
      ).toEqual([]);
    }
  );

  it("ログインせずに読める API は、PUBLIC_READS に書いたものだけであること", () => {
    const publicReads = routes
      .filter((r) => !isWrite(r.key) && !r.handles.includes(protect))
      .map((r) => r.key);
    expect(publicReads.sort()).toEqual([...PUBLIC_READS].sort());
  });

  it("PUBLIC_WRITES と ADMIN_READS には、実在するルートだけを書くこと", () => {
    const keys = new Set(routes.map((r) => r.key));
    for (const key of [...PUBLIC_WRITES, ...ADMIN_READS]) {
      expect(keys.has(key)).toBe(true);
    }
  });
});
