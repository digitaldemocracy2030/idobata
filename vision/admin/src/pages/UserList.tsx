/**
 * 管理者ユーザー一覧ページ
 *
 * 目的: admin 権限の管理者が、管理者ユーザー（admin / editor）の一覧を見て、
 *       編集画面・追加画面へ移ったり、ユーザーを削除したりできるようにする。
 *
 * 動作:
 * - 表示時に apiClient.getUsers で一覧を取得する
 * - 削除ボタンを押すと確認ダイアログを出し、「削除する」を押したときだけ apiClient.deleteUser を呼ぶ
 * - 削除に成功したら一覧から取り除き、成功メッセージを表示する
 * - API のエラー（自分自身・最後の admin の削除拒否、権限不足など）は API が返したメッセージを表示する
 *
 * 注意: 画面へのアクセス制限は App.tsx のルートで ProtectedRoute（requireAdmin）が行う。
 *       削除の可否（自分自身・最後の admin）は API が判定するため、画面では削除ボタンを隠さない。
 */
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { roleLabel } from "../lib/adminUserRole";
import { apiClient } from "../services/api/apiClient";
import type { AdminUserListItem } from "../services/api/types";

/** 日時を日本時間の表示形式にする。未ログイン（null）はその旨を返す */
const formatDateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })
    : "未ログイン";

const UserList: React.FC = () => {
  const [users, setUsers] = useState<AdminUserListItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  /** 削除の確認ダイアログで対象にしているユーザー。null ならダイアログは閉じている */
  const [deleteTarget, setDeleteTarget] = useState<AdminUserListItem | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    const fetchUsers = async () => {
      const result = await apiClient.getUsers();
      if (result.isOk()) {
        setUsers(result.value.users);
      } else {
        setError(
          result.error.message || "ユーザー一覧の取得中にエラーが発生しました"
        );
      }
      setIsLoading(false);
    };
    void fetchUsers();
  }, []);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;

    setError("");
    setSuccessMessage("");
    setIsDeleting(true);
    try {
      const result = await apiClient.deleteUser(deleteTarget.id);
      if (result.isOk()) {
        setUsers((current) =>
          current.filter((user) => user.id !== deleteTarget.id)
        );
        setSuccessMessage(`${deleteTarget.name} さんを削除しました`);
      } else {
        setError(
          result.error.message || "ユーザーの削除中にエラーが発生しました"
        );
      }
    } finally {
      setIsDeleting(false);
      setDeleteTarget(null);
    }
  };

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">ユーザー管理</h1>
        <Button asChild>
          <Link to="/users/new">ユーザーを追加</Link>
        </Button>
      </div>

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

      {isLoading ? (
        <div className="text-center py-4">読み込み中...</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full bg-background border border-border">
            <thead>
              <tr className="bg-muted">
                <th className="py-2 px-4 border-b text-left">名前</th>
                <th className="py-2 px-4 border-b text-left">メールアドレス</th>
                <th className="py-2 px-4 border-b text-left">役割</th>
                <th className="py-2 px-4 border-b text-left">最終ログイン</th>
                <th className="py-2 px-4 border-b text-center">操作</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="hover:bg-muted/50">
                  <td className="py-2 px-4 border-b">{user.name}</td>
                  <td className="py-2 px-4 border-b">{user.email}</td>
                  <td className="py-2 px-4 border-b">{roleLabel(user.role)}</td>
                  <td className="py-2 px-4 border-b">
                    {formatDateTime(user.lastLogin)}
                  </td>
                  <td className="py-2 px-4 border-b">
                    <div className="flex justify-center gap-2">
                      <Button variant="secondary" asChild>
                        <Link to={`/users/${user.id}/edit`}>編集</Link>
                      </Button>
                      <Button
                        variant="destructive"
                        onClick={() => setDeleteTarget(user)}
                      >
                        削除
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          // 削除中に閉じると、結果を待たずに対象が消えて表示が食い違うため、閉じさせない
          if (!open && !isDeleting) setDeleteTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>ユーザーを削除</DialogTitle>
            <DialogDescription>
              {deleteTarget?.name}（{deleteTarget?.email}
              ）を削除します。削除したユーザーはログインできなくなり、元に戻せません。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={isDeleting}
              onClick={() => setDeleteTarget(null)}
            >
              キャンセル
            </Button>
            <Button
              variant="destructive"
              disabled={isDeleting}
              onClick={() => void handleConfirmDelete()}
            >
              {isDeleting ? "削除中..." : "削除する"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default UserList;
