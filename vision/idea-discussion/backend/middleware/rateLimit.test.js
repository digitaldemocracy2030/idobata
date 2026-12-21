import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import {
  createChatLimiters,
  createLoginLimiter,
  parseTrustProxy,
} from "./rateLimit.js";

const chatApp = (env, trustProxy = false) => {
  const app = express();
  app.set("trust proxy", trustProxy);
  app.use(express.json());
  app.post("/chat", ...createChatLimiters(env), (_req, res) =>
    res.status(200).json({ ok: true })
  );
  return app;
};

const send = (app, userId, forwardedFor) => {
  const req = request(app).post("/chat").send({ userId, message: "hi" });
  return forwardedFor ? req.set("X-Forwarded-For", forwardedFor) : req;
};

describe("chat limiters", () => {
  it("limits one participant (IP + userId)", async () => {
    const app = chatApp({ RATE_LIMIT_CHAT_PER_USER_PER_MINUTE: "3" });
    for (let i = 0; i < 3; i++) {
      expect((await send(app, "a")).status).toBe(200);
    }
    const res = await send(app, "a");
    expect(res.status).toBe(429);
    expect(res.body.error).toMatch(/多すぎます/);
    // 同じ IP の別の参加者（研修・授業）は止めない
    expect((await send(app, "b")).status).toBe(200);
  });

  it("limits one IP even when userId changes", async () => {
    const app = chatApp({
      RATE_LIMIT_CHAT_PER_USER_PER_MINUTE: "100",
      RATE_LIMIT_CHAT_PER_IP_PER_MINUTE: "5",
    });
    for (let i = 0; i < 5; i++) {
      expect((await send(app, `user-${i}`)).status).toBe(200);
    }
    expect((await send(app, "user-new")).status).toBe(429);
  });

  it("limits one IP per day", async () => {
    const app = chatApp({
      RATE_LIMIT_CHAT_PER_USER_PER_MINUTE: "0",
      RATE_LIMIT_CHAT_PER_IP_PER_MINUTE: "0",
      RATE_LIMIT_CHAT_PER_IP_PER_DAY: "2",
    });
    expect((await send(app, "a")).status).toBe(200);
    expect((await send(app, "b")).status).toBe(200);
    expect((await send(app, "c")).status).toBe(429);
  });

  it("0 turns all limits off", async () => {
    const app = chatApp({
      RATE_LIMIT_CHAT_PER_USER_PER_MINUTE: "0",
      RATE_LIMIT_CHAT_PER_IP_PER_MINUTE: "0",
      RATE_LIMIT_CHAT_PER_IP_PER_DAY: "0",
    });
    for (let i = 0; i < 20; i++) {
      expect((await send(app, "a")).status).toBe(200);
    }
  });

  it("does not trust X-Forwarded-For unless a proxy is trusted", async () => {
    const app = chatApp({ RATE_LIMIT_CHAT_PER_IP_PER_MINUTE: "2" });
    expect((await send(app, "a", "203.0.113.1")).status).toBe(200);
    expect((await send(app, "b", "203.0.113.2")).status).toBe(200);
    // 偽の IP を名乗っても、同じ接続元として数える
    expect((await send(app, "c", "203.0.113.3")).status).toBe(429);
  });

  it("counts each client separately behind a trusted proxy", async () => {
    const app = chatApp({ RATE_LIMIT_CHAT_PER_IP_PER_MINUTE: "2" }, 1);
    for (const ip of ["203.0.113.1", "203.0.113.2", "203.0.113.3"]) {
      expect((await send(app, "a", ip)).status).toBe(200);
      expect((await send(app, "b", ip)).status).toBe(200);
    }
    expect((await send(app, "c", "203.0.113.1")).status).toBe(429);
  });
});

describe("defaults do not stop a training session", () => {
  it("lets 250 participants on one IP send twice in a minute", async () => {
    const app = chatApp({});
    for (let i = 0; i < 250; i++) {
      expect((await send(app, `p-${i}`)).status).toBe(200);
      expect((await send(app, `p-${i}`)).status).toBe(200);
    }
  });

  it("still stops one participant sending in a loop", async () => {
    const app = chatApp({});
    for (let i = 0; i < 10; i++) {
      expect((await send(app, "loop")).status).toBe(200);
    }
    expect((await send(app, "loop")).status).toBe(429);
  });

  it("logs which limit was hit", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = chatApp({ RATE_LIMIT_CHAT_PER_USER_PER_MINUTE: "1" });
    await send(app, "a");
    await send(app, "a");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("RATE_LIMIT_CHAT_PER_USER_PER_MINUTE")
    );
    warn.mockRestore();
  });
});

describe("login limiter", () => {
  const loginApp = (env) => {
    const app = express();
    app.use(express.json());
    app.post("/login", createLoginLimiter(env), (req, res) =>
      req.body.password === "right"
        ? res.status(200).json({ ok: true })
        : res.status(401).json({ ok: false })
    );
    return app;
  };
  const login = (app, password) =>
    request(app).post("/login").send({ password });

  it("counts only failures", async () => {
    const app = loginApp({ RATE_LIMIT_LOGIN_FAILURES_PER_15_MINUTES: "3" });
    for (let i = 0; i < 5; i++) {
      expect((await login(app, "right")).status).toBe(200);
    }
    for (let i = 0; i < 3; i++) {
      expect((await login(app, "wrong")).status).toBe(401);
    }
    expect((await login(app, "wrong")).status).toBe(429);
    expect((await login(app, "right")).status).toBe(429);
  });
});

describe("parseTrustProxy", () => {
  it.each([
    [undefined, false],
    ["", false],
    ["1", 1],
    ["2", 2],
    ["true", true],
    ["false", false],
    ["loopback, uniquelocal", "loopback, uniquelocal"],
  ])("%j → %j", (value, expected) => {
    expect(parseTrustProxy(value)).toEqual(expected);
  });
});
