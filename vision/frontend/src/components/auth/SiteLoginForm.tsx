/**
 * 利用者画面のログインフォーム
 *
 * 目的: ログイン必須の利用者画面に、共有アカウントのメールアドレスとパスワードでログインする。
 *       成功したらトークンを siteTokenStore に保存する（SiteLoginGate が中身の表示に切り替える）。
 * 注意:
 *   - 送信は form の submit で行う。Enter キーの keydown を自前で扱わないため、
 *     IME の変換確定の Enter で送信されることはない（ブラウザは変換中に暗黙の送信をしない）
 *   - 失敗の理由は、認証の失敗（401）・回数制限（429）・それ以外で出し分ける
 *   - ブラウザがサイトデータの保存をブロックしていると、トークンを保存できずログイン状態にならない。
 *     その場合は理由を表示する（siteTokenStore の storageUnavailable）
 */
import type React from "react";
import { useState } from "react";
import { useSiteConfig } from "../../contexts/SiteConfigContext";
import { useSiteSession } from "../../hooks/useSiteSession";
import { apiClient } from "../../services/api/apiClient";
import type { ApiError } from "../../services/api/apiError";
import { siteTokenStore } from "../../services/auth/siteTokenStore";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

/** HTTP ステータス 401（認証の失敗） */
const HTTP_UNAUTHORIZED = 401;
/** HTTP ステータス 429（ログインの回数制限） */
const HTTP_TOO_MANY_REQUESTS = 429;

/** ログインに失敗したときに表示する文言を返す */
const loginErrorMessage = (error: ApiError): string => {
  switch (error.statusCode) {
    case HTTP_UNAUTHORIZED:
      return "メールアドレスまたはパスワードが正しくありません";
    case HTTP_TOO_MANY_REQUESTS:
      return "ログインの試行回数が上限に達しました。しばらく時間をおいてからお試しください";
    default:
      return "ログインできませんでした。時間をおいてからもう一度お試しください";
  }
};

const SiteLoginForm: React.FC = () => {
  const { siteConfig } = useSiteConfig();
  const { storageUnavailable } = useSiteSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);

    const result = await apiClient.loginToSite(email, password);
    result.match(
      ({ token }) => siteTokenStore.saveToken(token),
      (error) => setErrorMessage(loginErrorMessage(error))
    );
    setSubmitting(false);
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-white px-6">
      <div className="w-full max-w-md space-y-6">
        <div className="space-y-2 text-center">
          {siteConfig?.title && (
            <p className="text-lg font-bold text-[#27272A]">
              {siteConfig.title}
            </p>
          )}
          <h1 className="text-2xl font-bold text-[#27272A]">ログイン</h1>
          <p className="text-sm text-muted-foreground">
            このサイトを利用するには、配布されたメールアドレスとパスワードでログインしてください
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            type="email"
            label="メールアドレス"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={submitting}
            required
          />
          <Input
            type="password"
            label="パスワード"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={submitting}
            required
          />
          {errorMessage && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage}
            </p>
          )}
          {storageUnavailable && (
            <p role="alert" className="text-sm text-destructive">
              ブラウザの設定でサイトデータの保存が無効になっているため、ログインできません。このサイトのデータの保存を許可してから、もう一度お試しください
            </p>
          )}
          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? "ログイン中…" : "ログイン"}
          </Button>
        </form>
      </div>
    </main>
  );
};

export default SiteLoginForm;
