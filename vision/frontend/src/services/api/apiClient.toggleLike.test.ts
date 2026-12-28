/**
 * 「気になる」の付け外しを、自動でやり直さないこと のテスト
 *
 * 目的: 参加者が 1 回押したら、サーバーの状態が 1 回だけ切り替わることを確かめる。
 * 背景: 付け外しは「付いていれば外し、無ければ付ける」API で、通信の失敗と 500 番台を自動で
 *       やり直していた。サーバーが処理した後に応答だけが失われると、やり直しでもう一度切り替わり、
 *       押したのに付かなかった（外したのに外れなかった）ことになっていた。
 * 仕組み: fetch を、サーバーの側の「付いている・いない」を持つ偽物にする。
 *         1 回目は、サーバーが処理した後に、応答が回線で失われる（Failed to fetch）。
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { apiClient } from "./apiClient";

let likedOnServer: boolean;
let requests: number;

beforeEach(() => {
  likedOnServer = false;
  requests = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      requests += 1;
      // サーバーは、届いた要求ごとに切り替える（backend の controllers/likeController.ts）
      likedOnServer = !likedOnServer;
      if (requests === 1) throw new TypeError("Failed to fetch");
      return new Response(
        JSON.stringify({ liked: likedOnServer, count: likedOnServer ? 1 : 0 }),
        { status: likedOnServer ? 201 : 200 }
      );
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

it("応答だけが失われても、やり直さず、サーバーの状態は 1 回だけ切り替わること", async () => {
  const result = await apiClient.toggleLike(
    "question",
    "650000000000000000000002",
    "participant-sato"
  );

  expect(requests).toBe(1);
  expect(likedOnServer).toBe(true);
  // 失敗として返し、呼び出し側（hooks/useLike.ts）が今の状態を読み直す
  expect(result.isErr()).toBe(true);
});
