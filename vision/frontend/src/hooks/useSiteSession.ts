/**
 * 利用者画面のログイン状態を React コンポーネントから読むフック
 *
 * 目的: siteTokenStore の状態（トークンと、サーバーがログインを求めたかどうか）を購読し、
 *       変化したときに再描画する。
 */
import { useSyncExternalStore } from "react";
import {
  type SiteSessionSnapshot,
  siteTokenStore,
} from "../services/auth/siteTokenStore";

export const useSiteSession = (): SiteSessionSnapshot =>
  useSyncExternalStore(siteTokenStore.subscribe, siteTokenStore.getSnapshot);
