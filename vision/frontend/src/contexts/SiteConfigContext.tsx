import React, { createContext, useContext, useEffect, useState } from "react";
import { apiClient } from "../services/api/apiClient";

/** API取得失敗時に使用するデフォルトのサイト名 */
export const DEFAULT_TITLE = "いどばたビジョン";

/**
 * API取得失敗時に使用するデフォルトの説明
 * 注意: 誰が何のために開いた会かは分からないので、結果の使い道（政策に反映するなど）を約束する文を書かない。
 *       バックエンドの services/siteConfigService.ts の初期値と揃える。
 */
const DEFAULT_ABOUT_MESSAGE =
  "# このサイトについて\n\nAIと対話しながら意見を書き、集まった意見をみんなで読むためのサイトです。";

interface SiteConfig {
  _id: string;
  title: string;
  aboutMessage: string;
  /** 利用者画面の利用にログインを必須にするかどうか（管理画面のサイト設定で切り替える） */
  requireLogin: boolean;
}

interface SiteConfigContextType {
  siteConfig: SiteConfig | null;
  loading: boolean;
  error: string | null;
}

const SiteConfigContext = createContext<SiteConfigContextType>({
  siteConfig: null,
  loading: true,
  error: null,
});

export const useSiteConfig = () => useContext(SiteConfigContext);

export const SiteConfigProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [siteConfig, setSiteConfig] = useState<SiteConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // API取得完了前のフォールバックとしてデフォルトタイトルを先行設定する
    document.title = DEFAULT_TITLE;

    const fetchSiteConfig = async () => {
      const result = await apiClient.getSiteConfig();

      result.match(
        (data) => {
          setSiteConfig(data);
          document.title = data.title;
          setError(null);
        },
        (error) => {
          console.error("Failed to fetch site config:", error);
          setError("サイト設定の取得に失敗しました");
          document.title = DEFAULT_TITLE;
          setSiteConfig({
            _id: "default",
            title: DEFAULT_TITLE,
            // 取得に失敗した場合はログイン不要として表示を続ける。ログイン必須だった場合は、
            // 中身の API が 401 を返した時点で SiteLoginGate がログイン画面に切り替える
            requireLogin: false,
            aboutMessage: DEFAULT_ABOUT_MESSAGE,
          });
        }
      );

      setLoading(false);
    };

    fetchSiteConfig();
  }, []);

  return (
    <SiteConfigContext.Provider value={{ siteConfig, loading, error }}>
      {children}
    </SiteConfigContext.Provider>
  );
};
