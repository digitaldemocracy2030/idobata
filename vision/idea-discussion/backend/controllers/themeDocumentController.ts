/**
 * テーマの参考資料を管理するコントローラー（issue #200）
 *
 * 目的: 管理者がテーマに参考資料を添付・一覧・テキスト編集・削除できるようにする。
 *       チャットAIは、登録された資料のテキストを前提知識として参照する。
 * 仕様: テーマのステータスによって、変更できるかと変更履歴の扱いが変わる
 *       （プロンプトの編集ロック・緊急修正APIと同じ考え方）。
 *       - draft: 理由なしで変更できる。変更履歴は残さない
 *       - active: 変更理由（reason）が必須。変更が成功した後で ThemeDocumentChangeLog に履歴を残す
 *       - closed / archived: 変更できない（409）
 *       資料を追加・編集した後のテーマの合計文字数が MAX_THEME_DOCUMENT_TOTAL_CHARS を超える変更は拒否する。
 * 注意: - MongoDB はスタンドアロン構成でトランザクションを使えないため、資料の変更と変更履歴を
 *         1つのトランザクションにできない。変更を先に行い、履歴の保存に失敗したら変更を元に戻す
 *         （補償処理）。履歴のない変更が残ると、同じ変更を再実行しても履歴を残せなくなるため
 *       - ソースガイドの生成・編集・取り消しは、版（sourceGuideRevision）で同時の操作を見分ける。
 *         読んだ版のままの場合だけ更新し、取り消しは自分が書いた版のままの場合だけ行う
 *       - 編集は「読み込んだときのテキストのまま」の場合だけ更新し、他の操作と競合したら 409 を返す。
 *         削除は削除した内容をその場で受け取る。履歴の変更前テキストを、実際に置き換えた内容にするため
 *       - 合計文字数の判定と保存は原子的ではない。同じテーマに同時に資料を追加すると、
 *         わずかに上限を超えうる。管理者だけが操作する画面であり、頻度も低いため許容する
 */
import type { Request, Response } from "express";
import mongoose from "mongoose";
import {
  MAX_SOURCE_GUIDE_TOPICS,
  MAX_THEME_DOCUMENT_TOTAL_CHARS,
  countThemeDocumentChars,
  currentSourceGuideStatus,
  parseThemeDocumentSourceGuide,
} from "../constants/themeDocuments.js";
import Theme from "../models/Theme.js";
import ThemeDocument from "../models/ThemeDocument.js";
import ThemeDocumentChangeLog from "../models/ThemeDocumentChangeLog.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import {
  type SourceGuideGenerationEstimate,
  estimateSourceGuideGeneration,
  scheduleSourceGuideGeneration,
} from "../services/themeDocumentSourceGuide.js";
import {
  extractThemeDocumentText,
  normalizeThemeDocumentText,
} from "../services/themeDocumentTextExtractor.js";
import type {
  IThemeDocument,
  ThemeDocumentChangeAction,
  ThemeDocumentSourceGuide,
  ThemeDocumentSourceGuideStatus,
} from "../types/index.js";

/** API が返す参考資料の形 */
interface ThemeDocumentResponse {
  _id: unknown;
  fileName: string;
  fileType: string;
  text: string;
  charCount: number;
  sourceGuide: ThemeDocumentSourceGuide | null;
  sourceGuideStatus: ThemeDocumentSourceGuideStatus;
  /** ソースガイドを作るときの LLM の呼び出しの見積もり（管理画面で費用の目安を示すため） */
  sourceGuideEstimate: SourceGuideGenerationEstimate;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * 変更の可否の判定結果
 *
 * - allowed: 変更できる。changeLogReason が null でなければ、その理由で変更履歴を残す
 * - rejected: 変更できない。status と message をそのまま応答する
 */
type ChangePermission =
  | { kind: "allowed"; changeLogReason: string | null }
  | { kind: "rejected"; status: number; message: string };

/** 参考資料をAPIの応答の形にする（文字数は保存せず、その都度テキストから数える） */
const toResponse = (
  doc: Pick<
    IThemeDocument,
    | "_id"
    | "fileName"
    | "fileType"
    | "text"
    | "sourceGuide"
    | "sourceGuideStatus"
    | "createdAt"
    | "updatedAt"
  >
): ThemeDocumentResponse => ({
  _id: doc._id,
  fileName: doc.fileName,
  fileType: doc.fileType,
  text: doc.text,
  charCount: countThemeDocumentChars(doc.text),
  sourceGuide: doc.sourceGuide ?? null,
  sourceGuideStatus: currentSourceGuideStatus(doc),
  sourceGuideEstimate: estimateSourceGuideGeneration(doc.text),
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

/** ソースガイドを変更履歴に残すテキストの形にする */
const formatSourceGuideForLog = (
  sourceGuide: ThemeDocumentSourceGuide | null | undefined
): string | undefined =>
  sourceGuide
    ? `要約: ${sourceGuide.summary}\n主なトピック: ${sourceGuide.topics.join(" / ")}`
    : undefined;

/**
 * リクエストボディから変更理由を取り出す
 *
 * 注意: ボディのない DELETE では req.body が undefined になるため、オブジェクトかどうかから確かめる
 */
const readReason = (body: unknown): string | null => {
  if (typeof body !== "object" || body === null || !("reason" in body)) {
    return null;
  }
  const { reason } = body;
  if (typeof reason !== "string" || reason.trim() === "") {
    return null;
  }
  return reason.trim();
};

/**
 * テーマのステータスと変更理由から、参考資料を変更できるかを判定する
 */
const resolveChangePermission = (
  status: string,
  reason: string | null
): ChangePermission => {
  if (status === "draft") {
    return { kind: "allowed", changeLogReason: null };
  }
  if (status === "active") {
    if (reason === null) {
      return {
        kind: "rejected",
        status: 400,
        message:
          "意見募集中のテーマの参考資料を変更するには、変更理由（reason）が必要です。",
      };
    }
    return { kind: "allowed", changeLogReason: reason };
  }
  return {
    kind: "rejected",
    status: 409,
    message: "意見募集を終えたテーマの参考資料は変更できません。",
  };
};

/**
 * テーマIDを検証してテーマのステータスを読む。見つからなければ応答を返して null を返す
 */
const findThemeStatus = async (
  themeId: string,
  res: Response
): Promise<string | null> => {
  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    res.status(400).json({ message: "テーマIDの形式が不正です。" });
    return null;
  }
  const theme = await Theme.findById(themeId).select("status").lean();
  if (!theme) {
    res.status(404).json({ message: "テーマが見つかりません。" });
    return null;
  }
  return theme.status;
};

/** テーマの参考資料を登録順に読む */
const findDocumentsByTheme = (themeId: string) =>
  ThemeDocument.find({ themeId }).sort({ createdAt: 1 }).lean();

/** 参考資料のテキストの合計文字数を数える */
const sumChars = (docs: Pick<IThemeDocument, "text">[]): number =>
  docs.reduce((total, doc) => total + countThemeDocumentChars(doc.text), 0);

/**
 * 変更後の合計文字数が上限を超えるなら、理由のメッセージを返す
 *
 * @param otherDocsChars - 変更対象以外の資料の合計文字数
 * @param newChars - 変更対象の、変更後の文字数
 */
const describeTotalCharsExceeded = (
  otherDocsChars: number,
  newChars: number
): string | null => {
  if (otherDocsChars + newChars <= MAX_THEME_DOCUMENT_TOTAL_CHARS) {
    return null;
  }
  const remainingChars = Math.max(
    MAX_THEME_DOCUMENT_TOTAL_CHARS - otherDocsChars,
    0
  );
  return `参考資料はテーマ全体で ${MAX_THEME_DOCUMENT_TOTAL_CHARS.toLocaleString("ja-JP")} 字までです。この資料は ${newChars.toLocaleString("ja-JP")} 字で、あと ${remainingChars.toLocaleString("ja-JP")} 字しか登録できません。`;
};

/**
 * 資料IDを検証し、ObjectId の16進表記（小文字）にそろえる
 *
 * 注意: ObjectId は大文字の16進表記も受け付けるため、そろえずに文字列で比べると同じ資料を見失う
 *
 * @returns 正しい資料IDなら16進表記、不正なら null
 */
const normalizeDocumentId = (documentId: string): string | null =>
  mongoose.Types.ObjectId.isValid(documentId)
    ? new mongoose.Types.ObjectId(documentId).toHexString()
    : null;

/** 資料のソースガイドの版（項目のない古い資料は 0） */
const revisionOf = (doc: Pick<IThemeDocument, "sourceGuideRevision">) =>
  doc.sourceGuideRevision ?? 0;

/**
 * 生成中にした資料から、ソースガイドの生成の対象を作る
 *
 * 注意: 版は生成中にした後の版を渡す。生成の結果は、この版のままの資料にだけ保存される
 */
const toGenerationTarget = (
  themeId: string,
  doc: Pick<IThemeDocument, "_id" | "fileName" | "text" | "sourceGuideRevision">
) => ({
  themeId,
  documentId: String(doc._id),
  fileName: doc.fileName,
  text: doc.text,
  sourceGuideRevision: revisionOf(doc),
});

/**
 * 変更履歴を残す。保存に失敗したら、行った変更を元に戻してから例外を送出する
 *
 * 変更が成功した後に呼ぶ（失敗した変更の履歴が残らないようにするため）。
 *
 * @param rollback - 履歴の保存に失敗したときに、行った変更を元に戻す処理
 * @throws 履歴の保存の失敗をそのまま送出する（呼び出し元で 500 を返す）
 */
const recordChangeOrRollback = async (
  req: Request,
  input: {
    themeId: string;
    documentId: mongoose.Types.ObjectId;
    action: ThemeDocumentChangeAction;
    fileName: string;
    previousText?: string;
    newText?: string;
    reason: string;
  },
  rollback: () => Promise<unknown>
) => {
  try {
    await ThemeDocumentChangeLog.create({ ...input, changedBy: req.user?.id });
  } catch (logError) {
    try {
      await rollback();
    } catch (rollbackError) {
      // 元に戻せなかった場合は、履歴のない変更が残ることをログで知らせる（元の失敗は下で送出する）
      console.error(
        "[ThemeDocument] 変更履歴の保存に失敗し、変更も元に戻せませんでした: themeId=%s documentId=%s action=%s",
        input.themeId,
        String(input.documentId),
        input.action,
        rollbackError
      );
    }
    throw logError;
  }
};

/**
 * GET /api/themes/:themeId/documents
 * テーマの参考資料の一覧を、文字数・合計文字数・上限つきで返す
 */
export const listThemeDocuments = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  try {
    const status = await findThemeStatus(themeId, res);
    if (status === null) return;

    const docs = await findDocumentsByTheme(themeId);
    const { model: sourceGuideModel } = await resolveStageConfig(
      themeId,
      "source_guide"
    );
    return res.status(200).json({
      documents: docs.map(toResponse),
      totalChars: sumChars(docs),
      maxTotalChars: MAX_THEME_DOCUMENT_TOTAL_CHARS,
      sourceGuideModel,
    });
  } catch (error) {
    console.error(
      "[ThemeDocument] 一覧の取得に失敗: themeId=%s",
      themeId,
      error
    );
    return res.status(500).json({ message: "参考資料の取得に失敗しました。" });
  }
};

/**
 * POST /api/themes/:themeId/documents（multipart: file, reason）
 * 参考資料のテキストを抽出して登録する
 */
export const addThemeDocument = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  try {
    const status = await findThemeStatus(themeId, res);
    if (status === null) return;

    const permission = resolveChangePermission(status, readReason(req.body));
    if (permission.kind === "rejected") {
      return res
        .status(permission.status)
        .json({ message: permission.message });
    }

    const { file } = req;
    if (!file) {
      return res
        .status(400)
        .json({ message: "参考資料のファイル（file）を添付してください。" });
    }

    const extracted = await extractThemeDocumentText(
      file.originalname,
      file.buffer
    );
    if (extracted.isErr()) {
      return res.status(400).json({
        message: extracted.error.message,
        code: extracted.error.code,
      });
    }
    const { fileType, text } = extracted.value;

    const existingDocs = await findDocumentsByTheme(themeId);
    const exceededMessage = describeTotalCharsExceeded(
      sumChars(existingDocs),
      countThemeDocumentChars(text)
    );
    if (exceededMessage !== null) {
      return res.status(400).json({ message: exceededMessage });
    }

    // ソースガイドは、意見募集中のテーマでだけ添付と同時に作る。準備中のテーマでは、
    // 管理者が資料をそろえてから一括作成で作る（添付のたびに API の費用をかけないため。issue #273）
    const generatesNow = status === "active";
    const created = await ThemeDocument.create({
      themeId,
      fileName: file.originalname,
      fileType,
      text,
      sourceGuide: null,
      sourceGuideStatus: generatesNow ? "generating" : "none",
      sourceGuideRevision: 1,
      createdBy: req.user?.id,
    });
    const createdDoc = created.toObject();

    if (permission.changeLogReason !== null) {
      await recordChangeOrRollback(
        req,
        {
          themeId,
          documentId: createdDoc._id,
          action: "add",
          fileName: createdDoc.fileName,
          newText: createdDoc.text,
          reason: permission.changeLogReason,
        },
        () => ThemeDocument.deleteOne({ _id: createdDoc._id, themeId })
      );
    }

    // 登録（と変更履歴）が確定してから、ソースガイドの生成を起動する
    if (generatesNow) {
      scheduleSourceGuideGeneration(toGenerationTarget(themeId, createdDoc));
    }

    return res.status(201).json(toResponse(createdDoc));
  } catch (error) {
    console.error(
      "[ThemeDocument] 資料の登録に失敗: themeId=%s",
      themeId,
      error
    );
    return res.status(500).json({ message: "参考資料の登録に失敗しました。" });
  }
};

/**
 * PUT /api/themes/:themeId/documents/:documentId（body: text, reason）
 * 参考資料のテキストを編集する（公開前の個人名の削除や、文字化けの修正のため）
 */
export const updateThemeDocument = async (req: Request, res: Response) => {
  const { themeId, documentId } = req.params;
  try {
    const status = await findThemeStatus(themeId, res);
    if (status === null) return;

    const permission = resolveChangePermission(status, readReason(req.body));
    if (permission.kind === "rejected") {
      return res
        .status(permission.status)
        .json({ message: permission.message });
    }

    const inputText: unknown = req.body?.text;
    if (typeof inputText !== "string") {
      return res
        .status(400)
        .json({ message: "text は文字列で指定してください。" });
    }
    const text = normalizeThemeDocumentText(inputText);
    if (text === "") {
      return res.status(400).json({
        message: "参考資料のテキストを空にはできません。削除してください。",
      });
    }

    const normalizedDocumentId = normalizeDocumentId(documentId);
    if (normalizedDocumentId === null) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }
    const docs = await findDocumentsByTheme(themeId);
    const target = docs.find((doc) => String(doc._id) === normalizedDocumentId);
    if (!target) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }

    if (text === target.text) {
      // 意見募集中に内容の変わらない編集を受け付けると、意味のない変更履歴が残るため拒否する
      if (permission.changeLogReason !== null) {
        return res.status(400).json({
          message:
            "テキストが変わっていません。変更がある場合だけ保存してください。",
        });
      }
      // 下書きでは何も変えずに返す（ソースガイドを生成し直さない）
      return res.status(200).json(toResponse(target));
    }

    const exceededMessage = describeTotalCharsExceeded(
      sumChars(docs) - countThemeDocumentChars(target.text),
      countThemeDocumentChars(text)
    );
    if (exceededMessage !== null) {
      return res.status(400).json({ message: exceededMessage });
    }

    // 読み込んだときのテキストのままの場合だけ更新する（他の操作の変更を黙って上書きしないため）
    // テキストが変わると古いソースガイドは本文と食い違う。意見募集中のテーマでは外して新しいテキストで
    // 生成し直す。準備中のテーマでは作り直さず、古い（stale）として管理者の確認用に残す（issue #273）。
    // どちらでもソースガイドの版を進め、編集前の本文で生成中だった結果を保存させない。
    // 本文の版（textRevision）も進め、古い本文の段落番号を指す引用と区別できるようにする（issue #273）
    const generatesNow = status === "active";
    const sourceGuideUpdate = generatesNow
      ? { sourceGuide: null, sourceGuideStatus: "generating" }
      : target.sourceGuide
        ? { sourceGuideStatus: "stale" }
        : { sourceGuide: null, sourceGuideStatus: "none" };
    const updated = await ThemeDocument.findOneAndUpdate(
      { _id: normalizedDocumentId, themeId, text: target.text },
      {
        $set: { text, ...sourceGuideUpdate },
        $inc: { sourceGuideRevision: 1, textRevision: 1 },
      },
      { returnDocument: "after" }
    ).lean();
    if (!updated) {
      return res.status(409).json({
        message:
          "参考資料が他の操作で変更または削除されました。読み込み直してから編集してください。",
      });
    }

    if (permission.changeLogReason !== null) {
      await recordChangeOrRollback(
        req,
        {
          themeId,
          documentId: updated._id,
          action: "update",
          fileName: updated.fileName,
          previousText: target.text,
          newText: updated.text,
          reason: permission.changeLogReason,
        },
        () =>
          ThemeDocument.findOneAndUpdate(
            {
              _id: normalizedDocumentId,
              themeId,
              sourceGuideRevision: revisionOf(updated),
            },
            {
              $set: {
                text: target.text,
                sourceGuide: target.sourceGuide ?? null,
                sourceGuideStatus: target.sourceGuideStatus ?? "none",
              },
              // 本文を戻すことも本文の変更なので、版を進める（編集後の版を指す引用を、戻した本文に当てはめないため）
              $inc: { textRevision: 1 },
            }
          ).lean()
      );
    }

    if (generatesNow) {
      scheduleSourceGuideGeneration(toGenerationTarget(themeId, updated));
    }

    return res.status(200).json(toResponse(updated));
  } catch (error) {
    console.error(
      "[ThemeDocument] 資料の編集に失敗: themeId=%s documentId=%s",
      themeId,
      documentId,
      error
    );
    return res.status(500).json({ message: "参考資料の編集に失敗しました。" });
  }
};

/**
 * DELETE /api/themes/:themeId/documents/:documentId（body: reason）
 * 参考資料を削除する
 */
export const deleteThemeDocument = async (req: Request, res: Response) => {
  const { themeId, documentId } = req.params;
  try {
    const status = await findThemeStatus(themeId, res);
    if (status === null) return;

    const permission = resolveChangePermission(status, readReason(req.body));
    if (permission.kind === "rejected") {
      return res
        .status(permission.status)
        .json({ message: permission.message });
    }

    const normalizedDocumentId = normalizeDocumentId(documentId);
    if (normalizedDocumentId === null) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }
    // 削除した内容をその場で受け取り、変更履歴の変更前テキストにする
    const deleted = await ThemeDocument.findOneAndDelete({
      _id: normalizedDocumentId,
      themeId,
    }).lean();
    if (!deleted) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }

    if (permission.changeLogReason !== null) {
      await recordChangeOrRollback(
        req,
        {
          themeId,
          documentId: deleted._id,
          action: "delete",
          fileName: deleted.fileName,
          previousText: deleted.text,
          reason: permission.changeLogReason,
        },
        // 同じ ID・作成日時で作り直し、削除前と同じ資料に戻す
        () =>
          ThemeDocument.create({
            _id: deleted._id,
            themeId: deleted.themeId,
            fileName: deleted.fileName,
            fileType: deleted.fileType,
            text: deleted.text,
            sourceGuide: deleted.sourceGuide ?? null,
            sourceGuideStatus: deleted.sourceGuideStatus ?? "none",
            sourceGuideRevision: revisionOf(deleted),
            createdBy: deleted.createdBy,
            createdAt: deleted.createdAt,
            updatedAt: deleted.updatedAt,
          })
      );
    }

    return res.status(204).send();
  } catch (error) {
    console.error(
      "[ThemeDocument] 資料の削除に失敗: themeId=%s documentId=%s",
      themeId,
      documentId,
      error
    );
    return res.status(500).json({ message: "参考資料の削除に失敗しました。" });
  }
};

/**
 * 資料IDを検証し、テーマに属する資料を読む。見つからなければ 404 を応答して null を返す
 */
const findDocumentInTheme = async (
  themeId: string,
  documentId: string,
  res: Response
) => {
  const normalizedDocumentId = normalizeDocumentId(documentId);
  const docs =
    normalizedDocumentId === null ? [] : await findDocumentsByTheme(themeId);
  const target = docs.find((doc) => String(doc._id) === normalizedDocumentId);
  if (normalizedDocumentId === null || !target) {
    res.status(404).json({ message: "参考資料が見つかりません。" });
    return null;
  }
  return { normalizedDocumentId, target };
};

/**
 * ソースガイドの版で資料を絞り込む検索条件を作る
 *
 * 注意: ソースガイドの導入前に登録した資料には sourceGuideRevision の項目自体がない（読むときは 0 とみなす）。
 *       MongoDB は項目のない行を値の一致では見つけないため、0 は「0 または項目なし」で探す
 */
const revisionFilter = (revision: number) =>
  revision === 0 ? { $in: [0, null] } : revision;

/** 生成中の資料への操作を拒否するときの応答 */
const GENERATING_CONFLICT_MESSAGE =
  "ソースガイドを生成しています。生成が終わってから操作してください。";

/**
 * PUT /api/themes/:themeId/documents/:documentId/source-guide（body: summary, topics, reason）
 * ソースガイドを管理者が編集する。保存した内容は生成済み（参加者に公開する状態）になる
 */
export const updateThemeDocumentSourceGuide = async (
  req: Request,
  res: Response
) => {
  const { themeId, documentId } = req.params;
  try {
    const status = await findThemeStatus(themeId, res);
    if (status === null) return;

    const permission = resolveChangePermission(status, readReason(req.body));
    if (permission.kind === "rejected") {
      return res
        .status(permission.status)
        .json({ message: permission.message });
    }

    const sourceGuide = parseThemeDocumentSourceGuide(req.body);
    if (sourceGuide === null) {
      return res.status(400).json({
        message: `要約（summary）と、1〜${MAX_SOURCE_GUIDE_TOPICS}件の主なトピック（topics）を指定してください。`,
      });
    }

    const found = await findDocumentInTheme(themeId, documentId, res);
    if (found === null) return;
    const { normalizedDocumentId, target } = found;

    if (currentSourceGuideStatus(target) === "generating") {
      return res.status(409).json({ message: GENERATING_CONFLICT_MESSAGE });
    }

    // 読み込んだときの版のままの場合だけ更新する（同時の編集や生成の起動を上書きしないため）
    const previousStatus = target.sourceGuideStatus ?? "none";
    const updated = await ThemeDocument.findOneAndUpdate(
      {
        _id: normalizedDocumentId,
        themeId,
        sourceGuideRevision: revisionFilter(revisionOf(target)),
      },
      {
        $set: { sourceGuide, sourceGuideStatus: "ready" },
        $inc: { sourceGuideRevision: 1 },
      },
      { returnDocument: "after" }
    ).lean();
    if (!updated) {
      return res.status(409).json({
        message:
          "参考資料が他の操作で変更されました。読み込み直してから編集してください。",
      });
    }

    if (permission.changeLogReason !== null) {
      await recordChangeOrRollback(
        req,
        {
          themeId,
          documentId: updated._id,
          action: "update_source_guide",
          fileName: updated.fileName,
          previousText: formatSourceGuideForLog(target.sourceGuide),
          newText: formatSourceGuideForLog(sourceGuide),
          reason: permission.changeLogReason,
        },
        // 自分が書いた版のままの場合だけ取り消す（その後に保存された別の編集を消さないため）
        () =>
          ThemeDocument.findOneAndUpdate(
            {
              _id: normalizedDocumentId,
              themeId,
              sourceGuideRevision: revisionOf(updated),
            },
            {
              $set: {
                sourceGuide: target.sourceGuide ?? null,
                sourceGuideStatus: previousStatus,
              },
            }
          ).lean()
      );
    }

    return res.status(200).json(toResponse(updated));
  } catch (error) {
    console.error(
      "[ThemeDocument] ソースガイドの編集に失敗: themeId=%s documentId=%s",
      themeId,
      documentId,
      error
    );
    return res
      .status(500)
      .json({ message: "ソースガイドの編集に失敗しました。" });
  }
};

/**
 * POST /api/themes/:themeId/documents/:documentId/source-guide/regenerate
 * ソースガイドを生成し直す（完了を待たずに 202 を返す）
 *
 * 注意: 意見募集中のテーマでは、まだ公開しているソースガイドがない場合だけ許す。
 *       公開中の内容を理由なく差し替えないため。公開中の内容を直すときは編集を使う。
 */
export const regenerateThemeDocumentSourceGuide = async (
  req: Request,
  res: Response
) => {
  const { themeId, documentId } = req.params;
  try {
    const status = await findThemeStatus(themeId, res);
    if (status === null) return;
    if (status !== "draft" && status !== "active") {
      return res.status(409).json({
        message: "意見募集を終えたテーマの参考資料は変更できません。",
      });
    }

    const found = await findDocumentInTheme(themeId, documentId, res);
    if (found === null) return;
    const { normalizedDocumentId, target } = found;

    if (currentSourceGuideStatus(target) === "generating") {
      return res.status(409).json({ message: GENERATING_CONFLICT_MESSAGE });
    }
    if (status === "active" && target.sourceGuideStatus === "ready") {
      return res.status(409).json({
        message:
          "意見募集中のテーマでは、公開中のソースガイドを再生成できません。内容を直すときは編集してください。",
      });
    }

    const updated = await ThemeDocument.findOneAndUpdate(
      {
        _id: normalizedDocumentId,
        themeId,
        sourceGuideRevision: revisionFilter(revisionOf(target)),
      },
      {
        $set: { sourceGuideStatus: "generating" },
        $inc: { sourceGuideRevision: 1 },
      },
      { returnDocument: "after" }
    ).lean();
    if (!updated) {
      return res.status(409).json({
        message:
          "参考資料が他の操作で変更されました。読み込み直してから操作してください。",
      });
    }

    scheduleSourceGuideGeneration(toGenerationTarget(themeId, updated));

    return res.status(202).json(toResponse(updated));
  } catch (error) {
    console.error(
      "[ThemeDocument] ソースガイドの再生成の起動に失敗: themeId=%s documentId=%s",
      themeId,
      documentId,
      error
    );
    return res
      .status(500)
      .json({ message: "ソースガイドの再生成を始められませんでした。" });
  }
};

/** 一括作成の対象にする、ソースガイドの状態（未作成・古い・失敗。生成中のまま止まった資料は失敗に含む） */
const STATUSES_TO_GENERATE: readonly ThemeDocumentSourceGuideStatus[] = [
  "none",
  "stale",
  "failed",
];

/**
 * POST /api/themes/:themeId/documents/source-guides/generate
 * ソースガイドが未作成・古い・失敗の資料について、まとめて生成を起動する（完了を待たずに 202 を返す）
 *
 * 目的: 準備中のテーマでは資料の添付・編集でソースガイドを作らないため、管理者が資料をそろえた時点で
 *       作る操作を用意する（issue #273）。生成済み・生成中の資料は対象にしない。
 * 注意: 資料ごとに、読み込んだときの版と状態のままの場合だけ生成中にする。他の操作と競合した資料は
 *       対象から外し、応答の一覧で今の状態を返す。
 */
export const generateThemeDocumentSourceGuides = async (
  req: Request,
  res: Response
) => {
  const { themeId } = req.params;
  try {
    const status = await findThemeStatus(themeId, res);
    if (status === null) return;
    if (status !== "draft" && status !== "active") {
      return res.status(409).json({
        message: "意見募集を終えたテーマの参考資料は変更できません。",
      });
    }

    const docs = await findDocumentsByTheme(themeId);
    const targets = docs.filter((doc) =>
      STATUSES_TO_GENERATE.includes(currentSourceGuideStatus(doc))
    );
    if (targets.length === 0) {
      return res.status(400).json({
        message: "ソースガイドを作成する必要がある資料はありません。",
      });
    }

    for (const target of targets) {
      const updated = await ThemeDocument.findOneAndUpdate(
        {
          _id: target._id,
          themeId,
          sourceGuideRevision: revisionFilter(revisionOf(target)),
        },
        {
          $set: { sourceGuideStatus: "generating" },
          $inc: { sourceGuideRevision: 1 },
        },
        { returnDocument: "after" }
      ).lean();
      if (updated) {
        scheduleSourceGuideGeneration(toGenerationTarget(themeId, updated));
      }
    }

    const current = await findDocumentsByTheme(themeId);
    return res.status(202).json({ documents: current.map(toResponse) });
  } catch (error) {
    console.error(
      "[ThemeDocument] ソースガイドの一括作成の起動に失敗: themeId=%s",
      themeId,
      error
    );
    return res
      .status(500)
      .json({ message: "ソースガイドの作成を始められませんでした。" });
  }
};
