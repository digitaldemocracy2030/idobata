import { useEffect, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { apiClient } from "../services/api/apiClient";

export function useLike(targetType: string, targetId: string) {
  const [isLiked, setIsLiked] = useState(false);
  const [likeCount, setLikeCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 直前の付け外しが失敗したか（参加者に知らせるため、読み込みの失敗と分ける） */
  const [hasToggleFailed, setHasToggleFailed] = useState(false);
  const { user } = useAuth();

  useEffect(() => {
    const fetchLikeStatus = async () => {
      if (!targetId) return;

      setIsLoading(true);
      const result = await apiClient.getLikeStatus(
        targetType,
        targetId,
        user.id
      );

      if (result.isErr()) {
        console.error("Failed to fetch like status:", result.error);
        setError("Failed to fetch like status");
        setIsLoading(false);
        return;
      }

      setIsLiked(result.value.liked);
      setLikeCount(result.value.count);
      setIsLoading(false);
      setError(null);
    };

    fetchLikeStatus();
  }, [targetType, targetId, user.id]);

  const toggleLike = async () => {
    setIsLoading(true);
    setHasToggleFailed(false);
    const result = await apiClient.toggleLike(targetType, targetId, user.id);

    if (result.isErr()) {
      console.error("Failed to toggle like:", result.error);
      // サーバーが処理した後に応答だけが失われた場合があるので、今の状態を読み直して画面を合わせる。
      // 読み直した状態が押す前と逆になっていれば、付け外しは届いているので、失敗として知らせない
      const status = await apiClient.getLikeStatus(
        targetType,
        targetId,
        user.id
      );
      if (status.isOk()) {
        setIsLiked(status.value.liked);
        setLikeCount(status.value.count);
      }
      const wasApplied = status.isOk() && status.value.liked !== isLiked;
      setError(wasApplied ? null : "Failed to toggle like");
      setHasToggleFailed(!wasApplied);
      setIsLoading(false);
      return;
    }

    setIsLiked(result.value.liked);
    setLikeCount(result.value.count);
    setIsLoading(false);
    setError(null);
  };

  return { isLiked, likeCount, isLoading, error, hasToggleFailed, toggleLike };
}
