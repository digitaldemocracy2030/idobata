/**
 * v1.0 の「AI プロンプト」（Theme.customPrompt）を、チャットのステージの設定（pipelineConfig.chat.prompt）に移す
 *
 * 目的: v1.0 で書いたプロンプトを管理画面の「AIパイプライン」に出し、「デフォルトに戻す」で既定に戻せるようにする。
 * 背景: 管理画面は pipelineConfig だけを読み書きする。customPrompt が残っていると、チャットでは使われるのに
 *       画面には既定の文が出て、「デフォルトに戻す」を押しても customPrompt に戻ってしまう。
 * 仕様: - チャットのプロンプトが無い（空文字を含む）テーマは、customPrompt を pipelineConfig.chat.prompt に移す
 *       - チャットのプロンプトがあるテーマは、それを優先する。使われていなかった customPrompt は消す
 *       どちらも、チャットで使われるプロンプトは変わらない（resolveStageConfig の優先度と同じ）。
 */

/** customPrompt の移し先のステージ */
const CHAT_STAGE_ID = "chat";

/** customPrompt の移し先の欄 */
const CHAT_PROMPT_PATH = `pipelineConfig.${CHAT_STAGE_ID}.prompt`;

/** この処理が使う、テーマのコレクションの操作だけを表す型 */
interface UpdatableCollection {
  updateMany(
    filter: Record<string, unknown>,
    update: Record<string, unknown> | Record<string, unknown>[]
  ): Promise<{ modifiedCount: number }>;
}

/** 起動時の移行で変えたテーマの件数 */
export interface CustomPromptMigrationCounts {
  /** customPrompt を pipelineConfig に移したテーマ */
  moved: number;
  /** 使われていなかった customPrompt（空文字を含む）を消したテーマ */
  removed: number;
}

/**
 * DB にあるテーマの customPrompt を pipelineConfig に移す
 *
 * 注意: 移した customPrompt は消すので、2 回目からは何も変わらない。残しておくと、管理者が既定に戻した後の
 *       起動で、また移してしまう。値の移動と削除は 1 回の更新で行い、途中で止まっても片方だけにならない。
 * @param collection テーマのコレクション（`Theme.collection`）
 */
export const migrateLegacyCustomPrompt = async (
  collection: UpdatableCollection
): Promise<CustomPromptMigrationCounts> => {
  const moved = await collection.updateMany(
    {
      customPrompt: { $type: "string", $ne: "" },
      // null は、欄が無い場合にも一致する
      [CHAT_PROMPT_PATH]: { $in: [null, ""] },
    },
    [
      { $set: { [CHAT_PROMPT_PATH]: "$customPrompt" } },
      { $unset: "customPrompt" },
    ]
  );
  const removed = await collection.updateMany(
    { customPrompt: { $exists: true } },
    { $unset: { customPrompt: "" } }
  );
  return { moved: moved.modifiedCount, removed: removed.modifiedCount };
};

/**
 * 書き出したファイルの customPrompt を、pipelineConfig に入れた設定を返す（テーマの取り込みで使う）
 *
 * @param pipelineConfig ファイルのステージ別の設定（書き換えない）
 * @param customPrompt ファイルの customPrompt。無ければ設定をそのまま返す
 */
export const mergeLegacyCustomPrompt = (
  pipelineConfig: Record<string, { model?: string; prompt?: string }>,
  customPrompt: string | null | undefined
): Record<string, { model?: string; prompt?: string }> => {
  const chatConfig = pipelineConfig[CHAT_STAGE_ID];
  if (!customPrompt || chatConfig?.prompt) {
    return pipelineConfig;
  }
  return {
    ...pipelineConfig,
    [CHAT_STAGE_ID]: { ...chatConfig, prompt: customPrompt },
  };
};
