/**
 * 利用者画面のログイン必須ゲート
 *
 * 目的: サイト設定でログイン必須が ON のとき、ログインするまで利用者画面の中身（children）を出さず、
 *       ログイン画面を表示する。URL は変えないため、ログインに成功すると開こうとしたページがそのまま表示される。
 * 判定:
 *   - サイト設定の読み込み中は、中身を表示する。ログイン不要のサイト（既定）の表示を遅らせないため。
 *     ログイン必須のサイトでは、中身の API が 401 を返した時点か、設定を読み終えた時点でログイン画面に切り替わる
 *   - ログインしていない、かつ「サイト設定がログイン必須」か「API が 401 を返した」なら、ログイン画面を表示する
 *   - それ以外は中身を表示する
 * 注意: 本当の保護はバックエンド（middleware/siteLoginGuard.ts）が行う。このゲートは画面の出し分けだけを担う。
 *       参加者のプロフィールを取得する AuthProvider は 401 になるため、このゲートの内側に置くこと。
 */
import type React from "react";
import { useSiteConfig } from "../../contexts/SiteConfigContext";
import { useSiteSession } from "../../hooks/useSiteSession";
import SiteLoginForm from "./SiteLoginForm";

const SiteLoginGate: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { siteConfig } = useSiteConfig();
  const { token, serverRequiresLogin } = useSiteSession();

  const requiresLogin =
    siteConfig?.requireLogin === true || serverRequiresLogin;
  if (token === null && requiresLogin) {
    return <SiteLoginForm />;
  }

  return <>{children}</>;
};

export default SiteLoginGate;
