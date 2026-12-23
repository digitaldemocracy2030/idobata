/**
 * テーマ一覧ページ
 *
 * テーマの一覧と、インポート・エクスポート・新規作成の入口を置く。
 * 「新規テーマ作成」は、タイトルを入力するダイアログを開く。管理者がタイトルを確定したときだけ
 * 下書きのテーマを作り、その編集画面の設定タブを開く（issue #241）。
 * 何もせず閉じたときはテーマを作らない（空のテーマを残さないため）。説明などの設定は編集画面で行う。
 */
import React from "react";
import { useEffect, useState } from "react";
import type { FC } from "react";
import { useNavigate } from "react-router-dom";
import ThemeCreateDialog from "../components/theme/ThemeCreateDialog";
import ThemeExportDialog from "../components/theme/ThemeExportDialog";
import ThemeImportDialog from "../components/theme/ThemeImportDialog";
import ThemeTable from "../components/theme/ThemeTable";
import { Button } from "../components/ui/button";
import { apiClient } from "../services/api/apiClient";
import { ApiErrorType } from "../services/api/apiError";
import type { Theme, ThemeImportStats } from "../services/api/types";

const ThemeList: FC = () => {
  const navigate = useNavigate();
  const [themes, setThemes] = useState<Theme[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // インポートダイアログの状態
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [importLoading, setImportLoading] = useState(false);
  const [importStats, setImportStats] = useState<ThemeImportStats | null>(null);

  // エクスポートダイアログの状態
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [exportTargetId, setExportTargetId] = useState<string | null>(null);
  const [exportLoading, setExportLoading] = useState(false);

  // 新規作成のダイアログの状態
  const [showCreateDialog, setShowCreateDialog] = useState(false);

  /** 作ったテーマの編集画面の設定タブを開く */
  const handleThemeCreated = (theme: Theme) => {
    navigate(`/themes/${theme._id}?tab=settings`);
  };

  const fetchThemes = async () => {
    setLoading(true);

    const result = await apiClient.getAllThemes();

    result.match(
      (data) => {
        setThemes(data);
        setError(null);
      },
      (fetchError) => {
        console.error("Failed to fetch themes:", fetchError);
        setError("テーマの取得に失敗しました。");
      }
    );

    setLoading(false);
  };

  useEffect(() => {
    fetchThemes();
  }, []);

  const handleDelete = async (id: string) => {
    if (!confirm("本当に削除しますか？")) {
      return;
    }

    const result = await apiClient.deleteTheme(id);

    result.match(
      () => {
        fetchThemes();
      },
      (deleteError) => {
        console.error("Failed to delete theme:", deleteError);
        alert("テーマの削除に失敗しました。");
      }
    );
  };

  const handleExport = (id: string) => {
    setExportTargetId(id);
    setShowExportDialog(true);
  };

  const handleExportConfirm = async (includeLikes: boolean) => {
    if (!exportTargetId) return;
    setExportLoading(true);
    try {
      const result = await apiClient.exportTheme(exportTargetId, includeLikes);
      result.match(
        () => {
          // ダウンロードは apiClient 内部でトリガー済み
          setShowExportDialog(false);
          setExportTargetId(null);
        },
        (exportError) => {
          console.error("Failed to export theme:", exportError);
          // 拒否された場合は、バックエンドが返した理由を表示する
          alert(
            exportError.type === ApiErrorType.FORBIDDEN
              ? `テーマのエクスポートに失敗しました。${exportError.message}`
              : "テーマのエクスポートに失敗しました。"
          );
        }
      );
    } finally {
      setExportLoading(false);
    }
  };

  const handleCloseExportDialog = () => {
    setShowExportDialog(false);
    setExportTargetId(null);
  };

  const handleImport = async (exportData: unknown) => {
    setImportLoading(true);
    try {
      const result = await apiClient.importTheme(exportData);
      result.match(
        (stats) => {
          setImportStats(stats);
          // インポート成功後にテーマ一覧を更新
          fetchThemes();
        },
        (importError) => {
          console.error("Failed to import theme:", importError);
          alert("テーマのインポートに失敗しました。");
        }
      );
    } finally {
      setImportLoading(false);
    }
  };

  const handleCloseImportDialog = () => {
    setShowImportDialog(false);
    setImportStats(null);
  };

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">テーマ一覧</h1>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setShowImportDialog(true)}>
            テーマをインポート
          </Button>
          <Button onClick={() => setShowCreateDialog(true)}>
            新規テーマ作成
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="text-center py-4">読み込み中...</div>
      ) : error ? (
        <div className="bg-red-100 text-red-700 p-4 rounded mb-4">{error}</div>
      ) : (
        <ThemeTable
          themes={themes}
          onDelete={handleDelete}
          onExport={handleExport}
        />
      )}

      <ThemeCreateDialog
        open={showCreateDialog}
        onCreated={handleThemeCreated}
        onClose={() => setShowCreateDialog(false)}
      />

      <ThemeImportDialog
        open={showImportDialog}
        onImport={handleImport}
        onClose={handleCloseImportDialog}
        isLoading={importLoading}
        importStats={importStats}
      />

      <ThemeExportDialog
        open={showExportDialog}
        onExport={handleExportConfirm}
        onClose={handleCloseExportDialog}
        isLoading={exportLoading}
      />
    </div>
  );
};

export default ThemeList;
