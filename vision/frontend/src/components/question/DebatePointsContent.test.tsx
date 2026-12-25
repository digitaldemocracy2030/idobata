/**
 * DebatePointsContent（論点まとめの中身）のテスト（issue #221）
 *
 * 目的: 「合意点」→「主要な論点と対立軸」→「そのほかの対立点」の順に、独立した節として表示することを検証する。
 *       - 中身のない節は、見出しも出さないこと
 *       - 対立軸と同じ内容が対立点に入っている以前のまとめでも、保存された内容をすべて表示すること
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import DebatePointsContent from "./DebatePointsContent";

const axes = [
  {
    title: "会議の長さ",
    options: [
      { label: "30分に区切る", description: "集中して話せる" },
      { label: "時間を決めない", description: "結論が出るまで話せる" },
    ],
  },
];
const agreementPoints = ["議題を前日までに共有する"];

describe("論点まとめの中身", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  /** 描画し、節の見出し（h4）の文言を上から順に返す */
  function renderAndGetSections(
    debateData: Parameters<typeof DebatePointsContent>[0]["debateData"]
  ): (string | null)[] {
    act(() => {
      root.render(<DebatePointsContent debateData={debateData} />);
    });
    return Array.from(container.querySelectorAll("h4")).map(
      (heading) => heading.textContent
    );
  }

  it("対立点が空なら、合意点、主要な論点と対立軸の順に、2つの節だけを出すこと", () => {
    expect(
      renderAndGetSections({ axes, agreementPoints, disagreementPoints: [] })
    ).toEqual(["合意点", "主要な論点と対立軸"]);
    expect(container.textContent).not.toContain("対立点");
  });

  it("以前のまとめの対立点は、対立軸と重なっていても、最後の節にすべて出すこと", () => {
    const disagreementPoints = [
      "会議を30分に区切るか、時間を決めないか",
      "議事録を誰が書くか",
    ];

    expect(
      renderAndGetSections({ axes, agreementPoints, disagreementPoints })
    ).toEqual(["合意点", "主要な論点と対立軸", "そのほかの対立点"]);
    for (const point of disagreementPoints) {
      expect(container.textContent).toContain(point);
    }
  });

  it("合意点や対立軸が空なら、その見出しを出さないこと", () => {
    expect(
      renderAndGetSections({
        axes: [],
        agreementPoints: [],
        disagreementPoints: ["議事録を誰が書くか"],
      })
    ).toEqual(["そのほかの対立点"]);
  });
});
