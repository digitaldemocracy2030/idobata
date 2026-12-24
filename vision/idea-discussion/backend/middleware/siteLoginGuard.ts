/**
 * 利用者画面のログイン必須ガード
 *
 * 目的: サイト設定（SiteConfig.requireLogin）でログイン必須を ON にしたとき、
 *       /api と Socket.IO の接続を、有効なトークンを持つアカウント（AdminUser）だけに許す。
 *       アカウントの役割は問わない（利用者画面の閲覧用の viewer だけでなく admin・editor も通す）。
 * 対象外: ログイン前に必要な API は、ログイン必須でも認証なしで呼べるようにする。
 *   - /api/auth/*（ログイン・初期設定の状態確認など。管理系の API は各ルートで admin を要求する）
 *   - GET /api/site-config（利用者画面が「ログインが必要か」を判定するため）
 * 注意:
 *   - サイト設定を読めない場合は通さずにエラーにする。設定が分からないまま通すと、
 *     ログイン必須の設定をすり抜けてしまうため。
 *   - 設定はリクエストごとに DB から読む（設定の変更をすぐに反映するため。1件だけの findOne で軽い）。
 *   - 参加者の識別は、これまでどおり匿名の userId で行う。トークンは「入場券」として使うだけ。
 *   - Socket.IO は接続時にだけ検証する。ログイン必須を ON にした時点で接続済みのソケットは切断しない。
 */

import type { NextFunction, Request, Response } from "express";
import AdminUser from "../models/AdminUser.js";
import authService from "../services/auth/authService.js";
import { findSiteConfig } from "../services/siteConfigService.js";

/** Socket.IO の接続を拒否するときのエラーメッセージ。クライアントはこの値でログイン画面に戻す */
const SOCKET_UNAUTHORIZED_MESSAGE = "unauthorized";

/** /api にマウントしたときの、ログイン前でも呼べる API の判定 */
const isPublicBeforeLogin = (req: Request): boolean =>
  req.path.startsWith("/auth/") ||
  (req.method === "GET" && req.path.replace(/\/$/, "") === "/site-config");

/**
 * トークンが有効で、そのアカウントが今も存在するかを返す
 *
 * 注意: トークンの検証失敗（改ざん・期限切れ）は false にする。
 *       DB の読み込み失敗は呼び出し元でエラーとして扱うため、そのまま投げる。
 */
const isValidAccountToken = async (token: string): Promise<boolean> => {
  let userId: string;
  try {
    userId = authService.verifyToken(token).id;
  } catch {
    return false;
  }
  return (await AdminUser.findById(userId)) !== null;
};

/**
 * このトークンで利用者画面を使ってよいかを返す
 *
 * @param token - リクエストが持つトークン。持っていなければ undefined
 * @returns ログイン必須が OFF なら常に true。ON なら、有効なトークンのときだけ true
 * @throws サイト設定やアカウントを DB から読めない場合
 */
const canUseSite = async (token: string | undefined): Promise<boolean> => {
  // サイト設定が未作成なら、スキーマの既定値（requireLogin: false）と同じく OFF として扱う
  const siteConfig = await findSiteConfig();
  if (!siteConfig?.requireLogin) {
    return true;
  }
  return token !== undefined && (await isValidAccountToken(token));
};

/** Authorization ヘッダから Bearer トークンを取り出す */
const extractBearerToken = (req: Request): string | undefined => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    return undefined;
  }
  return authHeader.slice("Bearer ".length);
};

/**
 * /api にマウントする Express ミドルウェア。
 * ログイン必須が ON で有効なトークンがなければ 401 を返す。
 */
export const requireSiteLogin = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  if (isPublicBeforeLogin(req)) {
    next();
    return;
  }
  try {
    if (await canUseSite(extractBearerToken(req))) {
      next();
      return;
    }
    res.status(401).json({ message: "ログインが必要です" });
  } catch (error) {
    console.error("[SiteLoginGuard] Failed to check site login:", error);
    res.status(500).json({ message: "サーバーエラーが発生しました" });
  }
};

/** ガードが読む Socket.IO の接続情報（socket.handshake.auth にクライアントが渡した値が入る） */
type SocketHandshake = {
  handshake: { auth: Record<string, unknown> };
};

/**
 * io.use に渡す Socket.IO ミドルウェア。
 * ログイン必須が ON で有効なトークン（handshake.auth.token）がなければ、
 * message が "unauthorized" のエラーで接続を拒否する。
 */
export const socketSiteLoginGuard = (
  socket: SocketHandshake,
  next: (error?: Error) => void
): void => {
  const { token } = socket.handshake.auth;
  canUseSite(typeof token === "string" ? token : undefined).then(
    (allowed) => {
      next(allowed ? undefined : new Error(SOCKET_UNAUTHORIZED_MESSAGE));
    },
    (error: unknown) => {
      console.error("[SiteLoginGuard] Failed to check socket login:", error);
      next(new Error("サーバーエラーが発生しました"));
    }
  );
};
