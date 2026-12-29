/**
 * 1 回の発言の文字数の上限（String#length で数える。issue #653）
 *
 * 注意: 送信 API の上限（vision/idea-discussion/backend/constants/chatMessage.ts）と同じ値にすること。
 */
export const MAX_CHAT_MESSAGE_LENGTH = 2000;
