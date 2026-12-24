/**
 * IME（日本語などの変換）に使われた keydown かを見分ける（本家 PR #544 の積み直し）
 *
 * 注意: Mac の Safari では、変換を確定する Enter の keydown が compositionend より後に届き、
 *       isComposing が false になる。keyCode は 229 のままなので、両方を見る。
 */

/** IME が処理しているキー入力の keydown で、ブラウザが返す keyCode */
const IME_PROCESSING_KEY_CODE = 229;

/**
 * 日本語などの変換に使われた keydown か
 * @param event - keydown のイベント（React では e.nativeEvent を渡す）
 * @returns 変換中か、変換を確定するキー入力なら true
 */
export function isImeKeyDown(
  event: Pick<KeyboardEvent, "isComposing" | "keyCode">
): boolean {
  return event.isComposing || event.keyCode === IME_PROCESSING_KEY_CODE;
}
