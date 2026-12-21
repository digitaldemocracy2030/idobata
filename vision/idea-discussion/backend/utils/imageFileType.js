import fs from "node:fs/promises";

// 受け付ける画像の形式。クライアントが送る Content-Type やファイル名は信用せず、
// ファイルの先頭のバイト（マジックナンバー）だけで判定する。
const IMAGE_TYPES = [
  {
    ext: ".jpg",
    mime: "image/jpeg",
    signature: [0xff, 0xd8, 0xff],
  },
  {
    ext: ".png",
    mime: "image/png",
    signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  },
  {
    ext: ".gif",
    mime: "image/gif",
    signature: [0x47, 0x49, 0x46, 0x38, 0x37, 0x61], // GIF87a
  },
  {
    ext: ".gif",
    mime: "image/gif",
    signature: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61], // GIF89a
  },
];

const HEADER_LENGTH = Math.max(...IMAGE_TYPES.map((t) => t.signature.length));

/**
 * バイト列の先頭から画像の形式を判定する
 * @param {Uint8Array} bytes - ファイルの先頭のバイト列
 * @returns {{ext: string, mime: string} | null} 判定した形式。対応しない形式なら null
 */
export function detectImageType(bytes) {
  if (!bytes) return null;
  const type = IMAGE_TYPES.find(({ signature }) =>
    signature.every((byte, i) => bytes[i] === byte)
  );
  return type ? { ext: type.ext, mime: type.mime } : null;
}

/**
 * ファイルの先頭を読んで画像の形式を判定する
 * @param {string} filePath - 判定するファイルのパス
 * @returns {Promise<{ext: string, mime: string} | null>} 判定した形式。対応しない形式なら null
 */
export async function detectImageFileType(filePath) {
  const handle = await fs.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(HEADER_LENGTH);
    const { bytesRead } = await handle.read(buffer, 0, HEADER_LENGTH, 0);
    return detectImageType(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}
