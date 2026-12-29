/**
 * 主催者からの返事と結果の使い道のセクション（Issue #638）のテスト
 *
 * 目的: 書かれた欄だけが更新日と一緒に出ることと、使い道だけの「終了」のテーマに、返事が出る場所の案内が出ることを確かめる。
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import HostMessagesSection, {
  type HostMessagesSectionProps,
} from "./HostMessagesSection";

const REPLY_NOTE = "主催者からの返事が書かれると、このページに表示されます。";
const usage = {
  resultUsage: "総務課が読み、会議の減らし方を決めます。",
  // 日本時間では 12月2日
  resultUsageUpdatedAt: "2026-12-01T16:00:00.000Z",
};
const reply = {
  hostReply: "定例会議を隔週にします。",
  hostReplyUpdatedAt: "2026-12-20T03:00:00.000Z",
};

const render = (theme: HostMessagesSectionProps["theme"]) =>
  renderToStaticMarkup(<HostMessagesSection theme={theme} />);

describe("HostMessagesSection", () => {
  it.each(["active", "closed"] as const)(
    "どちらも書かれていない %s のテーマには、何も出さない",
    (status) => {
      expect(render({ status })).toBe("");
      expect(render({ status, resultUsage: "", hostReply: "" })).toBe("");
    }
  );

  it("公開中のテーマには、使い道を日本時間の更新日と一緒に出し、返事のことは言わない", () => {
    const html = render({ status: "active", ...usage });
    expect(html).toContain("結果の使い道");
    expect(html).toContain(usage.resultUsage);
    expect(html).toContain("更新日: 2026年12月2日");
    expect(html).not.toContain("主催者からの返事");
  });

  it("使い道だけが書かれた終了のテーマには、返事が出る場所を知らせる", () => {
    expect(render({ status: "closed", ...usage })).toContain(REPLY_NOTE);
  });

  it("返事があれば、使い道より先に出す", () => {
    const html = render({ status: "closed", ...usage, ...reply });
    expect(html).toContain("更新日: 2026年12月20日");
    expect(html).not.toContain(REPLY_NOTE);
    expect(html.indexOf(reply.hostReply)).toBeLessThan(
      html.indexOf(usage.resultUsage)
    );
  });
});
