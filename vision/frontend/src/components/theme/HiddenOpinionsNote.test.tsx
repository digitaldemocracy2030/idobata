/**
 * HiddenOpinionsNote のテスト（Issue #512）
 *
 * 目的: 管理者が非公開にした意見の件数と、理由の区分ごとの内訳を1行で出すことを検証する。
 *       0件のときと、件数を返さない古いバックエンドのときは、何も表示しないことも検証する。
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import HiddenOpinionsNote from "./HiddenOpinionsNote";

const noReasons = {
  personal_info: 0,
  defamation: 0,
  author_request: 0,
  other: 0,
};

describe("HiddenOpinionsNote", () => {
  it("件数と、1件以上ある理由の区分だけを出すこと", () => {
    const html = renderToStaticMarkup(
      <HiddenOpinionsNote
        hiddenOpinions={{
          total: 2,
          byReason: { ...noReasons, personal_info: 1, defamation: 1 },
        }}
      />
    );

    expect(html).toContain(
      "管理者が非公開にした意見: 2件（個人情報 1、中傷 1）"
    );
  });

  it("「本人の希望」と「その他」も、区分の名前で出すこと", () => {
    const html = renderToStaticMarkup(
      <HiddenOpinionsNote
        hiddenOpinions={{
          total: 5,
          byReason: { ...noReasons, author_request: 2, other: 3 },
        }}
      />
    );

    expect(html).toContain("5件（本人の希望 2、その他 3）");
  });

  it("0件のときと、件数が届かないときは、何も表示しないこと", () => {
    expect(
      renderToStaticMarkup(
        <HiddenOpinionsNote
          hiddenOpinions={{ total: 0, byReason: noReasons }}
        />
      )
    ).toBe("");
    expect(renderToStaticMarkup(<HiddenOpinionsNote />)).toBe("");
  });
});
