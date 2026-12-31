/**
 * Express アプリの組み立て（ミドルウェアとルート）
 *
 * 目的: API のミドルウェアとルートを 1 か所で登録する。
 * 注意: DB への接続・起動時の移行・Socket.IO・ポートの待ち受けは server.ts が持つ。
 *       本物の DB を使う結合テスト（tests/integration/）は、このファイルだけを読み込み、
 *       ポートを開かずに API を呼ぶ（本家 PR #533 と同じ分け方）。
 *       ルートやミドルウェアは、server.ts ではなくこのファイルに足す。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { optionalProtect } from "./middleware/authMiddleware.js";
import { rateLimiters } from "./middleware/rateLimiters.js";
import { serveUploads } from "./middleware/serveUploads.js";
import { requireSiteLogin } from "./middleware/siteLoginGuard.js";
import { hideUnpublishedTheme } from "./middleware/themeVisibilityGuard.js";
import themeRoutes from "./routes/themeRoutes.js";
import { parseTrustProxy } from "./utils/parseTrustProxy.js";
import { getUploadsDir } from "./utils/uploadsDir.js";

// Get __dirname equivalent in ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// --- Express App Setup ---
const app = express();
// リバースプロキシの後ろでは、X-Forwarded-For から利用者の IP を得る（レート制限が IP ごとに数えるため）
app.set("trust proxy", parseTrustProxy(process.env.TRUST_PROXY));
// --- Middleware ---
// CORS: Allow requests from the frontend development server
app.use(
  cors({
    origin: process.env.IDEA_CORS_ORIGIN
      ? process.env.IDEA_CORS_ORIGIN.split(",")
      : ["http://localhost:5173", "http://localhost:5175"],
    // Add other origins (e.g., production frontend URL) if needed
  })
);

// --- API Routes ---
// Health Check Endpoint
app.get("/api/health", (req: Request, res: Response) => {
  res.json({ status: "ok", timestamp: new Date() });
});

// API 全体のレート制限（IP ごと）。ヘルスチェックは監視が頻繁に呼ぶため対象外にする
app.use("/api", rateLimiters.api);

// サイト設定でログイン必須を ON にしたときは、有効なトークンのないリクエストを 401 で拒否する
// （ログイン・サイト設定の取得など、ログイン前に必要な API は対象外。詳細は siteLoginGuard.ts）
app.use("/api", requireSiteLogin);

import { getThemeTransparency } from "./controllers/transparencyController.js"; // テーマ別透明性エンドポイント
import authRoutes from "./routes/authRoutes.js"; // 追加: 認証ルート
import likeRoutes from "./routes/likeRoutes.js"; // Import like routes
import questionEmbeddingRoutes from "./routes/questionEmbeddingRoutes.js";
import siteConfigRoutes from "./routes/siteConfigRoutes.js";
import systemConfigRoutes from "./routes/systemConfigRoutes.js";
import themeChatRoutes from "./routes/themeChatRoutes.js";
import themeDocumentRoutes from "./routes/themeDocumentRoutes.js";
import themeDraftRoutes from "./routes/themeDraftRoutes.js";
import themeEmbeddingRoutes from "./routes/themeEmbeddingRoutes.js";
import themeGenerateQuestionsRoutes from "./routes/themeGenerateQuestionsRoutes.js";
import themeImportRoutes from "./routes/themeImportRoutes.js";
import themeOpinionRoutes from "./routes/themeOpinionRoutes.js";
import themeOtherOpinionsRoutes from "./routes/themeOtherOpinionsRoutes.js";
import themeProblemRoutes from "./routes/themeProblemRoutes.js";
// Import theme-based routes
import themeQuestionRoutes from "./routes/themeQuestionRoutes.js";
import themeReferenceDocumentRoutes from "./routes/themeReferenceDocumentRoutes.js";
import themeSolutionRoutes from "./routes/themeSolutionRoutes.js";
import topPageRoutes from "./routes/topPageRoutes.js"; // Import top page routes
import transparencyRoutes from "./routes/transparencyRoutes.js"; // Import transparency routes
import userRoutes from "./routes/userRoutes.js"; // Import user routes

// Theme management routes
app.use("/api/themes", themeRoutes);
// 参考資料からテーマ設定の下書きを作る API（issue #201）
app.use("/api/themes", themeDraftRoutes);

app.use("/api/auth", authRoutes);

app.use("/api/themes/:themeId/questions", themeQuestionRoutes);
app.use("/api/themes/:themeId/problems", themeProblemRoutes);
app.use("/api/themes/:themeId/solutions", themeSolutionRoutes);
app.use("/api/themes/:themeId/opinions", themeOpinionRoutes);
app.use(
  "/api/themes/:themeId/generate-questions",
  themeGenerateQuestionsRoutes
);
app.use(
  "/api/themes/:themeId/generate-other-opinions",
  themeOtherOpinionsRoutes
);
app.use("/api/themes/:themeId/import", themeImportRoutes);
app.use("/api/themes/:themeId/chat", themeChatRoutes);
app.use("/api/themes/:themeId/documents", themeDocumentRoutes);
app.use(
  "/api/themes/:themeId/reference-documents",
  themeReferenceDocumentRoutes
);
app.use("/api/themes/:themeId", themeEmbeddingRoutes);
app.use("/api/questions/:questionId", questionEmbeddingRoutes);

app.use("/api/transparency", transparencyRoutes);
// 参加者に見せていないテーマ（draft・archived）の設定は、非管理者に返さない
app.get(
  "/api/themes/:themeId/transparency",
  optionalProtect,
  hideUnpublishedTheme,
  getThemeTransparency
);

app.use("/api/site-config", siteConfigRoutes);
app.use("/api/system-config", systemConfigRoutes);
app.use("/api/top-page-data", topPageRoutes);
app.use("/api/users", userRoutes);
app.use("/api/likes", likeRoutes);
// 画像の拡張子のファイルだけを、nosniff と CSP の sandbox を付けて配信する（本家 GHSA-p8gm-fmm7-r62w）
app.use("/uploads", serveUploads(getUploadsDir()));

// --- Serve static files in production ---
if (process.env.NODE_ENV === "production") {
  const frontendBuildPath = path.join(__dirname, "../frontend/dist");
  app.use(express.static(frontendBuildPath));

  app.get("/{*path}", (req: Request, res: Response) => {
    res.sendFile(path.join(frontendBuildPath, "index.html"));
  });
}

// For development, add a fallback route to handle non-API requests
app.use((req: Request, res: Response, next: NextFunction) => {
  // If this is an API request, continue to the API routes
  if (req.path.startsWith("/api")) {
    return next();
  }

  const userIdProfileImageRegex = /^\/([0-9a-f-]+)\/profile-image$/;
  const match = req.path.match(userIdProfileImageRegex);
  if (match && req.method === "POST") {
    console.log(
      `Redirecting request from ${req.path} to /api/users${req.path}`
    );
    req.url = `/api/users${req.path}`;
    return next();
  }

  // For all other routes in development, respond with a message
  res.status(200).send(`
<html>
    <head><title>Development Mode</title></head>
    <body>
        <h1>Backend Development Server</h1>
        <p>This is the backend server running in development mode.</p>
        <p>For client-side routing to work properly in development:</p>
        <ul>
            <li>Make sure your frontend Vite dev server is running (npm run dev in the frontend directory)</li>
            <li>Access your app through the Vite dev server URL (typically http://localhost:5173)</li>
            <li>The Vite dev server will proxy API requests to this backend server</li>
        </ul>
    </body>
</html>
`);
});

/**
 * 本文のパーサー（body-parser）が、送った側の誤りに付けるエラーの種類
 *
 * 注意: status と type を持つエラーはほかにもある（LLM の接続先のエラーなど）ので、種類の名前で絞る。
 */
const BODY_PARSE_ERROR_TYPES: ReadonlySet<string> = new Set([
  "entity.parse.failed",
  "charset.unsupported",
  "encoding.unsupported",
  "request.size.invalid",
  "request.aborted",
]);

// --- Error Handling Middleware ---
app.use(
  (
    err: Error & { status?: number; type?: string },
    req: Request,
    res: Response,
    _next: NextFunction
  ) => {
    // express.json() の PayloadTooLargeError を 413 として明示的に返す
    if (err.status === 413 || err.type === "entity.too.large") {
      res.status(413).json({ error: "Payload too large" });
      return;
    }
    // 本文を読めなかったとき（壊れた JSON、対応していない文字コードなど）は、送った側の誤りなので
    // 500 にせず、パーサーが付けた 400 番台の状態コードで返す
    if (
      err.type !== undefined &&
      BODY_PARSE_ERROR_TYPES.has(err.type) &&
      typeof err.status === "number" &&
      err.status >= 400 &&
      err.status < 500
    ) {
      res.status(err.status).json({ error: "Invalid request." });
      return;
    }
    console.error(err.stack);
    res.status(500).send("Something broke!");
  }
);

export default app;
