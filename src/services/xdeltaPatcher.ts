/**
 * Pure TypeScript VCDIFF (RFC 3284 / .xdelta) ROM patcher.
 * Supports VCD_SOURCE, VCD_TARGET, VCD_APPHEADER, VCD_ADLER32,
 * and the standard RFC 3284 default code table (ADD, COPY, RUN).
 */

import {
  computeCrc32,
  formatCrc32Hex,
  MAX_PATCHED_ROM_BYTES,
  type PatchResult,
  type PatchApplyOptions,
} from './patchCommon.ts';

const VCD_DECOMPRESS = 0x01;
const VCD_CODETABLE = 0x02;
const VCD_APPHEADER = 0x04;

const VCD_SOURCE = 0x01;
const VCD_TARGET = 0x02;
const VCD_ADLER32 = 0x04;

const OP_NOOP = 0;
const OP_ADD = 1;
const OP_RUN = 2;
const OP_COPY = 3;

interface CodeEntry {
  type1: number;
  size1: number;
  mode1: number;
  type2: number;
  size2: number;
  mode2: number;
}

const DEFAULT_CODE_TABLE: CodeEntry[] = (() => {
  const table: CodeEntry[] = new Array(256);
  let idx = 0;

  // 0: RUN 0
  table[idx++] = { type1: OP_RUN, size1: 0, mode1: 0, type2: OP_NOOP, size2: 0, mode2: 0 };

  // 1..18: ADD 0, 1..17
  for (let size = 0; size <= 17; size++) {
    table[idx++] = { type1: OP_ADD, size1: size, mode1: 0, type2: OP_NOOP, size2: 0, mode2: 0 };
  }

  // 19..162: COPY (mode 0..8) x (size 0, 4..18)
  for (let mode = 0; mode <= 8; mode++) {
    table[idx++] = { type1: OP_COPY, size1: 0, mode1: mode, type2: OP_NOOP, size2: 0, mode2: 0 };
    for (let size = 4; size <= 18; size++) {
      table[idx++] = { type1: OP_COPY, size1: size, mode1: mode, type2: OP_NOOP, size2: 0, mode2: 0 };
    }
  }

  // 163..234: ADD (1..4) + COPY (4..6, mode 0..5)
  for (let mode = 0; mode <= 5; mode++) {
    for (let addSize = 1; addSize <= 4; addSize++) {
      for (let copySize = 4; copySize <= 6; copySize++) {
        table[idx++] = {
          type1: OP_ADD,
          size1: addSize,
          mode1: 0,
          type2: OP_COPY,
          size2: copySize,
          mode2: mode,
        };
      }
    }
  }

  // 235..246: ADD (1..4) + COPY (4, mode 6..8)
  for (let mode = 6; mode <= 8; mode++) {
    for (let addSize = 1; addSize <= 4; addSize++) {
      table[idx++] = {
        type1: OP_ADD,
        size1: addSize,
        mode1: 0,
        type2: OP_COPY,
        size2: 4,
        mode2: mode,
      };
    }
  }

  // 247..255: COPY (4, mode 0..8) + ADD (1)
  for (let mode = 0; mode <= 8; mode++) {
    table[idx++] = {
      type1: OP_COPY,
      size1: 4,
      mode1: mode,
      type2: OP_ADD,
      size2: 1,
      mode2: 0,
    };
  }

  return table;
})();

class Cursor {
  buf: Uint8Array;
  pos: number;
  end: number;

  constructor(buf: Uint8Array, start = 0, end = buf.length) {
    this.buf = buf;
    this.pos = start;
    this.end = end;
  }

  readByte(): number {
    if (this.pos >= this.end) {
      throw new Error('Invalid xdelta patch: unexpected end of data.');
    }
    return this.buf[this.pos++];
  }

  readVarInt(): number {
    let val = 0;
    let steps = 0;
    while (true) {
      if (++steps > 9) {
        throw new Error('Invalid xdelta patch: varint overflow.');
      }
      const b = this.readByte();
      val = val * 128 + (b & 0x7f);
      if (val > Number.MAX_SAFE_INTEGER) {
        throw new Error('Invalid xdelta patch: integer overflow.');
      }
      if ((b & 0x80) === 0) break;
    }
    return val;
  }

  readUint32BE(): number {
    if (this.pos + 4 > this.end) {
      throw new Error('Invalid xdelta patch: unexpected end of checksum.');
    }
    const v =
      ((this.buf[this.pos] << 24) |
        (this.buf[this.pos + 1] << 16) |
        (this.buf[this.pos + 2] << 8) |
        this.buf[this.pos + 3]) >>>
      0;
    this.pos += 4;
    return v;
  }

  slice(len: number): Uint8Array {
    if (this.pos + len > this.end) {
      throw new Error('Invalid xdelta patch: section exceeds file bounds.');
    }
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; ) {
    let chunk = Math.min(5552, bytes.length - i);
    while (chunk-- > 0) {
      a += bytes[i++];
      b += a;
    }
    a %= MOD;
    b %= MOD;
  }
  return ((b << 16) | a) >>> 0;
}

class AddrCache {
  near = new Float64Array(4);
  same = new Float64Array(3 * 256);
  nextSlot = 0;

  reset() {
    this.near.fill(0);
    this.same.fill(0);
    this.nextSlot = 0;
  }

  update(addr: number) {
    this.near[this.nextSlot] = addr;
    this.nextSlot = (this.nextSlot + 1) & 3;
    this.same[addr % (3 * 256)] = addr;
  }

  decode(here: number, mode: number, addrCur: Cursor): number {
    let addr: number;
    if (mode === 0) {
      addr = addrCur.readVarInt();
    } else if (mode === 1) {
      addr = here - addrCur.readVarInt();
    } else if (mode >= 2 && mode <= 5) {
      addr = this.near[mode - 2] + addrCur.readVarInt();
    } else if (mode >= 6 && mode <= 8) {
      const m = mode - 6;
      addr = this.same[m * 256 + addrCur.readByte()];
    } else {
      throw new Error(`Invalid xdelta address mode: ${mode}`);
    }
    if (!Number.isSafeInteger(addr) || addr < 0 || addr >= here) {
      throw new Error('Invalid xdelta patch: copy address out of range.');
    }
    this.update(addr);
    return addr;
  }
}

interface ParsedWindow {
  hasSource: boolean;
  hasTarget: boolean;
  srcSegLen: number;
  srcSegPos: number;
  targetWinStart: number;
  targetWinLen: number;
  expectedAdler: number | null;
  dataSlice: Uint8Array;
  instSlice: Uint8Array;
  addrSlice: Uint8Array;
}

export function applyXdeltaPatch(
  source: Uint8Array,
  patch: Uint8Array,
  options?: PatchApplyOptions
): PatchResult {
  if (patch.length < 5) {
    throw new Error('Invalid xdelta patch: file is too small.');
  }
  if (patch[0] !== 0xd6 || patch[1] !== 0xc3 || patch[2] !== 0xc4) {
    throw new Error('Invalid xdelta patch: missing VCDIFF magic header.');
  }
  if (patch[3] !== 0x00) {
    throw new Error(`Unsupported xdelta VCDIFF version: ${patch[3]}`);
  }

  const maxOut = options?.maxOutputBytes ?? MAX_PATCHED_ROM_BYTES;
  const cur = new Cursor(patch, 4, patch.length);
  const hdrIndicator = cur.readByte();

  if (hdrIndicator & VCD_DECOMPRESS) {
    const secId = cur.readByte();
    throw new Error(
      `Unsupported xdelta secondary compression (id=${secId}: DJW/FGK/LZMA). Re-export the patch without secondary compression (e.g. xdelta3 -S none).`
    );
  }
  if (hdrIndicator & VCD_CODETABLE) {
    throw new Error('Unsupported xdelta patch: custom VCDIFF code tables are not supported.');
  }

  let metadata = '';
  if (hdrIndicator & VCD_APPHEADER) {
    const appLen = cur.readVarInt();
    const appBytes = cur.slice(appLen);
    try {
      metadata = new TextDecoder().decode(appBytes);
    } catch {
      metadata = '';
    }
  }

  // Pass 1: parse & bound-check all window headers with zero-copy subarrays
  const parsedWindows: ParsedWindow[] = [];
  let totalTargetLen = 0;

  while (cur.pos < cur.end) {
    const winIndicator = cur.readByte();
    let srcSegLen = 0;
    let srcSegPos = 0;
    const hasSource = (winIndicator & VCD_SOURCE) !== 0;
    const hasTarget = (winIndicator & VCD_TARGET) !== 0;

    if (hasSource && hasTarget) {
      throw new Error('Invalid xdelta window: both VCD_SOURCE and VCD_TARGET set.');
    }
    if (hasSource || hasTarget) {
      srcSegLen = cur.readVarInt();
      srcSegPos = cur.readVarInt();
      if (hasSource && srcSegPos + srcSegLen > source.length) {
        throw new Error(
          'Source ROM is smaller than expected by this xdelta patch (wrong base ROM or revision).'
        );
      }
      if (hasTarget && srcSegPos + srcSegLen > totalTargetLen) {
        throw new Error('Invalid xdelta window: VCD_TARGET segment out of range.');
      }
    }

    const deltaLen = cur.readVarInt();
    const winCur = new Cursor(cur.slice(deltaLen));

    const targetWinLen = winCur.readVarInt();
    const nextTotal = totalTargetLen + targetWinLen;
    if (!Number.isSafeInteger(nextTotal) || nextTotal > maxOut) {
      throw new Error(
        `Patched ROM size (${nextTotal} bytes) exceeds safety limit (${maxOut} bytes).`
      );
    }

    const delIndicator = winCur.readByte();
    if (delIndicator !== 0) {
      throw new Error(
        'Unsupported xdelta patch: compressed delta sections are not supported (re-export with xdelta3 -S none).'
      );
    }

    const dataLen = winCur.readVarInt();
    const instLen = winCur.readVarInt();
    const addrLen = winCur.readVarInt();
    const expectedAdler = (winIndicator & VCD_ADLER32) !== 0 ? winCur.readUint32BE() : null;

    const dataSlice = winCur.slice(dataLen);
    const instSlice = winCur.slice(instLen);
    const addrSlice = winCur.slice(addrLen);
    if (winCur.pos !== winCur.end) {
      throw new Error('Invalid xdelta patch: window delta length mismatch.');
    }

    parsedWindows.push({
      hasSource,
      hasTarget,
      srcSegLen,
      srcSegPos,
      targetWinStart: totalTargetLen,
      targetWinLen,
      expectedAdler,
      dataSlice,
      instSlice,
      addrSlice,
    });
    totalTargetLen = nextTotal;
  }

  if (parsedWindows.length === 0) {
    throw new Error('Invalid xdelta patch: patch contains no windows.');
  }

  // Pass 2: single allocation, decode each window directly into its target slice
  const patched = new Uint8Array(totalTargetLen);
  const cache = new AddrCache();

  for (const w of parsedWindows) {
    const dataCur = new Cursor(w.dataSlice);
    const instCur = new Cursor(w.instSlice);
    const addrCur = new Cursor(w.addrSlice);
    const targetWin = patched.subarray(w.targetWinStart, w.targetWinStart + w.targetWinLen);
    const targetSegBase = w.hasTarget
      ? patched.subarray(w.srcSegPos, w.srcSegPos + w.srcSegLen)
      : null;

    let targetPos = 0;
    cache.reset();

    const execOp = (type: number, rawSize: number, mode: number) => {
      if (type === OP_NOOP) return;
      const size = rawSize === 0 ? instCur.readVarInt() : rawSize;
      if (targetPos + size > w.targetWinLen) {
        throw new Error('Invalid xdelta patch: instruction writes past window end.');
      }

      if (type === OP_ADD) {
        const bytes = dataCur.slice(size);
        targetWin.set(bytes, targetPos);
        targetPos += size;
      } else if (type === OP_RUN) {
        const b = dataCur.readByte();
        targetWin.fill(b, targetPos, targetPos + size);
        targetPos += size;
      } else if (type === OP_COPY) {
        const here = w.srcSegLen + targetPos;
        const addr = cache.decode(here, mode, addrCur);
        if (addr + size <= w.srcSegLen) {
          if (w.hasSource) {
            targetWin.set(source.subarray(w.srcSegPos + addr, w.srcSegPos + addr + size), targetPos);
          } else if (targetSegBase) {
            targetWin.set(targetSegBase.subarray(addr, addr + size), targetPos);
          } else {
            throw new Error('Invalid xdelta COPY from missing source segment.');
          }
          targetPos += size;
        } else {
          for (let i = 0; i < size; i++) {
            const p = addr + i;
            if (p < w.srcSegLen) {
              targetWin[targetPos++] = w.hasSource
                ? source[w.srcSegPos + p]
                : targetSegBase![p];
            } else {
              const tIdx = p - w.srcSegLen;
              if (tIdx >= targetPos) {
                throw new Error('Invalid xdelta COPY past current target position.');
              }
              targetWin[targetPos++] = targetWin[tIdx];
            }
          }
        }
      }
    };

    while (instCur.pos < instCur.end) {
      const code = instCur.readByte();
      const entry = DEFAULT_CODE_TABLE[code];
      execOp(entry.type1, entry.size1, entry.mode1);
      execOp(entry.type2, entry.size2, entry.mode2);
    }

    if (targetPos !== w.targetWinLen) {
      throw new Error('Invalid xdelta patch: decoded window length mismatch.');
    }

    if (w.expectedAdler !== null) {
      const actualAdler = adler32(targetWin);
      if (actualAdler !== w.expectedAdler) {
        throw new Error(
          `xdelta checksum mismatch (expected 0x${w.expectedAdler.toString(16).toUpperCase().padStart(8, '0')}, got 0x${actualAdler.toString(16).toUpperCase().padStart(8, '0')}). This usually means the wrong base ROM or revision was selected.`
        );
      }
    }
  }

  return {
    patched,
    metadata,
    sourceCrc32: formatCrc32Hex(computeCrc32(source)),
    targetCrc32: formatCrc32Hex(computeCrc32(patched)),
  };
}
