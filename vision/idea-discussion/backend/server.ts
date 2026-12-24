/**
 * サーバーエントリーポイント
 *
 * 目的: MongoDB に接続し、Express アプリ（app.ts）と Socket.IO サーバーを起動する。
 * 注意: MongoDB 接続後に既存テーマの status フィールドを一度だけマイグレーションし、
 *       廃止した slug の一意インデックス（slug_1）が残っていれば消す。
 *       v1.0 の「AI プロンプト」（customPrompt）は、pipelineConfig に移す。
 *       DB に LLM の設定が無ければ、.env の LLM・埋め込みの設定を1回だけ取り込む（Issue #552）。
 *       WebSocket のみに限定し polling フォールバックを無効化している（スケール性能上の理由）。
 *       ルートやミドルウェアは app.ts に足す。このファイルは読み込むだけで DB につなぎ、ポートを開く。
 */

// 他のモジュールが読み込み時に process.env を参照するため（レート制限の上限値など）、最初に .env を読む
import "dotenv/config";
import { createServer } from "node:http";
import mongoose from "mongoose";
import { Server } from "socket.io";
import app from "./app.js";
import { socketSiteLoginGuard } from "./middleware/siteLoginGuard.js";
import { LlmSettingsValidationError } from "./services/llmConnectionService.js";
import { importLlmSettingsFromEnv } from "./services/llmEnvImport.js";
import {
  authorizeThreadSubscription,
  initSocketService,
} from "./services/socketService.js";
import { migrateLegacyCustomPrompt } from "./utils/convertLegacyCustomPrompt.js";
import {
  LEGACY_THEME_SLUG_INDEX_NAME,
  dropLegacyThemeSlugIndex,
} from "./utils/dropLegacyThemeSlugIndex.js";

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

  // v1.0 の「AI プロンプト」を、管理画面の「AIパイプライン」で見て直せるように移す
  const prompts = await migrateLegacyCustomPrompt(Theme.collection);
  if (prompts.moved + prompts.removed > 0) {
    console.log(
      `[Migration] テーマの AI プロンプト（customPrompt）を、AIパイプラインのチャットの設定に移しました: 移した=${prompts.moved}, 使われていないので消した=${prompts.removed}`
    );
  }
} catch (err) {
  console.error("MongoDB connection error:", err);
  console.warn("Continuing without MongoDB for testing purposes");
}

// 以前の版（v1.0）の .env の LLM・埋め込みの設定を、DB に1回だけ取り込む。ログには環境変数の名前だけを出す
try {
  const result = await importLlmSettingsFromEnv();
  if (result.status === "imported") {
    for (const warning of result.warnings) {
      console.warn(`[Migration] ${warning}`);
    }
    if (result.importedEnvNames.length > 0) {
      console.log(
        `[Migration] .env の LLM・埋め込みの設定（${result.importedEnvNames.join(", ")}）を、システム設定に取り込みました。これからは管理画面のシステム設定を使うので、これらは .env から消してかまいません。`
      );
    }
  } else if (result.status === "already-configured") {
    console.warn(
      `[Migration] .env の ${result.unusedEnvNames.join(", ")} は使われていません。LLM・埋め込みの設定は、管理画面のシステム設定を使います。.env から消してかまいません。`
    );
  }
} catch (err) {
  // 取り込まずに起動を続け、管理画面での登録を促す。
  // URL の誤りの文言は URL を含み、URL に認証情報が入っていることがあるので、ログに出さない。
  // それ以外（SYSTEM_CONFIG_ENCRYPTION_KEY が無い、DB の障害など）は、原因が分かるよう文言を出す
  const reason =
    err instanceof LlmSettingsValidationError
      ? "LLM_BASE_URL・OPENAI_BASE_URL の URL が正しくありません"
      : err instanceof Error
        ? err.message
        : String(err);
  console.error(
    `[Migration] .env の LLM・埋め込みの設定を取り込めませんでした（${reason}）。.env を直して起動し直すか、管理画面のシステム設定で登録してください。`
  );
}

// --- HTTP Server and Socket.IO ---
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
const PORT = process.env.PORT || 3000;

// Socket.IO インスタンスを socketService に注入する（循環依存解消のための DI）
initSocketService(io);

// サイト設定でログイン必須を ON にしたときは、有効なトークン（handshake.auth.token）のない接続を拒否する
io.use(socketSiteLoginGuard);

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
