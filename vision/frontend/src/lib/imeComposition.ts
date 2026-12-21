/**
 * IME 変換中かどうかを判定する。
 *
 * Mac の Safari では、変換を確定する Enter の keydown が compositionend の
 * 後に届き、そのとき isComposing が false になることがある。その場合でも
 * keyCode は 229（IME 処理中）になるため、合わせて確認する。
 */
export interface ImeKeyboardEventLike {
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
  };
}

export function isImeComposing(event: ImeKeyboardEventLike): boolean {
  return Boolean(
    event.isComposing ||
      event.nativeEvent?.isComposing ||
      event.keyCode === 229 ||
      event.nativeEvent?.keyCode === 229
  );
}
