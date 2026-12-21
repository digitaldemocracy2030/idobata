// 課題・解決策の出どころ（sourceOriginId）はチャットのスレッド ID。
// スレッド ID が分かると、そのスレッドを持つ参加者を辿れるので、API の応答と socket のイベントには出さない。
export function withoutSourceOrigin(item) {
  const { sourceOriginId: _sourceOriginId, ...rest } = item;
  return rest;
}

// mongoose の toJSON の transform（戻り値が JSON になる）
export function hideSourceOrigin(_doc, ret) {
  return withoutSourceOrigin(ret);
}
