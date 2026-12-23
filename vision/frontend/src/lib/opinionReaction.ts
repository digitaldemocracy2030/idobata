/**
 * 意見への反応（issue #177, #186）
 *
 * 目的: 参加者が他の人の意見（課題・解決策・重要論点・「その他の意見」）に反応して対話を始めるとき、
 *       または自分の課題・解決策を「この意見を直す・足す」で起点にするときの、
 *       起点の型と反応の表示文を1か所で定義する。
 * 注意: 反応の表示文は、バックエンドが参加者の発言として保存する文
 *       （idea-discussion/backend/constants/defaultPrompts.ts の OPINION_REACTION_MESSAGES）と同じにする。
 *       履歴を読み直したときと、送信直後の表示を揃えるため。
 */

/**
 * 反応の種類（バックエンドの OPINION_REACTIONS と同じ）
 * - agree: 「私もそう思う」（他の人の意見への反応）
 * - differ: 「自分の場合は少し違う」（他の人の意見への反応）
 * - amend: 「この意見を直す・足す」（参加者自身の課題・解決策への反応。issue #186）
 */
const OPINION_REACTIONS = ["agree", "differ", "amend"] as const;
export type OpinionReaction = (typeof OPINION_REACTIONS)[number];

/**
 * 起点にできる意見の種類（バックエンドの OPINION_ORIGIN_TYPES と同じ）
 * - problem / solution: 個々の参加者の課題・解決策
 * - question: 重要論点の文
 * - otherOpinion: 「その他の意見」のグループの要約（id はグループの ID）
 */
const OPINION_ORIGIN_TYPES = [
  "problem",
  "solution",
  "question",
  "otherOpinion",
] as const;
type OpinionOriginType = (typeof OPINION_ORIGIN_TYPES)[number];

/** 起点にした意見と、それへの反応 */
export interface OpinionOrigin {
  type: OpinionOriginType;
  id: string;
  reaction: OpinionReaction;
}

/** 反応のボタンとチャットに表示する文（表示順に並べる） */
export const OPINION_REACTION_LABELS: Record<OpinionReaction, string> = {
  agree: "私もそう思う",
  differ: "自分の場合は少し違う",
  amend: "この意見を直す・足す",
};

/**
 * コメント画面から論点ページへ移動して、意見を起点に対話を始めるための指示
 *
 * 用途: コメント画面にはチャットがないため、反応したら論点ページへ移動し、そこで対話を始める。
 *       この指示はページ遷移の状態（location.state の opinionStart）で渡す。
 */
export interface PendingOpinionStart {
  origin: OpinionOrigin;
  opinionText: string;
}

/**
 * 対話の始めにチャットへ出す通知の文を作る
 *
 * @param type 起点の種類
 * @param text 起点の文
 * @returns 重要論点なら「論点」、それ以外（参加者の意見とその要約）なら「意見」を起点にしたと伝える文
 */
export const formatOriginNotice = (
  type: OpinionOriginType,
  text: string
): string =>
  `「${text}」という${type === "question" ? "論点" : "意見"}を起点に話します。`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isOpinionOriginType = (value: unknown): value is OpinionOriginType =>
  typeof value === "string" &&
  (OPINION_ORIGIN_TYPES as readonly string[]).includes(value);

const isOpinionReaction = (value: unknown): value is OpinionReaction =>
  typeof value === "string" &&
  (OPINION_REACTIONS as readonly string[]).includes(value);

/**
 * ページ遷移の状態から、意見を起点に対話を始める指示を読み取る
 *
 * @param state location.state（ブラウザの履歴に残るため形は保証されない）
 * @returns 正しい形の指示。無い、または形が不正なら null
 */
export const readPendingOpinionStart = (
  state: unknown
): PendingOpinionStart | null => {
  if (!isRecord(state) || !isRecord(state.opinionStart)) return null;
  const { origin, opinionText } = state.opinionStart;
  if (!isRecord(origin) || typeof opinionText !== "string") return null;
  const { type, id, reaction } = origin;
  if (
    !isOpinionOriginType(type) ||
    typeof id !== "string" ||
    !isOpinionReaction(reaction)
  ) {
    return null;
  }
  return { origin: { type, id, reaction }, opinionText };
};
