/**
 * 利用者画面のログイン状態（トークン）の保存場所
 *
 * 目的: サイト設定でログイン必須にした利用者画面に入るためのトークンを localStorage に保存し、
 *       HTTP クライアント・Socket.IO クライアント・画面（useSyncExternalStore）から同じ状態を読めるようにする。
 * 状態:
 *   - token: ログイン中のトークン。ログインしていなければ null
 *   - serverRequiresLogin: ログインが必要だと分かったかどうか（API が 401 を返した、またはログアウトした）。
 *     画面を開いた後でログイン必須が ON になった場合や、サイト設定を読めなかった場合も、
 *     ログイン画面に切り替えるために使う。true になると、ページを読み込み直すまで false に戻らない
 *   - storageUnavailable: ブラウザがサイトデータの保存をブロックしていて、トークンを保存・読み込みできないかどうか。
 *     ログイン画面で、ログインできない理由を伝えるために使う
 * 注意:
 *   - 管理画面と同じオリジンで動くため、管理画面のトークン（auth_token）とは別のキーに保存する
 *   - 参加者の識別に使う匿名 ID（utils/userIdManager.ts）とは別物である。トークンは「入場券」としてだけ使う
 *   - 同じ端末の別のタブでのログイン・ログアウトは、storage イベントで受け取って合わせる。
 *     共有端末で、片方のタブだけログインしたまま残らないようにするため
 *   - localStorage へのアクセスが例外を投げても、利用者画面の起動は止めない。
 *     例外は握りつぶさず、storageUnavailable として状態に記録し、画面で知らせる
 */

const STORAGE_KEY = "idobata_site_token";

/** 利用者画面のログイン状態 */
export type SiteSessionSnapshot = {
  token: string | null;
  serverRequiresLogin: boolean;
  storageUnavailable: boolean;
};

type Listener = () => void;

/**
 * localStorage を操作し、ブラウザがサイトデータの保存をブロックしていて例外が出たら false を返す
 *
 * 注意: ブロックされていると、localStorage へのアクセス自体が SecurityError を投げる
 */
const tryStorage = (operation: () => void): boolean => {
  try {
    operation();
    return true;
  } catch (error) {
    console.error("[siteTokenStore] localStorage を利用できません:", error);
    return false;
  }
};

/** 保存済みのトークンを読む。読めなければ available: false を返す */
const readStoredToken = (): { token: string | null; available: boolean } => {
  let token: string | null = null;
  const available = tryStorage(() => {
    token = localStorage.getItem(STORAGE_KEY);
  });
  return { token, available };
};

/** 起動時に、保存済みのトークンを読み込む */
const loadInitialSnapshot = (): SiteSessionSnapshot => {
  const { token, available } = readStoredToken();
  return { token, serverRequiresLogin: false, storageUnavailable: !available };
};

const listeners = new Set<Listener>();

// useSyncExternalStore は、状態が変わらない間は同じオブジェクトを返す必要があるため、
// 変化したときだけ新しいスナップショットを作る
let snapshot: SiteSessionSnapshot = loadInitialSnapshot();

/** 状態を更新し、購読者に知らせる */
const update = (next: SiteSessionSnapshot): void => {
  snapshot = next;
  for (const listener of listeners) {
    listener();
  }
};

/** 保存済みのトークンを消し、メモリ上のトークンも消した状態を返す */
const removeStoredToken = (): SiteSessionSnapshot => {
  const removed = tryStorage(() => localStorage.removeItem(STORAGE_KEY));
  return {
    ...snapshot,
    token: null,
    storageUnavailable: snapshot.storageUnavailable || !removed,
  };
};

export const siteTokenStore = {
  /** 今のログイン状態を返す */
  getSnapshot: (): SiteSessionSnapshot => snapshot,

  /**
   * ログインに成功したトークンを保存する。
   * 保存できなければ、ログイン状態にはせず storageUnavailable を記録する
   * （保存できないままログイン状態にすると、ページを読み込み直すたびにログアウトされるため）
   */
  saveToken: (token: string): void => {
    const saved = tryStorage(() => localStorage.setItem(STORAGE_KEY, token));
    update(
      saved
        ? { ...snapshot, token, storageUnavailable: false }
        : { ...snapshot, storageUnavailable: true }
    );
  },

  /**
   * 利用者の操作でログアウトする。保存済みのトークンを消せなくても、メモリ上はログアウトする。
   * サイト設定を読めず、ログイン必須か分からないときも中身を残さないよう、ログイン画面に切り替える
   */
  logout: (): void => {
    update({ ...removeStoredToken(), serverRequiresLogin: true });
  },

  /**
   * サーバーが 401（ログインが必要）を返したときに呼ぶ。
   *
   * @param rejectedToken - 拒否されたリクエストを送ったときのトークン（ログインせずに送った場合は null）
   * 注意: 拒否されたトークンが今のトークンと違う場合は何もしない。リクエストを送った後に
   *       ログインし直していた場合、古いリクエストの 401 で新しいログインを消さないため。
   *       別のタブでログインし直していた場合も、保存済みの新しいトークンを消さずに使う。
   */
  handleUnauthorized: (rejectedToken: string | null): void => {
    if (rejectedToken !== snapshot.token) {
      return;
    }
    const { token: storedToken } = readStoredToken();
    if (storedToken !== null && storedToken !== rejectedToken) {
      update({ ...snapshot, token: storedToken, serverRequiresLogin: true });
      return;
    }
    update({ ...removeStoredToken(), serverRequiresLogin: true });
  },

  /**
   * 状態の変化を購読する
   *
   * @returns 購読を解除する関数
   */
  subscribe: (listener: Listener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

// 別のタブでのログイン・ログアウトを、このタブにも反映する。
// key が null なのは、localStorage 全体が消されたとき（localStorage.clear()）
window.addEventListener("storage", (event) => {
  if (event.key !== STORAGE_KEY && event.key !== null) {
    return;
  }
  const token = event.key === null ? null : event.newValue;
  if (token === snapshot.token) {
    return;
  }
  update({
    ...snapshot,
    token,
    serverRequiresLogin: snapshot.serverRequiresLogin || token === null,
  });
});
