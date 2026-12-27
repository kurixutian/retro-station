import { computeCrc32, formatCrc32Hex } from './patchCommon.ts';

export type RomPlatform = 'gb' | 'gbc' | 'gba' | 'nds';

export interface RomHeaderInfo {
  platform: RomPlatform;
  headerTitle: string;
  gameCode: string | null;
  makerCode: string | null;
  revision: number;
  revisionLabel: string;
  hasRtc: boolean;
}

export interface RomIdentity extends RomHeaderInfo {
  fileSize: number;
  sha256: string;
  crc32: string;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

/**
 * Incremental FIPS 180-4 SHA-256 hasher supporting streaming 1MB file chunks
 * in both browser WebViews (including non-HTTPS contexts) and Node.js.
 */
export class Sha256Hasher {
  private h0 = 0x6a09e667;
  private h1 = 0xbb67ae85;
  private h2 = 0x3c6ef372;
  private h3 = 0xa54ff53a;
  private h4 = 0x510e527f;
  private h5 = 0x9b05688c;
  private h6 = 0x1f83d9ab;
  private h7 = 0x5be0cd19;
  private buf = new Uint8Array(64);
  private bufLen = 0;
  private totalBytes = 0;
  private w = new Uint32Array(64);

  update(chunk: Uint8Array): this {
    let offset = 0;
    const len = chunk.length;
    this.totalBytes += len;

    if (this.bufLen > 0 && this.bufLen + len >= 64) {
      const take = 64 - this.bufLen;
      this.buf.set(chunk.subarray(0, take), this.bufLen);
      this.compressBlock(this.buf, 0);
      this.bufLen = 0;
      offset += take;
    }

    while (offset + 64 <= len) {
      this.compressBlock(chunk, offset);
      offset += 64;
    }

    if (offset < len) {
      const rem = chunk.subarray(offset);
      this.buf.set(rem, this.bufLen);
      this.bufLen += rem.length;
    }
    return this;
  }

  digestHex(): string {
    const pad = new Uint8Array(128);
    pad.set(this.buf.subarray(0, this.bufLen), 0);
    let pLen = this.bufLen;
    pad[pLen++] = 0x80;

    const totalLen = pLen <= 56 ? 64 : 128;
    const totalBits = this.totalBytes * 8;
    const hiBits = Math.floor(totalBits / 0x100000000) >>> 0;
    const loBits = totalBits >>> 0;

    pad[totalLen - 8] = (hiBits >>> 24) & 0xff;
    pad[totalLen - 7] = (hiBits >>> 16) & 0xff;
    pad[totalLen - 6] = (hiBits >>> 8) & 0xff;
    pad[totalLen - 5] = hiBits & 0xff;
    pad[totalLen - 4] = (loBits >>> 24) & 0xff;
    pad[totalLen - 3] = (loBits >>> 16) & 0xff;
    pad[totalLen - 2] = (loBits >>> 8) & 0xff;
    pad[totalLen - 1] = loBits & 0xff;

    this.compressBlock(pad, 0);
    if (totalLen === 128) {
      this.compressBlock(pad, 64);
    }

    return [this.h0, this.h1, this.h2, this.h3, this.h4, this.h5, this.h6, this.h7]
      .map((v) => (v >>> 0).toString(16).padStart(8, '0'))
      .join('');
  }

  private compressBlock(block: Uint8Array, offset: number): void {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] =
        ((block[j] << 24) |
          (block[j + 1] << 16) |
          (block[j + 2] << 8) |
          block[j + 3]) >>>
        0;
    }
    for (let i = 16; i < 64; i++) {
      const x15 = w[i - 15];
      const s0 = rotr(x15, 7) ^ rotr(x15, 18) ^ (x15 >>> 3);
      const x2 = w[i - 2];
      const s1 = rotr(x2, 17) ^ rotr(x2, 19) ^ (x2 >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = this.h0;
    let b = this.h1;
    let c = this.h2;
    let d = this.h3;
    let e = this.h4;
    let f = this.h5;
    let g = this.h6;
    let h = this.h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    this.h0 = (this.h0 + a) >>> 0;
    this.h1 = (this.h1 + b) >>> 0;
    this.h2 = (this.h2 + c) >>> 0;
    this.h3 = (this.h3 + d) >>> 0;
    this.h4 = (this.h4 + e) >>> 0;
    this.h5 = (this.h5 + f) >>> 0;
    this.h6 = (this.h6 + g) >>> 0;
    this.h7 = (this.h7 + h) >>> 0;
  }
}

export function computeSha256Hex(bytes: Uint8Array): string {
  return new Sha256Hasher().update(bytes).digestHex();
}

export async function computeSha256HexAsync(
  bytes: Uint8Array,
  chunkSize = 1024 * 1024
): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    const view: Uint8Array<ArrayBuffer> =
      typeof SharedArrayBuffer !== 'undefined' && bytes.buffer instanceof SharedArrayBuffer
        ? new Uint8Array(bytes)
        : (bytes as Uint8Array<ArrayBuffer>);
    const digest = await subtle.digest('SHA-256', view);
    const out = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < out.length; i++) {
      hex += out[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  const hasher = new Sha256Hasher();
  const step = Math.max(65536, chunkSize);
  for (let offset = 0; offset < bytes.length; offset += step) {
    hasher.update(bytes.subarray(offset, Math.min(bytes.length, offset + step)));
    if (offset + step < bytes.length) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }
  return hasher.digestHex();
}

export async function computeSha256FromBlob(
  blob: Blob,
  chunkSize = 1024 * 1024
): Promise<string> {
  const hasher = new Sha256Hasher();
  const step = Math.max(65536, chunkSize);
  let offset = 0;
  while (offset < blob.size) {
    const slice = blob.slice(offset, Math.min(blob.size, offset + step));
    const chunk = new Uint8Array(await slice.arrayBuffer());
    hasher.update(chunk);
    offset += chunk.length || step;
  }
  return hasher.digestHex();
}

function readPrintableAscii(bytes: Uint8Array, start: number, endExclusive: number): string {
  let out = '';
  for (let i = start; i < endExclusive && i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0) break;
    if (b >= 0x20 && b <= 0x7e) {
      out += String.fromCharCode(b);
    }
  }
  return out.trim();
}

const GBA_RTC_PREFIXES = new Set(['AXV', 'AXP', 'BPE', 'U3I', 'U32', 'U33', 'BKA', 'BR4']);

function hasGbaSiiRtcSignature(bytes: Uint8Array): boolean {
  // ASCII "SIIRTC_V"
  const end = bytes.length - 8;
  for (let i = 0; i <= end; i++) {
    if (
      bytes[i] === 0x53 &&
      bytes[i + 1] === 0x49 &&
      bytes[i + 2] === 0x49 &&
      bytes[i + 3] === 0x52 &&
      bytes[i + 4] === 0x54 &&
      bytes[i + 5] === 0x43 &&
      bytes[i + 6] === 0x5f &&
      bytes[i + 7] === 0x56
    ) {
      return true;
    }
  }
  return false;
}

export function parseRomHeader(
  bytes: Uint8Array,
  platformHint?: string
): RomHeaderInfo {
  const hint = String(platformHint || '').toLowerCase();
  const isNdsHint =
    hint === 'nds' || hint === 'melonds' || hint === 'desmume' || hint === 'desmume2015';
  const hasNdsLogoChecksum =
    bytes.length >= 0x200 &&
    bytes[0x15c] === 0x56 &&
    bytes[0x15d] === 0xcf &&
    (bytes[0x012] === 0x00 || bytes[0x012] === 0x02 || bytes[0x012] === 0x03);

  if (isNdsHint || (!hint && hasNdsLogoChecksum)) {
    const headerTitle = bytes.length >= 0x00c ? readPrintableAscii(bytes, 0x000, 0x00c) : '';
    const rawCode = bytes.length >= 0x010 ? readPrintableAscii(bytes, 0x00c, 0x010) : '';
    const gameCode = /^[A-Z0-9]{4}$/.test(rawCode) ? rawCode : null;
    const rawMaker = bytes.length >= 0x012 ? readPrintableAscii(bytes, 0x010, 0x012) : '';
    const makerCode = /^[A-Z0-9]{2}$/.test(rawMaker) ? rawMaker : null;
    const revision = bytes.length > 0x01e ? bytes[0x01e] : 0;
    return {
      platform: 'nds',
      headerTitle,
      gameCode,
      makerCode,
      revision,
      revisionLabel: `1.${revision}`,
      hasRtc: true,
    };
  }

  const isGbaHint = hint === 'gba' || hint === 'mgba';
  const hasGbaFixedByte = bytes.length >= 0xc0 && bytes[0xb2] === 0x96;

  if (isGbaHint || (hasGbaFixedByte && !hint)) {
    const headerTitle = bytes.length >= 0xac ? readPrintableAscii(bytes, 0xa0, 0xac) : '';
    const rawCode = bytes.length >= 0xb0 ? readPrintableAscii(bytes, 0xac, 0xb0) : '';
    const gameCode = /^[A-Z0-9]{4}$/.test(rawCode) ? rawCode : null;
    const rawMaker = bytes.length >= 0xb2 ? readPrintableAscii(bytes, 0xb0, 0xb2) : '';
    const makerCode = /^[A-Z0-9]{2}$/.test(rawMaker) ? rawMaker : null;
    const revision = bytes.length > 0xbc ? bytes[0xbc] : 0;
    const hasRtc =
      Boolean(gameCode && GBA_RTC_PREFIXES.has(gameCode.slice(0, 3))) ||
      hasGbaSiiRtcSignature(bytes);
    return {
      platform: 'gba',
      headerTitle,
      gameCode,
      makerCode,
      revision,
      revisionLabel: `1.${revision}`,
      hasRtc,
    };
  }

  // GB / GBC header (0x0134..0x014F)
  const cgbFlag = bytes.length > 0x0143 ? bytes[0x0143] : 0;
  const isCgb = cgbFlag === 0x80 || cgbFlag === 0xc0 || hint === 'gbc';
  const platform: RomPlatform = isCgb ? 'gbc' : 'gb';
  const titleEnd = isCgb ? 0x013f : 0x0144;
  const headerTitle = bytes.length >= titleEnd ? readPrintableAscii(bytes, 0x0134, titleEnd) : '';
  const rawCgbCode =
    isCgb && bytes.length >= 0x0143 ? readPrintableAscii(bytes, 0x013f, 0x0143) : '';
  const gameCode = /^[A-Z0-9]{4}$/.test(rawCgbCode) ? rawCgbCode : null;
  const rawMaker = bytes.length >= 0x0146 ? readPrintableAscii(bytes, 0x0144, 0x0146) : '';
  const makerCode = /^[A-Z0-9]{2}$/.test(rawMaker) ? rawMaker : null;
  const cartType = bytes.length > 0x0147 ? bytes[0x0147] : 0;
  const hasRtc = cartType === 0x0f || cartType === 0x10;
  const revision = bytes.length > 0x014c ? bytes[0x014c] : 0;

  return {
    platform,
    headerTitle,
    gameCode,
    makerCode,
    revision,
    revisionLabel: `1.${revision}`,
    hasRtc,
  };
}

export function identifyRomBytes(
  bytes: Uint8Array,
  platformHint?: string
): RomIdentity {
  const header = parseRomHeader(bytes, platformHint);
  return {
    ...header,
    fileSize: bytes.byteLength,
    sha256: computeSha256Hex(bytes),
    crc32: formatCrc32Hex(computeCrc32(bytes)),
  };
}

export async function identifyRomBytesAsync(
  bytes: Uint8Array,
  platformHint?: string
): Promise<RomIdentity> {
  const header = parseRomHeader(bytes, platformHint);
  return {
    ...header,
    fileSize: bytes.byteLength,
    sha256: await computeSha256HexAsync(bytes),
    crc32: formatCrc32Hex(computeCrc32(bytes)),
  };
}
