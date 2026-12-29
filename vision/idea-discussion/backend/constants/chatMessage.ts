/**
 * チャットの発言の制限
 *
 * 目的: 1 回の発言の長さに上限を付け、とても長い文の貼り付けで LLM の費用が膨らむことを防ぐ（issue #653）。
 * 注意: 利用者画面の入力欄の上限（vision/frontend/src/lib/chatMessageLength.ts）と同じ値にすること。
 */

/** 1 回の発言の文字数の上限（String#length で数える） */
export const MAX_CHAT_MESSAGE_LENGTH = 2000;
