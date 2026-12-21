import { ipKeyGenerator, rateLimit } from "express-rate-limit";

// 回数制限。参加者はログインせずに AI と話せるので、制限が無いと運営者の LLM の費用を際限なく使われる。
// 研修や授業では大勢が同じグローバル IP から来るので、AI のチャットは
// 「IP と userId の組」で細かく、「IP」で大きく数える。
// IP ごとの上限は大教室と攻撃を区別できないので、本番の研修を止めないことを優先して既定を緩くしている
// （1 分 600 回、1 日の上限は既定では無し）。上限に当たったらログに警告を出す。
// どの値も環境変数で変えられ、0 にするとその制限を外す。
// 記録はプロセスのメモリに持つ（backend を複数動かすと、それぞれで数える）。

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

const readLimit = (value, fallback) => {
  if (value === undefined || value === "") return fallback;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const passThrough = (_req, _res, next) => next();

const ipKey = (req) => ipKeyGenerator(req.ip ?? "");

const userKey = (req) => {
  const userId =
    typeof req.body?.userId === "string" && req.body.userId
      ? req.body.userId.slice(0, 100)
      : "anonymous";
  return `${ipKey(req)}:${userId}`;
};

const createLimiter = ({
  name,
  windowMs,
  limit,
  keyGenerator,
  message,
  ...rest
}) =>
  limit === 0
    ? passThrough
    : rateLimit({
        windowMs,
        limit,
        keyGenerator,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        handler: (_req, res) => {
          // 運営者が気づけるように、どの上限に当たったかを残す（IP は残さない）
          console.warn(`[RateLimit] ${name} の上限（${limit}）に達しました`);
          res.status(429).json({ error: message });
        },
        ...rest,
      });

const CHAT_MESSAGE =
  "メッセージの送信が多すぎます。しばらく待ってから送ってください。";

/**
 * AI のチャット（POST /api/themes/:themeId/chat/messages）の制限。
 * 本文を読んだ後（express.json の後）に置く。
 */
export const createChatLimiters = (env = process.env) => [
  createLimiter({
    name: "RATE_LIMIT_CHAT_PER_USER_PER_MINUTE",
    windowMs: MINUTE,
    limit: readLimit(env.RATE_LIMIT_CHAT_PER_USER_PER_MINUTE, 10),
    keyGenerator: userKey,
    message: CHAT_MESSAGE,
  }),
  createLimiter({
    name: "RATE_LIMIT_CHAT_PER_IP_PER_MINUTE",
    windowMs: MINUTE,
    limit: readLimit(env.RATE_LIMIT_CHAT_PER_IP_PER_MINUTE, 600),
    keyGenerator: ipKey,
    message: CHAT_MESSAGE,
  }),
  createLimiter({
    name: "RATE_LIMIT_CHAT_PER_IP_PER_DAY",
    windowMs: DAY,
    limit: readLimit(env.RATE_LIMIT_CHAT_PER_IP_PER_DAY, 0),
    keyGenerator: ipKey,
    message: CHAT_MESSAGE,
  }),
];

/**
 * 管理者のログイン（POST /api/auth/login）の制限。失敗した試行だけを数える。
 */
export const createLoginLimiter = (env = process.env) =>
  createLimiter({
    name: "RATE_LIMIT_LOGIN_FAILURES_PER_15_MINUTES",
    windowMs: 15 * MINUTE,
    limit: readLimit(env.RATE_LIMIT_LOGIN_FAILURES_PER_15_MINUTES, 10),
    keyGenerator: ipKey,
    skipSuccessfulRequests: true,
    message:
      "ログインの失敗が続いたため、しばらくログインできません。15 分ほど待ってからやり直してください。",
  });

/**
 * Express の trust proxy の値。TRUST_PROXY が空なら false（X-Forwarded-For を信じない）。
 * nginx などのリバースプロキシの後ろで動かすときは、プロキシの段数（例: 1）を設定する。
 * 設定しないと、全員がプロキシの IP として数えられる。
 */
export const parseTrustProxy = (value) => {
  if (value === undefined || value === "") return false;
  if (/^\d+$/.test(value)) return Number.parseInt(value, 10);
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
};
