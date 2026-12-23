/**
 * テーマの新規作成で、タイトルを入力するダイアログ（issue #241）
 *
 * 流れ: 管理者がタイトルを入力し、「作成」（またはタイトル欄で Enter）を押すと、そのタイトルで draft のテーマを作る。
 *       作れたら onCreated に作ったテーマを渡す。説明などの設定は、作ったテーマの編集画面で行う。
 * 目的: 確定するまでテーマを作らない。「新規テーマ作成」を押して何もせず戻ったときに、空のテーマを残さないため。
 * 注意: - タイトルは前後の空白を除いて送る。空白だけのあいだは「作成」を押せない
 *       - 作れなかったときは理由をダイアログに表示し、入力を残す（同じタイトルのテーマがあるときなど、直して作り直せるように）。
 *         タイトルを直し始めたら理由は消す
 *       - 作成中は閉じられない（閉じた後に作成が終わって画面が移るのを防ぐため）
 *       - Enter での作成はフォームの送信で行う。IME の変換確定の Enter ではブラウザがフォームを送信しないため、
 *         onKeyDown での判定（isComposing の確認）は要らない
 */
import { useId, useState } from "react";
import type { FC, FormEvent } from "react";
import { apiClient } from "../../services/api/apiClient";
import type { Theme } from "../../services/api/types";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

interface ThemeCreateDialogProps {
  open: boolean;
  /** テーマを作れたときに、作ったテーマを渡して呼ぶ */
  onCreated: (theme: Theme) => void;
  /** 作らずに閉じるときに呼ぶ */
  onClose: () => void;
}

const ThemeCreateDialog: FC<ThemeCreateDialogProps> = ({
  open,
  onCreated,
  onClose,
}) => {
  const titleInputId = useId();
  const [title, setTitle] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedTitle = title.trim();

  /** 閉じるときは入力と理由を消し、次に開いたときに前の内容が残らないようにする */
  const close = () => {
    setTitle("");
    setError(null);
    onClose();
  };

  /** 作成中は、Escape・外側のクリック・閉じるボタンで閉じない */
  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen && !isCreating) close();
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (trimmedTitle === "" || isCreating) return;

    setIsCreating(true);
    setError(null);
    const result = await apiClient.createTheme({ title: trimmedTitle });
    result.match(
      (theme) => {
        setTitle("");
        setIsCreating(false);
        onCreated(theme);
      },
      (createError) => {
        console.error("Failed to create theme:", createError);
        setError(createError.message);
        setIsCreating(false);
      }
    );
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="w-full max-w-md">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>新規テーマ作成</DialogTitle>
            <DialogDescription>
              テーマのタイトルを入力してください。説明などの設定は、作成後の編集画面で行います。
            </DialogDescription>
          </DialogHeader>

          <div className="my-4 space-y-2">
            <Label htmlFor={titleInputId}>タイトル</Label>
            <Input
              id={titleInputId}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                // 前のタイトルについての理由は、タイトルを直し始めたら消す
                setError(null);
              }}
              placeholder="例: 在宅勤務の制度の見直し"
              disabled={isCreating}
              autoFocus
            />
            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={isCreating}
            >
              キャンセル
            </Button>
            <Button type="submit" disabled={trimmedTitle === "" || isCreating}>
              {isCreating ? "作成中..." : "作成"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default ThemeCreateDialog;
