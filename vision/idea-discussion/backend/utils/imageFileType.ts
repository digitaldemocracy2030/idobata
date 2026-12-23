/**
 * 画像の形式の判定
 *
 * 目的: アップロードされたファイルが JPEG・PNG・GIF のどれかを、ファイルの先頭のバイト
 *       （マジックナンバー）だけで判定する。
 * 注意: 送り手が申告する Content-Type や元のファイル名は信用しない。
 *       それらで判定すると、HTML を image/png と申告して上げられてしまうため（本家 GHSA-p8gm-fmm7-r62w）。
 */
import fs from "node:fs/promises";

/** 判定した画像の形式。ext は保存するファイルに付ける拡張子 */
interface ImageFileType {
  ext: ".jpg" | ".png" | ".gif";
  mime: "image/jpeg" | "image/png" | "image/gif";
}

/** 受け付ける画像の形式と、ファイルの先頭に必ず現れるバイト列 */
const IMAGE_SIGNATURES: ReadonlyArray<{
  type: ImageFileType;
  signature: readonly number[];
}> = [
  {
    type: { ext: ".jpg", mime: "image/jpeg" },
    signature: [0xff, 0xd8, 0xff],
  },
  {
    type: { ext: ".png", mime: "image/png" },
    signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  },
  {
    // GIF87a
    type: { ext: ".gif", mime: "image/gif" },
    signature: [0x47, 0x49, 0x46, 0x38, 0x37, 0x61],
  },
  {
    // GIF89a
    type: { ext: ".gif", mime: "image/gif" },
    signature: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
  },
];

/** 判定に読む先頭のバイト数（最も長い印の長さ） */
const HEADER_LENGTH = Math.max(
  ...IMAGE_SIGNATURES.map(({ signature }) => signature.length)
);

/**
 * バイト列の先頭から画像の形式を判定する
 *
 * @param bytes - ファイルの先頭のバイト列
 * @returns 判定した形式。JPEG・PNG・GIF のどれでもなければ null
 */
export function detectImageType(bytes: Uint8Array): ImageFileType | null {
  const matched = IMAGE_SIGNATURES.find(({ signature }) =>
    signature.every((byte, index) => bytes[index] === byte)
  );
  return matched ? { ...matched.type } : null;
}

/**
 * ファイルの先頭を読んで画像の形式を判定する
 *
 * @param filePath - 判定するファイルのパス
 * @returns 判定した形式。JPEG・PNG・GIF のどれでもなければ null
 * @throws ファイルを開けない・読めない場合
 */
export async function detectImageFileType(
  filePath: string
): Promise<ImageFileType | null> {
  const handle = await fs.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(HEADER_LENGTH);
    const { bytesRead } = await handle.read(buffer, 0, HEADER_LENGTH, 0);
    return detectImageType(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}
