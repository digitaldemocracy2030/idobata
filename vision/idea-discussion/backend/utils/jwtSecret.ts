/**
 * JWT_SECRET 環境変数の確認
 *
 * 目的: 管理画面のログインのトークンに署名する鍵が、設定し忘れた値のまま動かないようにする。
 *       鍵を知っている人は、管理者のトークンを自分で作れる。
 * 内容: 未設定・空、.env.template に以前書かれていた例の値、1Password の参照（op://…）がそのまま入った値を、
 *       エラーにする。長さは確かめない（短い鍵で動いている環境を、更新で止めないため）。
 * 注意: server.ts が起動時に呼ぶ（Fail-Fast）。トークンを作る・確かめるときにも呼ぶので、
 *       起動の確認を通らない経路（テストなど）でも、これらの値では署名も検証もしない。
 */

/** .env.template に以前書かれていた例の値。公開されているので、鍵として使えない */
const PUBLISHED_EXAMPLE_VALUES = ["generate_a_strong_secret_key_here"];

/**
 * JWT_SECRET の値を確かめて返す。
 *
 * @param raw - JWT_SECRET 環境変数の値
 * @returns 署名と検証に使う鍵（raw そのまま）
 * @throws 未設定・例の値・1Password の参照のままのとき
 */
export const parseJwtSecret = (raw: string | undefined): string => {
  const trimmed = raw?.trim() ?? "";
  if (!raw || !trimmed) {
    throw new Error("JWT_SECRET が設定されていません");
  }
  if (PUBLISHED_EXAMPLE_VALUES.includes(trimmed)) {
    throw new Error(
      "JWT_SECRET が .env.template の例の値のままです。openssl rand -hex 32 などで作った値に置き換えてください"
    );
  }
  if (trimmed.startsWith("op://")) {
    throw new Error(
      "JWT_SECRET に 1Password の参照（op://…）がそのまま入っています。op run を付けて起動してください"
    );
  }
  return raw;
};
