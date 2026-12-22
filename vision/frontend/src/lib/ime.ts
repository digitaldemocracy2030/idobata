// IME が処理しているキー入力の keydown で、ブラウザが返す keyCode
const IME_PROCESSING_KEY_CODE = 229;

/**
 * 日本語などの変換に使われた keydown か。
 * Mac の Safari では、変換を確定する Enter の keydown が compositionend より後に届き、
 * isComposing が false になる。keyCode は 229 のままなので、両方を見る
 */
export function isImeKeyDown(
  event: Pick<KeyboardEvent, "isComposing" | "keyCode">
): boolean {
  return event.isComposing || event.keyCode === IME_PROCESSING_KEY_CODE;
}
