/**
 * 続けて起きた呼び出しを、1回にまとめる
 *
 * 目的: 管理者が意見を続けて非公開にすると、通知（opinions-changed）も続けて届く。
 *       通知のたびに詳細を取り直すと、開いている画面の数だけリクエストが重なるため、まとめて1回にする。
 * 注意: 待つ時間は、最初の呼び出しから数える。後の呼び出しで延ばさないので、
 *       通知が続いているあいだも、非公開にした意見が画面に残り続けない。
 */

/** 意見の公開状態が変わった通知を受けてから、詳細を取り直すまでに待つ時間（ミリ秒） */
export const OPINIONS_CHANGED_REFETCH_DELAY_MS = 500;

/**
 * @param callback - まとめて1回だけ呼ぶ処理
 * @param delayMs - 最初の呼び出しから callback を呼ぶまでの時間（ミリ秒）
 * @returns call は呼び出しの予約、cancel は予約の取り消し（画面を離れるときに使う）
 */
export function coalesceCalls(callback: () => void, delayMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    call: () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        callback();
      }, delayMs);
    },
    cancel: () => {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
