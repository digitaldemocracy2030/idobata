/**
 * 利用者画面のログアウトボタン
 *
 * 目的: ログイン必須の利用者画面にログインしているときだけ、ヘッダーにログアウトボタンを表示する。
 *       サイト設定の取得に失敗した場合も、ログイン中なら表示する。
 *       押すとトークンを消し。SiteLoginGate がログイン画面に切り替え、
 *       socketClient がリアルタイム通信を切断する。
 * 注意: 共有アカウントを複数人が同じ端末で使う場合に、次の人へ引き継ぐ前にログアウトできるようにするためのもの。
 *       見た目はヘッダーのナビゲーション項目（PC 用・スマホ用）に合わせる。
 */
import { LogOut } from "lucide-react";
import type React from "react";
import { useSiteConfig } from "../../contexts/SiteConfigContext";
import { useSiteSession } from "../../hooks/useSiteSession";
import { siteTokenStore } from "../../services/auth/siteTokenStore";

/** ヘッダーのどちらのナビゲーションに置くか */
type SiteLogoutButtonVariant = "desktop" | "mobile";

const VARIANT_CLASS_NAMES: Record<
  SiteLogoutButtonVariant,
  { button: string; icon: string; label: string }
> = {
  desktop: {
    button: "flex flex-col items-center gap-1 group w-[58px]",
    icon: "w-5 h-5 text-[#60A5FA] stroke-[1.67]",
    label: "text-[10px] font-bold tracking-wider text-[#27272A]",
  },
  mobile: {
    button:
      "flex items-center gap-3 text-base font-bold tracking-[0.025em] text-[#27272A] hover:text-[#2D80FF] leading-8",
    icon: "w-8 h-8 stroke-2 text-[#60A5FA]",
    label: "",
  },
};

const SiteLogoutButton: React.FC<{ variant?: SiteLogoutButtonVariant }> = ({
  variant = "desktop",
}) => {
  const { siteConfig, error } = useSiteConfig();
  const { token, serverRequiresLogin } = useSiteSession();

  // 「ログイン不要」と確かめられたときだけボタンを隠す。サイト設定の取得に失敗した場合は
  // ログイン必須かどうか分からないため、ログイン中なら共有端末でログアウトできるようボタンを残す。
  // 画面を開いた後でログイン必須になった場合は、読み込み済みの設定が古いので、serverRequiresLogin も見る
  const confirmedPublic =
    error === null && siteConfig?.requireLogin !== true && !serverRequiresLogin;
  if (token === null || confirmedPublic) {
    return null;
  }

  const classNames = VARIANT_CLASS_NAMES[variant];
  return (
    <button
      type="button"
      onClick={siteTokenStore.logout}
      className={classNames.button}
    >
      <LogOut className={classNames.icon} aria-hidden="true" />
      <span className={classNames.label}>ログアウト</span>
    </button>
  );
};

export default SiteLogoutButton;
