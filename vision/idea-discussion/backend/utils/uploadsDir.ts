/**
 * アップロードされたファイルの置き場所
 *
 * 目的: 保存する側（userController.ts）と配信する側（app.ts）が、同じディレクトリを使うようにする。
 * 注意: コードの場所（import.meta.url）ではなく、作業ディレクトリを基準にする。
 *       本番はコンパイル後の build/ から動くので、コードの場所を基準にすると build/uploads になり、
 *       ボリュームを載せている uploads（deploy/vision/compose.yml）とずれて、画像が 404 になる。
 */
import path from "node:path";

/** アップロードされたファイルを置くディレクトリの絶対パスを返す */
export const getUploadsDir = (): string => path.join(process.cwd(), "uploads");
