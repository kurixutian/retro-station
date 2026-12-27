/**
 * Shared leaf utilities for ROM patchers (BPS, UPS, VCDIFF/xdelta) and
 * ROM identity/archive helpers. Kept dependency-free to prevent circular
 * ESM imports between patchers.
 */

export const MAX_PATCHED_ROM_BYTES = 512 * 1024 * 1024; // 512 MB hard safety ceiling (supports NDS ROMs)

export interface PatchResult {
  patched: Uint8Array;
  metadata: string;
  sourceCrc32: string;
  targetCrc32: string;
}

export interface PatchApplyOptions {
  maxOutputBytes?: number;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function formatCrc32Hex(crc: number): string {
  return '0x' + (crc >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/**
 * Reads a Beat/BPS/UPS variable-length integer with overflow protection.
 */
export function readVarInt(
  buf: Uint8Array,
  offset: number,
  end: number,
  formatName = 'patch'
): { value: number; nextOffset: number } {
  let data = 0;
  let shift = 1;
  let steps = 0;
  while (true) {
    if (offset >= end) {
      throw new Error(`Invalid ${formatName} patch: unexpected end of patch stream.`);
    }
    if (++steps > 8) {
      throw new Error(`Invalid ${formatName} patch: varint overflow.`);
    }
    const x = buf[offset++];
    data += (x & 0x7f) * shift;
    if (!Number.isSafeInteger(data)) {
      throw new Error(`Invalid ${formatName} patch: varint overflow.`);
    }
    if (x & 0x80) break;
    shift *= 128;
    data += shift;
    if (!Number.isSafeInteger(data)) {
      throw new Error(`Invalid ${formatName} patch: varint overflow.`);
    }
  }
  return { value: data, nextOffset: offset };
}

export async function toBytes(
  fileOrBytes: File | Blob | ArrayBuffer | Uint8Array
): Promise<Uint8Array> {
  if (fileOrBytes instanceof Uint8Array) return fileOrBytes;
  if (fileOrBytes instanceof ArrayBuffer) return new Uint8Array(fileOrBytes);
  return new Uint8Array(await fileOrBytes.arrayBuffer());
}
