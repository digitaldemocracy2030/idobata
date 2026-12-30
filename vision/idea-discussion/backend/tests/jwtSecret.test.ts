/**
 * JWT_SECRET の確認（utils/jwtSecret.ts）と、トークンの検証（authService.verifyToken）のテスト
 *
 * 目的: 設定し忘れた値の鍵では署名も検証もしないことと、トークンの id に文字列の ObjectId 以外を
 *       受け付けないことを確かめる。
 */
import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import authService from "../services/auth/authService.js";
import { parseJwtSecret } from "../utils/jwtSecret.js";

const STRONG_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
const USER_ID = "650000000000000000000011";

describe("parseJwtSecret", () => {
  test("長いランダムな値は、そのまま返すこと", () => {
    expect(parseJwtSecret(STRONG_SECRET)).toBe(STRONG_SECRET);
  });

  test.each([
    ["未設定", undefined],
    ["空文字", ""],
    ["空白だけ", "   "],
  ])("%s はエラーにすること", (_label, raw) => {
    expect(() => parseJwtSecret(raw)).toThrow("設定されていません");
  });

  test("以前の .env.template の例の値はエラーにすること", () => {
    expect(() => parseJwtSecret("generate_a_strong_secret_key_here")).toThrow(
      "例の値"
    );
  });

  test("1Password の参照がそのまま入った値はエラーにすること", () => {
    expect(() =>
      parseJwtSecret("op://idobata/production/JWT_SECRET/long-enough-value")
    ).toThrow("op run");
  });

  test("短い値は断らないこと（短い鍵で動いている環境を、更新で止めない）", () => {
    expect(parseJwtSecret("a")).toBe("a");
  });
});

describe("authService.verifyToken", () => {
  const original = process.env.JWT_SECRET;
  beforeEach(() => {
    process.env.JWT_SECRET = STRONG_SECRET;
  });
  afterEach(() => {
    process.env.JWT_SECRET = original;
  });

  test("id が ObjectId の文字列のトークンを受け付けること", () => {
    const token = jwt.sign({ id: USER_ID, role: "admin" }, STRONG_SECRET);
    expect(authService.verifyToken(token).id).toBe(USER_ID);
  });

  test.each([
    ["オブジェクト（{ $ne: null }）", { $ne: null }],
    ["配列", [USER_ID]],
    ["24 桁の 16 進数でない文字列", "not-an-object-id"],
    ["数値", 1],
  ])("id が %s のトークンを断ること", (_label, id) => {
    const token = jwt.sign({ id, role: "admin" }, STRONG_SECRET);
    expect(() => authService.verifyToken(token)).toThrow("無効なトークン");
  });

  test("id の無いトークンを断ること", () => {
    const token = jwt.sign({ role: "admin" }, STRONG_SECRET);
    expect(() => authService.verifyToken(token)).toThrow("無効なトークン");
  });

  test("HS256 以外の方式で署名したトークンを断ること", () => {
    const token = jwt.sign({ id: USER_ID }, STRONG_SECRET, {
      algorithm: "HS512",
    });
    expect(() => authService.verifyToken(token)).toThrow("無効なトークン");
  });

  test("鍵が以前の例の値のままなら、その値で作ったトークンも通さないこと", () => {
    const example = "generate_a_strong_secret_key_here";
    process.env.JWT_SECRET = example;
    const token = jwt.sign({ id: USER_ID, role: "admin" }, example);
    expect(() => authService.verifyToken(token)).toThrow("例の値");
  });

  test.each([
    ["例の値", "generate_a_strong_secret_key_here"],
    ["1Password の参照", "op://idobata/dev/JWT_SECRET"],
    ["空", ""],
  ])("鍵が%sのときは、トークンを作らないこと", (_label, secret) => {
    process.env.JWT_SECRET = secret;
    expect(() =>
      authService.generateToken({ _id: USER_ID, role: "admin" } as never)
    ).toThrow("JWT_SECRET");
  });

  test("鍵が短くても、トークンを作って検証できること", () => {
    process.env.JWT_SECRET = "a";
    const token = authService.generateToken({
      _id: USER_ID,
      role: "admin",
    } as never);
    expect(authService.verifyToken(token).id).toBe(USER_ID);
  });
});
