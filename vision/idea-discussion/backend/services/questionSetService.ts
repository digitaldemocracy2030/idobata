/**
 * 重要論点のセットの操作サービス（issue #293）
 *
 * 目的: 重要論点を1件ずつではなく、ひとそろいのセットとして扱う。管理者が都合のよい論点だけを
 *       選んで公開・取り下げられないようにし、再生成で論点が積み上がらないようにする。
 * 仕様: テーマの論点のセットは、参加者に見えている「公開中のセット」（状態を持たない既存の論点を含む）と、
 *       管理者が確認中の「下書きのセット」の2つ。操作は次の3つだけ。
 *   - 作り直し（regenerateQuestions）: 論点を生成して下書きのセットにする。前の下書きのセットは置き換える
 *   - まとめて公開（publishDraftSet）: 公開中のセットを同じ理由でまとめて取り下げ、下書きのセットをまとめて公開する
 *   - まとめて破棄（discardDraftSet）: 下書きのセットを、ひもづくデータとともに削除する
 * 注意: 3つの操作は、テーマに付ける操作中の印（questionSetLockedAt）で同時に走らせない。
 *       印を付けたままサーバーが止まった場合に備え、QUESTION_SET_LOCK_TTL_MS を過ぎた印は無いものとして扱う。
 *       Mongo のトランザクションは使えない（単体構成）ため、途中で失敗しても、もう一度実行すれば
 *       やり直せる順番で更新する（公開は「取り下げ → 公開」、作り直しは「生成 → 古い下書きの削除」）。
 */
import type { Types } from "mongoose";
import { activeQuestionCondition } from "../constants/questionStatuses.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import { generateSharpQuestions } from "../workers/questionGenerator.js";
import { deleteDraftQuestionWithRelatedData } from "./questionDraftService.js";

/**
 * 操作中の印の期限（ミリ秒）
 *
 * 注意: LLM の呼び出しとクラスタリングにかかる時間より十分長くする。
 *       これより長く操作が続くと、別の操作を受け付けてしまう。
 */
export const QUESTION_SET_LOCK_TTL_MS = 15 * 60 * 1000;

/** 印を付けられなかったときの結果（テーマが無い・別の操作が進行中） */
type LockUnavailable = { kind: "themeNotFound" } | { kind: "inProgress" };

/** 作り直しの結果。savedCount は今回保存した論点の数、replacedDraftCount は削除した古い下書きの数 */
type QuestionRegenerationResult =
  | LockUnavailable
  | { kind: "done"; savedCount: number; replacedDraftCount: number };

/**
 * まとめての公開の結果
 * - noDrafts: 公開する下書きが無い（何も変えていない）
 * - reasonRequired: 公開中の論点があるのに、取り下げの理由が無い（何も変えていない）
 * - done: publishedCount 件を公開し、withdrawnCount 件を取り下げた
 */
type DraftSetPublicationResult =
  | LockUnavailable
  | { kind: "noDrafts" }
  | { kind: "reasonRequired" }
  | { kind: "done"; publishedCount: number; withdrawnCount: number };

/** まとめての破棄の結果。discardedCount は削除した下書きの数 */
type DraftSetDiscardResult =
  | LockUnavailable
  | { kind: "done"; discardedCount: number };

/**
 * テーマに操作中の印を付けて操作を行い、終わったら印を外す
 *
 * @param operation 印を付けた時刻を受け取って行う操作
 * @returns 印を付けられなければ themeNotFound / inProgress、付けられれば操作の結果
 * @throws 操作が例外を投げた場合は、印を外してからそのまま送出する
 */
const withQuestionSetLock = async <T>(
  themeId: string,
  operation: (lockedAt: Date) => Promise<T>
): Promise<T | LockUnavailable> => {
  const lockedAt = new Date();
  const expiredBefore = new Date(lockedAt.getTime() - QUESTION_SET_LOCK_TTL_MS);
  const { matchedCount } = await Theme.updateOne(
    {
      _id: themeId,
      // 印が無い（既存のテーマでは項目自体が無い）か、期限を過ぎた印だけを上書きする
      $or: [
        { questionSetLockedAt: null },
        { questionSetLockedAt: { $lt: expiredBefore } },
      ],
    },
    { $set: { questionSetLockedAt: lockedAt } }
  );
  if (matchedCount === 0) {
    const theme = await Theme.exists({ _id: themeId });
    return theme ? { kind: "inProgress" } : { kind: "themeNotFound" };
  }

  try {
    return await operation(lockedAt);
  } finally {
    await releaseQuestionSetLock(themeId, lockedAt);
  }
};

/**
 * 自分が付けた操作中の印を外す
 *
 * 注意: 期限切れで別の操作が印を付け直していた場合は、その印を外さない。
 *       外すのに失敗しても例外にせず、ログに残す。操作の結果や元のエラーを上書きしないためで、
 *       残った印は QUESTION_SET_LOCK_TTL_MS を過ぎれば無いものとして扱われる。
 */
const releaseQuestionSetLock = async (
  themeId: string,
  lockedAt: Date
): Promise<void> => {
  try {
    await Theme.updateOne(
      { _id: themeId, questionSetLockedAt: lockedAt },
      { $set: { questionSetLockedAt: null } }
    );
  } catch (error) {
    console.error(
      "[QuestionSet] Failed to release the question set lock of theme %s:",
      themeId,
      error
    );
  }
};

/**
 * 下書きを1件ずつ、ひもづくデータとともに削除する
 *
 * @returns 削除した下書きの数（その間に公開された等で削除しなかったものは数えない）
 */
const deleteDrafts = async (
  themeId: string,
  draftIds: string[]
): Promise<number> => {
  let deletedCount = 0;
  for (const draftId of draftIds) {
    if (await deleteDraftQuestionWithRelatedData(themeId, draftId)) {
      deletedCount++;
    }
  }
  return deletedCount;
};

/**
 * テーマの重要論点を作り直す（生成した論点で、前の下書きのセットを置き換える）
 *
 * 手順: 1. 論点を生成し、下書きとして保存する（generateSharpQuestions。1件でも保存に失敗したら例外）
 *       2. 生成を始める前に作られた下書きのうち、今回保存した論点（文が同じで再利用した下書きを含む）
 *          以外を削除する。期限切れの印で後から始まった操作の下書きは、作られた時刻で外す
 * 注意: 公開中・取り下げた論点には触れない。生成に失敗したときは、前の下書きを残す。
 * @param themeId 論点を作り直すテーマの ID（呼び出し側で ObjectId 形式であることを検証済みであること）
 * @throws 生成または前の下書きの削除に失敗した場合
 */
export const regenerateQuestions = (
  themeId: string
): Promise<QuestionRegenerationResult> =>
  withQuestionSetLock(themeId, async (lockedAt) => {
    const savedIds = await generateSharpQuestions(themeId);
    const staleDrafts = await SharpQuestion.find({
      themeId,
      status: "draft",
      _id: { $nin: savedIds },
      createdAt: { $lt: lockedAt },
    })
      .select("_id")
      .lean();
    const replacedDraftCount = await deleteDrafts(
      themeId,
      staleDrafts.map((draft) => String(draft._id))
    );
    console.log(
      `[QuestionSet] Saved ${savedIds.length} questions and replaced ${replacedDraftCount} drafts for theme ${themeId}.`
    );
    return {
      kind: "done" as const,
      savedCount: savedIds.length,
      replacedDraftCount,
    };
  });

/**
 * 下書きのセットをまとめて公開し、公開中のセットをまとめて取り下げる
 *
 * 手順: 1. 公開中のセットを、同じ理由・日時・管理者の記録とともに取り下げる
 *       2. 下書きのセット（削除の途中のものを除く）を公開する
 * 注意: 取り下げを先に行う。2で失敗しても下書きは残るため、もう一度実行すれば公開できる
 *       （そのときは公開中の論点が無いため、理由は要らない）。逆の順番では、新旧のセットが
 *       両方公開されたまま戻せなくなる。
 * @param themeId 論点を公開するテーマの ID（呼び出し側で ObjectId 形式であることを検証済みであること）
 * @param reason 取り下げの理由（呼び出し側で長さを検証済み）。公開中の論点があるときは必須
 * @param withdrawnBy 操作する管理者の ID
 * @throws 更新に失敗した場合
 */
export const publishDraftSet = (
  themeId: string,
  reason: string | null,
  withdrawnBy: Types.ObjectId
): Promise<DraftSetPublicationResult> =>
  withQuestionSetLock(themeId, async (): Promise<DraftSetPublicationResult> => {
    const draftCondition = {
      themeId,
      status: "draft" as const,
      deletionStartedAt: { $exists: false },
    };
    const drafts = await SharpQuestion.find(draftCondition)
      .select("_id")
      .lean();
    if (drafts.length === 0) {
      return { kind: "noDrafts" };
    }
    const activeCondition = { themeId, ...activeQuestionCondition };
    const activeQuestions = await SharpQuestion.find(activeCondition)
      .select("_id")
      .lean();
    if (activeQuestions.length > 0 && !reason) {
      return { kind: "reasonRequired" };
    }

    const withdrawn =
      activeQuestions.length > 0
        ? await SharpQuestion.updateMany(
            {
              ...activeCondition,
              _id: { $in: activeQuestions.map((question) => question._id) },
            },
            {
              $set: {
                status: "withdrawn",
                withdrawal: { reason, withdrawnAt: new Date(), withdrawnBy },
              },
            }
          )
        : { modifiedCount: 0 };
    const published = await SharpQuestion.updateMany(
      {
        ...draftCondition,
        _id: { $in: drafts.map((draft) => draft._id) },
      },
      { $set: { status: "published" } }
    );
    return {
      kind: "done",
      publishedCount: published.modifiedCount,
      withdrawnCount: withdrawn.modifiedCount,
    };
  });

/**
 * 下書きのセットを、ひもづくデータとともにまとめて破棄する
 *
 * 注意: 削除の途中で止まった下書き（削除の印が付いたもの）も、もう一度削除して破棄しきる。
 * @param themeId 下書きを破棄するテーマの ID（呼び出し側で ObjectId 形式であることを検証済みであること）
 * @throws 削除に失敗した場合（削除しきれなかった下書きは残り、もう一度実行すれば破棄しきれる）
 */
export const discardDraftSet = (
  themeId: string
): Promise<DraftSetDiscardResult> =>
  withQuestionSetLock(themeId, async () => {
    const drafts = await SharpQuestion.find({ themeId, status: "draft" })
      .select("_id")
      .lean();
    const discardedCount = await deleteDrafts(
      themeId,
      drafts.map((draft) => String(draft._id))
    );
    return { kind: "done" as const, discardedCount };
  });
