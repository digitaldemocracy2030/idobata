/**
 * サイト設定（SiteConfig）の読み出しと初回の作成
 *
 * 目的: サイト設定を読み書きする処理（公開の取得・管理者の更新・ログイン必須の判定）が、
 *       いつも同じ 1 件を使うようにする。
 * 背景: 「探して、無ければ作る」を同時に行うと 2 件でき、管理者がログイン必須を保存した方ではない
 *       設定を読んで、ログインなしで通してしまうおそれがある。
 * 注意: - 新しく作る設定の _id は固定の値にする。同時に作っても、後の方は _id の重複（E11000）で失敗するので、
 *         先にできた設定を読み直す。以前の版で作った設定（_id は自動の値）は、そのまま使う
 *       - 以前の版で 2 件以上できていても毎回同じ設定を読むよう、_id の順で最初の 1 件を選ぶ
 */
import mongoose from "mongoose";
import SiteConfig from "../models/SiteConfig.js";

/** 新しく作るサイト設定の _id */
const SITE_CONFIG_ID = new mongoose.Types.ObjectId("000000000000000000000001");

/** MongoDB の一意制約違反のエラーコード */
const DUPLICATE_KEY_ERROR_CODE = 11000;

const isDuplicateKeyError = (error: unknown): boolean =>
  error instanceof Error &&
  "code" in error &&
  error.code === DUPLICATE_KEY_ERROR_CODE;

/** サイト設定を読む。まだ作られていなければ null を返す */
export const findSiteConfig = () =>
  SiteConfig.findOne({}, null, { sort: { _id: 1 } });

/** サイト設定を読む。まだ作られていなければ、既定の内容で作る */
export const getOrCreateSiteConfig = async () => {
  const existing = await findSiteConfig();
  if (existing) {
    return existing;
  }
  try {
    return await SiteConfig.create({
      _id: SITE_CONFIG_ID,
      title: "いどばたビジョン",
      aboutMessage:
        "# このサイトについて\n\nAIと対話しながら意見を書き、集まった意見をみんなで読むためのサイトです。",
    });
  } catch (error) {
    if (!isDuplicateKeyError(error)) {
      throw error;
    }
    // 同時に来た別のリクエストが先に作った
    const created = await findSiteConfig();
    if (!created) {
      throw error;
    }
    return created;
  }
};
