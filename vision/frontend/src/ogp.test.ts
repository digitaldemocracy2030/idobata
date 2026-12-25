// @vitest-environment node
/**
 * OGP（SNS で共有したときの表示）の検査
 *
 * 目的: og:image の行は、本番の nginx（deploy/vision/nginx.conf）が文字列の一致で探して絶対 URL に置き換える。
 *       index.html の書き方が変わると、エラーも出ずに置き換わらなくなるので、両方がそろっていることを確かめる。
 * 注意: nginx そのものは動かさない。
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const frontendDir = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(frontendDir, "index.html"), "utf8");
const nginxConf = fs.readFileSync(
  path.resolve(frontendDir, "../../deploy/vision/nginx.conf"),
  "utf8"
);

const metaContent = (property: string) =>
  html.match(new RegExp(`property="${property}"\\s+content="([^"]*)"`))?.[1];

describe("OGP", () => {
  test("nginx が探す文字列が index.html にちょうど 1 つあり、サイトの URL を足した形になる", () => {
    const [, from, to] =
      nginxConf.match(/sub_filter '([^']+)' '([^']+)';/) ?? [];

    expect(html.split(from)).toHaveLength(2);
    expect(
      html
        .replace(from, () => to)
        .replace("$ogp_origin", "https://idobata.example.org")
    ).toContain(
      '<meta property="og:image" content="https://idobata.example.org/images/ogp.png" />'
    );
  });

  test("画像があり、大きさが og:image:width・height と合う", () => {
    const png = fs.readFileSync(
      path.join(frontendDir, "public", metaContent("og:image") ?? "")
    );

    // PNG の幅と高さは、先頭の IHDR に入っている
    expect(String(png.readUInt32BE(16))).toBe(metaContent("og:image:width"));
    expect(String(png.readUInt32BE(20))).toBe(metaContent("og:image:height"));
  });

  test("Host は、ホスト名・IP アドレス（とポート）の形だけを通す", () => {
    const pattern = nginxConf.match(/"~\*(\^\S+\$)" \$ogp_scheme/)?.[1] ?? "";
    const host = new RegExp(pattern, "i");

    for (const ok of [
      "idobata.example.org",
      "Example.org:8443",
      "192.0.2.1:8080",
      "[::1]:8080",
    ]) {
      expect(ok).toMatch(host);
    }
    for (const ng of [
      "",
      'a"b',
      "a'b",
      "a<b>",
      "a&b",
      "a b",
      "a/b",
      "a$host",
      "a%22",
      "user@example.org",
      "example.org:80:90",
    ]) {
      expect(ng).not.toMatch(host);
    }
  });
});
