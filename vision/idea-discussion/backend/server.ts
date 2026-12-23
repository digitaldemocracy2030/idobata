/**
 * サーバーエントリーポイント
 *
 * 目的: Express アプリと Socket.IO サーバーを初期化し、全ルートを登録する。
 * 注意: MongoDB 接続後に既存テーマの status フィールドを一度だけマイグレーションし、
 *       廃止した slug の一意インデックス（slug_1）が残っていれば消す。
 *       WebSocket のみに限定し polling フォールバックを無効化している（スケール性能上の理由）。
 */

// 他のモジュールが読み込み時に process.env を参照するため（レート制限の上限値など）、最初に .env を読む
import "dotenv/config";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { Server } from "socket.io";
import { rateLimiters } from "./middleware/rateLimiters.js";
import { serveUploads } from "./middleware/serveUploads.js";
import {
  requireSiteLogin,
  socketSiteLoginGuard,
} from "./middleware/siteLoginGuard.js";
import themeRoutes from "./routes/themeRoutes.js";
import {
  authorizeThreadSubscription,
  initSocketService,
} from "./services/socketService.js";
import {
  LEGACY_THEME_SLUG_INDEX_NAME,
  dropLegacyThemeSlugIndex,
} from "./utils/dropLegacyThemeSlugIndex.js";
import { parseTrustProxy } from "./utils/parseTrustProxy.js";

// Get __dirname equivalent in ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// --- Database Connection ---
const mongoUri = process.env.MONGODB_URI;

if (!mongoUri) {
  console.warn("Warning: MONGODB_URI is not defined in the .env file.");
  console.warn("Continuing without MongoDB for testing purposes");
}

try {
  await mongoose.connect(mongoUri || "mongodb://localhost:27017/idobata");
  console.log("MongoDB connected successfully.");

  // 既存テーマの status フィールドマイグレーション
  // isActive/disableNewComment の組み合わせから status を決定する（1回限り）
  // 注意: isActive/disableNewComment はスキーマから削除済みのため、
  //       strictQuery を回避するために collection.updateMany を使用する
  const Theme = (await import("./models/Theme.js")).default;
  const activeCount = await Theme.collection.updateMany(
    { status: { $exists: false }, isActive: true, disableNewComment: false },
    { $set: { status: "active" } }
  );
  const closedCount = await Theme.collection.updateMany(
    { status: { $exists: false }, isActive: true, disableNewComment: true },
    { $set: { status: "closed" } }
  );
  const draftCount = await Theme.collection.updateMany(
    { status: { $exists: false }, isActive: { $ne: true } },
    { $set: { status: "draft" } }
  );
  // フォールバック: isActive:true だが disableNewComment が存在しないなど
  // 上記3条件でカバーされなかったドキュメントを draft に設定する
  const fallbackCount = await Theme.collection.updateMany(
    { status: { $exists: false } },
    { $set: { status: "draft" } }
  );
  const totalMigrated =
    activeCount.modifiedCount +
    closedCount.modifiedCount +
    draftCount.modifiedCount +
    fallbackCount.modifiedCount;
  if (totalMigrated > 0) {
    console.log(
      `[Migration] テーマ status マイグレーション完了: active=${activeCount.modifiedCount}, closed=${closedCount.modifiedCount}, draft=${draftCount.modifiedCount}, fallback(draft)=${fallbackCount.modifiedCount}`
    );
  }

  // 廃止した slug の一意インデックスが残っていると 2 件目以降のテーマを作れないため、消す
  if (await dropLegacyThemeSlugIndex(Theme.collection)) {
    console.log(
      `[Migration] テーマの廃止したインデックス ${LEGACY_THEME_SLUG_INDEX_NAME} を削除しました`
    );
  }
} catch (err) {
  console.error("MongoDB connection error:", err);
  console.warn("Continuing without MongoDB for testing purposes");
}

// --- Express App Setup ---
const app = express();
// リバースプロキシの後ろでは、X-Forwarded-For から利用者の IP を得る（レート制限が IP ごとに数えるため）
app.set("trust proxy", parseTrustProxy(process.env.TRUST_PROXY));
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: process.env.IDEA_CORS_ORIGIN
      ? process.env.IDEA_CORS_ORIGIN.split(",").map((url) => url.trim())
      : ["http://localhost:5173", "http://localhost:5175"],
    methods: ["GET", "POST"],
    credentials: true,
  },
  // WebSocket のみに限定することで polling フォールバックを無効化する
  // 理由: 300人同時接続時に polling になると秒間 150-300 HTTP リクエストが発生し
  // サーバー負荷が急増する。2026年現在 WebSocket 非対応ブラウザはほぼ存在しない
  transports: ["websocket"],
});
const PORT = process.env.PORT || 3100;

// Socket.IO インスタンスを socketService に注入する（循環依存解消のための DI）
initSocketService(io);

// サイト設定でログイン必須を ON にしたときは、有効なトークン（handshake.auth.token）のない接続を拒否する
io.use(socketSiteLoginGuard);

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
import themeDigestRoutes from "./routes/themeDigestRoutes.js";
import themeDocumentRoutes from "./routes/themeDocumentRoutes.js";
import themeDraftRoutes from "./routes/themeDraftRoutes.js";
import themeEmbeddingRoutes from "./routes/themeEmbeddingRoutes.js";
import themeGenerateQuestionsRoutes from "./routes/themeGenerateQuestionsRoutes.js";
import themeImportRoutes from "./routes/themeImportRoutes.js";
import themeOtherOpinionsRoutes from "./routes/themeOtherOpinionsRoutes.js";
import themePolicyRoutes from "./routes/themePolicyRoutes.js";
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
app.use(
  "/api/themes/:themeId/generate-questions",
  themeGenerateQuestionsRoutes
);
app.use(
  "/api/themes/:themeId/generate-other-opinions",
  themeOtherOpinionsRoutes
);
app.use("/api/themes/:themeId/policy-drafts", themePolicyRoutes);
app.use("/api/themes/:themeId/digest-drafts", themeDigestRoutes);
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
app.get("/api/themes/:themeId/transparency", getThemeTransparency);

app.use("/api/site-config", siteConfigRoutes);
app.use("/api/system-config", systemConfigRoutes);
app.use("/api/top-page-data", topPageRoutes);
app.use("/api/users", userRoutes);
app.use("/api/likes", likeRoutes);
// 画像の拡張子のファイルだけを、nosniff と CSP の sandbox を付けて配信する（本家 GHSA-p8gm-fmm7-r62w）
app.use("/uploads", serveUploads(path.join(__dirname, "uploads")));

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
    console.error(err.stack);
    res.status(500).send("Something broke!");
  }
);

// --- Socket.IO Setup ---
io.on("connection", (socket) => {
  console.log(`Socket connected: ${socket.id}`);

  socket.on("subscribe-theme", (themeId) => {
    console.log(`Socket ${socket.id} subscribing to theme: ${themeId}`);
    socket.join(`theme:${themeId}`);
  });

  // スレッドのルームは、スレッドの持ち主の userId を示したときだけ購読できる。
  // スレッドのルームには本人の課題・解決策の抽出結果が届くため、他の参加者に購読させない。
  socket.on("subscribe-thread", async (payload) => {
    try {
      const threadId = await authorizeThreadSubscription(payload);
      if (threadId === null) {
        console.warn(`Socket ${socket.id} was denied a thread subscription`);
        return;
      }
      console.log(`Socket ${socket.id} subscribing to thread: ${threadId}`);
      socket.join(`thread:${threadId}`);
    } catch (error) {
      console.error(
        "Socket %s failed to authorize a thread subscription:",
        socket.id,
        error
      );
    }
  });

  socket.on("unsubscribe-theme", (themeId) => {
    console.log(`Socket ${socket.id} unsubscribing from theme: ${themeId}`);
    socket.leave(`theme:${themeId}`);
  });

  socket.on("unsubscribe-thread", (threadId) => {
    console.log(`Socket ${socket.id} unsubscribing from thread: ${threadId}`);
    socket.leave(`thread:${threadId}`);
  });

  socket.on("disconnect", () => {
    console.log(`Socket disconnected: ${socket.id}`);
  });
});

export { io };

// --- Start Server ---
httpServer.listen(PORT, () => {
  console.log(`Backend server listening on port ${PORT}`);
});
