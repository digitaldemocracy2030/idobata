/**
 * レート制限の設定と、API全体のレート制限 テスト
 *
 * 目的: 環境変数から読む上限値の既定値と、不正な値で起動を止めること（Fail-Fast）を検証する。
 *       あわせて、API全体に掛ける IP ごとのレート制限が、上限を超えると 429 を返すことを確かめる。
 * 注意: 環境変数の名前と「0 で外れる」扱いは、本家 v1.0（PR #534）に合わせる。
 *       v1.0 の .env をそのまま使って更新できるようにするため。
 */
import express from "express";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createRateLimiters,
  parseRateLimitConfig,
} from "../middleware/rateLimiters.js";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

describe("parseRateLimitConfig", () => {
  test("環境変数がないときは既定の上限値を使う", () => {
    expect(parseRateLimitConfig({})).toEqual({
      apiPerIpPerMinute: 3000,
      loginPerIpPer15Minutes: 10,
      chatPerUserPerMinute: 10,
      // 1 日の上限は、既定ではない（0 = 外れている）
      chatPerUserPerDay: 0,
      chatPerIpPerMinute: 600,
      chatPerIpPerDay: 0,
      generationPerAdminPer15Minutes: 60,
      searchPerAdminPer15Minutes: 300,
      participantWritePerUserPerMinute: 30,
      profileImagePerIpPerHour: 600,
    });
  });

  test("環境変数で上限値を変えられる", () => {
    const config = parseRateLimitConfig({
      RATE_LIMIT_API_PER_IP_PER_MINUTE: "6000",
      RATE_LIMIT_LOGIN_FAILURES_PER_15_MINUTES: "5",
      RATE_LIMIT_CHAT_PER_USER_PER_MINUTE: "20",
      RATE_LIMIT_CHAT_PER_USER_PER_DAY: "50",
      RATE_LIMIT_CHAT_PER_IP_PER_MINUTE: "1200",
      RATE_LIMIT_CHAT_PER_IP_PER_DAY: "5000",
      RATE_LIMIT_GENERATION_PER_ADMIN_PER_15_MINUTES: "30",
      RATE_LIMIT_SEARCH_PER_ADMIN_PER_15_MINUTES: "100",
      RATE_LIMIT_PARTICIPANT_WRITE_PER_USER_PER_MINUTE: "15",
      RATE_LIMIT_PROFILE_IMAGE_PER_IP_PER_HOUR: "100",
    });

    expect(config).toEqual({
      apiPerIpPerMinute: 6000,
      loginPerIpPer15Minutes: 5,
      chatPerUserPerMinute: 20,
      chatPerUserPerDay: 50,
      chatPerIpPerMinute: 1200,
      chatPerIpPerDay: 5000,
      generationPerAdminPer15Minutes: 30,
      searchPerAdminPer15Minutes: 100,
      participantWritePerUserPerMinute: 15,
      profileImagePerIpPerHour: 100,
    });
  });

  test("0 を指定すると、その上限を外す（本家 v1.0 と同じ）", () => {
    const config = parseRateLimitConfig({
      RATE_LIMIT_CHAT_PER_IP_PER_MINUTE: "0",
    });

    expect(config.chatPerIpPerMinute).toBe(0);
  });

  test("フォークの以前の名前 RATE_LIMIT_LOGIN_PER_IP_PER_15_MINUTES は、新しい名前を案内して起動を止める", () => {
    // 黙って既定値で動かすと、設定したつもりの上限が効かないため
    expect(() =>
      parseRateLimitConfig({ RATE_LIMIT_LOGIN_PER_IP_PER_15_MINUTES: "5" })
    ).toThrow("RATE_LIMIT_LOGIN_FAILURES_PER_15_MINUTES");
  });

  test("空の値は未設定と同じに扱い、既定の上限値を使う（.env.template の説明・本家 v1.0 と同じ）", () => {
    expect(
      parseRateLimitConfig({
        RATE_LIMIT_API_PER_IP_PER_MINUTE: "",
        RATE_LIMIT_LOGIN_FAILURES_PER_15_MINUTES: "",
        RATE_LIMIT_CHAT_PER_USER_PER_MINUTE: "",
        RATE_LIMIT_CHAT_PER_USER_PER_DAY: "",
        RATE_LIMIT_CHAT_PER_IP_PER_MINUTE: "",
        RATE_LIMIT_CHAT_PER_IP_PER_DAY: "",
        RATE_LIMIT_GENERATION_PER_ADMIN_PER_15_MINUTES: "",
        RATE_LIMIT_SEARCH_PER_ADMIN_PER_15_MINUTES: "",
        RATE_LIMIT_PARTICIPANT_WRITE_PER_USER_PER_MINUTE: "",
        RATE_LIMIT_LOGIN_PER_IP_PER_15_MINUTES: "",
      })
    ).toEqual(parseRateLimitConfig({}));
  });

  test.each(["-1", "1.5", "たくさん", " "])(
    "上限値に 0 以上の整数でない値 '%s' を指定すると、起動時にエラーにする",
    (value) => {
      expect(() =>
        parseRateLimitConfig({ RATE_LIMIT_CHAT_PER_USER_PER_MINUTE: value })
      ).toThrow("RATE_LIMIT_CHAT_PER_USER_PER_MINUTE");
    }
  );
});

describe("API全体のレート制限", () => {
  /** API全体の上限だけを小さくしたアプリを作る */
  const createApp = () => {
    const { api } = createRateLimiters({
      ...parseRateLimitConfig({}),
      apiPerIpPerMinute: 3,
    });
    const app = express();
    app.use("/api", api);
    app.get("/api/themes", (_req, res) => {
      res.status(200).json({ message: "テーマの一覧です" });
    });
    return app;
  };

  test("同じIPからのリクエストが上限を超えると 429 を返す", async () => {
    const app = createApp();
    for (let i = 0; i < 3; i++) {
      const res = await request(await listenOnLoopback(app)).get("/api/themes");
      expect(res.status).toBe(200);
    }

    const res = await request(await listenOnLoopback(app)).get("/api/themes");

    expect(res.status).toBe(429);
    expect(res.body.message).toBe(
      "リクエストが多すぎます。しばらく待ってから、もう一度お試しください"
    );
  });

  test("上限と残り回数を RateLimit ヘッダで返す", async () => {
    const res = await request(await listenOnLoopback(createApp())).get(
      "/api/themes"
    );

    expect(res.headers.ratelimit).toContain("r=2");
    expect(res.headers["ratelimit-policy"]).toContain("q=3");
  });
});

describe("上限を外したとき・1 日の上限", () => {
  /** チャットの上限だけを指定したアプリを作る */
  const createChatApp = (overrides: {
    chatPerIpPerMinute: number;
    chatPerIpPerDay: number;
  }) => {
    const { chatPerIp, chatPerIpPerDay } = createRateLimiters({
      ...parseRateLimitConfig({}),
      ...overrides,
    });
    const app = express();
    app.post("/api/chat", chatPerIp, chatPerIpPerDay, (_req, res) => {
      res.status(200).json({ message: "AI の返事です" });
    });
    return app;
  };

  test("上限を 0 にすると、何回送っても 429 にならない", async () => {
    // 前提: 1 分の上限を外し、1 日の上限も既定（なし）のまま
    const app = createChatApp({ chatPerIpPerMinute: 0, chatPerIpPerDay: 0 });
    for (let i = 0; i < 5; i++) {
      const res = await request(await listenOnLoopback(app)).post("/api/chat");
      expect(res.status).toBe(200);
    }
  });

  test("1 日の上限を超えると 429 を返す", async () => {
    // 前提: 1 分の上限は大きく、1 日の上限を 2 回にする
    const app = createChatApp({ chatPerIpPerMinute: 600, chatPerIpPerDay: 2 });
    for (let i = 0; i < 2; i++) {
      const res = await request(await listenOnLoopback(app)).post("/api/chat");
      expect(res.status).toBe(200);
    }

    const res = await request(await listenOnLoopback(app)).post("/api/chat");

    expect(res.status).toBe(429);
  });
});

describe("1 人の 1 日の上限（issue #653）", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** 1 人の 1 日の上限を 2 回にしたアプリを作る。respond で送信の結果を決める */
  const createChatApp = (
    respond: express.RequestHandler = (_req, res) => {
      res.status(200).json({ message: "AI の返事です" });
    }
  ) => {
    const { chatPerUserPerDay } = createRateLimiters({
      ...parseRateLimitConfig({}),
      chatPerUserPerDay: 2,
    });
    const app = express();
    app.use(express.json());
    app.post("/api/chat", chatPerUserPerDay, respond);
    return app;
  };
  const send = async (app: express.Express, userId: string) =>
    request(await listenOnLoopback(app))
      .post("/api/chat")
      .send({ userId });

  test("上限を超えると、いつ送れるようになるかを伝える文で断り、どの上限かをログに出す", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = createChatApp();
    for (let i = 0; i < 2; i++) {
      expect((await send(app, "佐藤さんの端末")).status).toBe(200);
    }

    const res = await send(app, "佐藤さんの端末");

    expect(res.status).toBe(429);
    expect(res.body.message).toBe(
      "1日に送れる回数の上限に達しました。最初に送ってから24時間たつと、また送れます。"
    );
    expect(warn).toHaveBeenCalledWith(
      "[RateLimit] RATE_LIMIT_CHAT_PER_USER_PER_DAY の上限（2）に達しました"
    );
  });

  test("同じ IP の別の参加者は、上限に達した参加者の巻き添えにならない", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = createChatApp();
    for (let i = 0; i < 3; i++) await send(app, "佐藤さんの端末");

    expect((await send(app, "鈴木さんの端末")).status).toBe(200);
  });

  test("AI の返事が返らなかった送信は、回数に数えない", async () => {
    // 前提: 最初の 3 回は、LLM のエラーで失敗する
    let calls = 0;
    const app = createChatApp((_req, res) => {
      calls += 1;
      res.status(calls <= 3 ? 500 : 200).json({});
    });
    for (let i = 0; i < 3; i++) {
      expect((await send(app, "佐藤さんの端末")).status).toBe(500);
    }

    expect((await send(app, "佐藤さんの端末")).status).toBe(200);
    expect((await send(app, "佐藤さんの端末")).status).toBe(200);
    expect((await send(app, "佐藤さんの端末")).status).toBe(429);
  });
});

describe("上限に当たったときの文とログ（docs/production-setup.md の「研修や授業で使うとき」）", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("チャットの上限では、送信が多すぎることを伝える文を返し、どの上限かをログに出す", async () => {
    // 前提: 1 分の上限を 1 回にする
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { chatPerIp } = createRateLimiters({
      ...parseRateLimitConfig({}),
      chatPerIpPerMinute: 1,
    });
    const app = express();
    app.post("/api/chat", chatPerIp, (_req, res) => {
      res.status(200).json({ message: "AI の返事です" });
    });
    await request(await listenOnLoopback(app)).post("/api/chat");

    const res = await request(await listenOnLoopback(app)).post("/api/chat");

    expect(res.status).toBe(429);
    expect(res.body.message).toBe(
      "メッセージの送信が多すぎます。しばらく待ってから送ってください。"
    );
    expect(warn).toHaveBeenCalledWith(
      "[RateLimit] RATE_LIMIT_CHAT_PER_IP_PER_MINUTE の上限（1）に達しました"
    );
  });
});
