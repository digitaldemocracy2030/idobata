/**
 * 管理者ユーザー編集ページ
 *
 * 目的: admin 権限の管理者が、管理者ユーザーの名前・メールアドレス・役割・パスワードを変更できるようにする。
 *
 * 動作:
 * - 表示時に apiClient.getUsers で一覧を取得し、URL の id のユーザーを初期値にする
 *   （個別取得の API はないため。一覧にいなければ「ユーザーが見つかりません」を表示する）
 * - パスワード欄は空のまま保存すると変更しない（API にパスワードを送らない）
 * - 保存に成功したら成功メッセージを表示し、パスワード欄を空に戻す
 * - 失敗したら API が返したメッセージ（メールアドレスの重複・自分自身や最後の admin の降格拒否など）を表示する
 *
 * 注意: 画面へのアクセス制限は App.tsx のルートで ProtectedRoute（requireAdmin）が行う。
 *       API（PUT /auth/users/:id）も admin 以外には 403 を返す。
 */
import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { ROLE_OPTIONS, type Role, isRole } from "../lib/adminUserRole";
import { apiClient } from "../services/api/apiClient";
import type { UpdateUserPayload } from "../services/api/types";

/** 編集対象のユーザーの読み込み状態 */
type LoadState =
  | { kind: "loading" }
  | { kind: "loaded" }
  | { kind: "notFound" }
  | { kind: "failed"; message: string };

const UserEdit: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [loadState, setLoadState] = useState<LoadState>({ kind: "loading" });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("editor");
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    // URL の id だけが変わった場合（戻る・進む等）も前のユーザーの入力が残らないよう、フォームを初期状態に戻す
    setLoadState({ kind: "loading" });
    setPassword("");
    setError("");
    setSuccessMessage("");

    // 前の id の読み込みが後から終わっても、今の id の値を上書きしないようにする
    let isCurrent = true;

    const fetchUser = async () => {
      const result = await apiClient.getUsers();
      if (!isCurrent) return;
      if (!result.isOk()) {
        setLoadState({
          kind: "failed",
          message:
            result.error.message ||
            "ユーザー情報の取得中にエラーが発生しました",
        });
        return;
      }

      const user = result.value.users.find((candidate) => candidate.id === id);
      if (!user) {
        setLoadState({ kind: "notFound" });
        return;
      }

      setName(user.name);
      setEmail(user.email);
      // API が想定外の役割を返した場合は、黙って別の役割に置き換えず読み込み失敗として扱う
      if (!isRole(user.role)) {
        setLoadState({
          kind: "failed",
          message: `想定外の役割です: ${user.role}`,
        });
        return;
      }
      setRole(user.role);
      setLoadState({ kind: "loaded" });
    };
    void fetchUser();

    return () => {
      isCurrent = false;
    };
  }, [id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMessage("");

    if (!id) return;
    if (!name) {
      setError("名前を入力してください");
      return;
    }
    if (!email) {
      setError("メールアドレスを入力してください");
      return;
    }

    setError("");
    setIsSubmitting(true);

    // パスワード欄が空なら、パスワードは変更しない（API に送らない）
    const payload: UpdateUserPayload = password
      ? { name, email, role, password }
      : { name, email, role };

    try {
      const result = await apiClient.updateUser(id, payload);
      if (result.isOk()) {
        setSuccessMessage(`${result.value.user.name} さんの情報を更新しました`);
        setPassword("");
      } else {
        setError(
          result.error.message || "ユーザーの更新中にエラーが発生しました"
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const backLink = (
    <Link to="/users" className="text-primary hover:underline">
      ユーザー一覧へ戻る
    </Link>
  );

  if (loadState.kind === "loading") {
    return <div className="text-center py-4">読み込み中...</div>;
  }
  if (loadState.kind === "notFound" || loadState.kind === "failed") {
    return (
      <div className="max-w-md space-y-4">
        <Alert variant="destructive">
          <AlertDescription>
            {loadState.kind === "notFound"
              ? "ユーザーが見つかりません"
              : loadState.message}
          </AlertDescription>
        </Alert>
        {backLink}
      </div>
    );
  }

  return (
    <div className="max-w-md">
      <h1 className="text-2xl font-bold mb-6">ユーザー編集</h1>

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {successMessage && (
        <Alert className="mb-4">
          <AlertDescription>{successMessage}</AlertDescription>
        </Alert>
      )}

      <form onSubmit={handleSubmit} className="mb-6">
        <fieldset disabled={isSubmitting} className="space-y-4">
          <div>
            <Label
              htmlFor="name"
              className="block text-foreground font-medium mb-2"
            >
              名前
              <span className="text-destructive ml-1">*</span>
            </Label>
            <Input
              id="name"
              name="name"
              type="text"
              value={name}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setName(e.target.value)
              }
            />
          </div>

          <div>
            <Label
              htmlFor="email"
              className="block text-foreground font-medium mb-2"
            >
              メールアドレス
              <span className="text-destructive ml-1">*</span>
            </Label>
            <Input
              id="email"
              name="email"
              type="email"
              value={email}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setEmail(e.target.value)
              }
            />
          </div>

          <div>
            <Label
              htmlFor="password"
              className="block text-foreground font-medium mb-2"
            >
              パスワード
            </Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              aria-describedby="password-hint"
              value={password}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setPassword(e.target.value)
              }
            />
            <p
              id="password-hint"
              className="text-sm text-muted-foreground mt-1"
            >
              空欄のままにすると、パスワードは変更しません
            </p>
          </div>

          <div>
            <Label
              htmlFor="role"
              className="block text-foreground font-medium mb-2"
            >
              役割
            </Label>
            <select
              id="role"
              name="role"
              value={role}
              onChange={(e) => {
                if (isRole(e.target.value)) setRole(e.target.value);
              }}
              className="w-full h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {ROLE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <Button type="submit">{isSubmitting ? "保存中..." : "保存"}</Button>
        </fieldset>
      </form>

      {backLink}
    </div>
  );
};

export default UserEdit;
