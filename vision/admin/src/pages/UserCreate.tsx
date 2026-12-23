/**
 * 管理者ユーザー追加ページ
 *
 * 目的: admin 権限の管理者が、ほかの管理者ユーザー（admin / editor）を
 *       管理画面から追加できるようにする。
 *
 * 動作:
 * - 名前・メールアドレス・パスワード・役割を入力して apiClient.createUser を呼ぶ
 * - 成功したら成功メッセージを表示し、続けて追加できるよう入力欄を空に戻す
 * - 失敗したら API が返したメッセージを表示する
 *
 * 注意: 画面へのアクセス制限は App.tsx のルートで ProtectedRoute（requireAdmin）が行う。
 *       API（POST /auth/users）も admin 以外には 403 を返す。
 */
import React, { useState } from "react";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { ROLE_OPTIONS, type Role, isRole } from "../lib/adminUserRole";
import { apiClient } from "../services/api/apiClient";

/** 役割の初期値。API で role を省いたときの既定値と同じ editor にする */
const DEFAULT_ROLE: Role = "editor";

const UserCreate: React.FC = () => {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>(DEFAULT_ROLE);
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMessage("");

    if (!name) {
      setError("名前を入力してください");
      return;
    }
    if (!email) {
      setError("メールアドレスを入力してください");
      return;
    }
    if (!password) {
      setError("パスワードを入力してください");
      return;
    }

    setError("");
    setIsSubmitting(true);

    try {
      const result = await apiClient.createUser({
        name,
        email,
        password,
        role,
      });

      if (result.isOk()) {
        setSuccessMessage(`${result.value.user.name} さんを追加しました`);
        // 続けて別のユーザーを追加できるよう入力欄を初期状態に戻す
        setName("");
        setEmail("");
        setPassword("");
        setRole(DEFAULT_ROLE);
      } else {
        setError(
          result.error.message || "ユーザーの追加中にエラーが発生しました"
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-md">
      <h1 className="text-2xl font-bold mb-6">ユーザー追加</h1>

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

      <form onSubmit={handleSubmit}>
        {/* 送信中に次のユーザーを入力すると、成功時のリセットで消えてしまうため、送信中は操作できなくする */}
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
              <span className="text-destructive ml-1">*</span>
            </Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setPassword(e.target.value)
              }
            />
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

          <Button type="submit">
            {isSubmitting ? "追加中..." : "ユーザーを追加"}
          </Button>
        </fieldset>
      </form>
    </div>
  );
};

export default UserCreate;
