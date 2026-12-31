import React from "react";
import type { FC } from "react";
import { Link } from "react-router-dom";
import type { Theme } from "../../services/api/types";
import { Button } from "../ui/button";

interface ThemeTableProps {
  themes: Theme[];
  onDelete: (id: string) => void;
  onExport: (id: string) => void;
}

const ThemeTable: FC<ThemeTableProps> = ({ themes, onDelete, onExport }) => {
  const formatDate = (dateString?: string) => {
    if (!dateString) return "N/A";
    return new Date(dateString).toLocaleString("ja-JP");
  };

  // 環境変数からテーマ削除機能の有効/無効を取得
  // VITE_で始まる環境変数はクライアントサイドで利用可能
  const allowDeleteTheme = import.meta.env.VITE_ALLOW_DELETE_THEME === "true";

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full bg-background border border-border">
        <thead>
          <tr className="bg-muted">
            <th className="py-2 px-4 border-b text-left">タイトル</th>
            <th className="py-2 px-4 border-b text-left">ステータス</th>
            <th className="py-2 px-4 border-b text-left">作成日時</th>
            <th className="py-2 px-4 border-b text-center">アクション</th>
          </tr>
        </thead>
        <tbody>
          {themes.length === 0 ? (
            <tr>
              <td
                colSpan={4}
                className="py-4 text-center text-muted-foreground"
              >
                テーマがありません
              </td>
            </tr>
          ) : (
            themes.map((theme) => (
              <tr key={theme._id} className="hover:bg-muted/50">
                <td className="py-2 px-4 border-b">
                  {theme.title}
                  {(theme.pendingOpinionCount ?? 0) > 0 && (
                    <Link
                      to={`/themes/${theme._id}?tab=all-opinions`}
                      className="ml-2 inline-block whitespace-nowrap rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 underline"
                      aria-label={`「${theme.title}」の確認待ちの意見 ${theme.pendingOpinionCount} 件を確かめる`}
                    >
                      確認待ち {theme.pendingOpinionCount} 件
                    </Link>
                  )}
                </td>
                <td className="py-2 px-4 border-b">
                  <span
                    className={`inline-block px-2 py-1 rounded-full text-sm ${
                      theme.status === "active"
                        ? "bg-success/20 text-success"
                        : theme.status === "closed"
                          ? "bg-destructive/20 text-destructive"
                          : "bg-muted/50 text-muted-foreground"
                    }`}
                  >
                    {theme.status === "active"
                      ? "公開中"
                      : theme.status === "closed"
                        ? "終了"
                        : theme.status === "archived"
                          ? "アーカイブ"
                          : "下書き"}
                  </span>
                </td>
                <td className="py-2 px-4 border-b">
                  {formatDate(theme.createdAt)}
                </td>
                <td className="py-2 px-4 border-b flex justify-center space-x-2">
                  <Link to={`/themes/${theme._id}`}>
                    <Button variant="secondary">編集</Button>
                  </Link>
                  <Button variant="outline" onClick={() => onExport(theme._id)}>
                    エクスポート
                  </Button>
                  {allowDeleteTheme && (
                    <Button
                      variant="destructive"
                      onClick={() => onDelete(theme._id)}
                    >
                      削除
                    </Button>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
};

export default ThemeTable;
