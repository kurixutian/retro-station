/**
 * Pure TypeScript VCDIFF (RFC 3284 / .xdelta) ROM patcher.
 * Supports VCD_SOURCE, VCD_TARGET, VCD_APPHEADER, VCD_ADLER32,
 * and the standard RFC 3284 default code table (ADD, COPY, RUN).
 */

import { computeCrc32, formatCrc32Hex, MAX_PATCHED_ROM_BYTES, type BpsPatchResult, type PatchApplyOptions } from './bpsPatcher.ts';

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
    while (true) {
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
  near = new Int32Array(4);
  same = new Int32Array(3 * 256);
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
    if (addr < 0) {
      throw new Error('Invalid xdelta patch: negative copy address.');
    }
    this.update(addr);
    return addr;
  }
}

export function applyXdeltaPatch(
  source: Uint8Array,
  patch: Uint8Array,
  options?: PatchApplyOptions
): BpsPatchResult {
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
      `Unsupported xdelta secondary compression (id=${secId}). Re-export the patch without secondary compression.`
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

  const windows: Uint8Array[] = [];
  let totalTargetLen = 0;
  const cache = new AddrCache();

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
    const winEnd = cur.pos + deltaLen;
    if (winEnd > cur.end) {
      throw new Error('Invalid xdelta patch: window delta exceeds file bounds.');
    }

    const targetWinLen = cur.readVarInt();
    if (totalTargetLen + targetWinLen > maxOut) {
      throw new Error(
        `Patched ROM size (${totalTargetLen + targetWinLen} bytes) exceeds safety limit (${maxOut} bytes).`
      );
    }

    const delIndicator = cur.readByte();
    if (delIndicator !== 0) {
      throw new Error(
        'Unsupported xdelta patch: compressed delta sections are not supported.'
      );
    }

    const dataLen = cur.readVarInt();
    const instLen = cur.readVarInt();
    const addrLen = cur.readVarInt();
    const expectedAdler = (winIndicator & VCD_ADLER32) !== 0 ? cur.readUint32BE() : null;

    const dataCur = new Cursor(cur.slice(dataLen));
    const instCur = new Cursor(cur.slice(instLen));
    const addrCur = new Cursor(cur.slice(addrLen));
    cur.pos = winEnd;

    const targetWin = new Uint8Array(targetWinLen);
    let targetPos = 0;
    cache.reset();

    // Pre-resolve VCD_TARGET segment if needed
    let targetSegBase: Uint8Array | null = null;
    if (hasTarget) {
      targetSegBase = new Uint8Array(srcSegLen);
      let rem = srcSegLen;
      let offset = srcSegPos;
      let dstOff = 0;
      let acc = 0;
      for (const w of windows) {
        if (rem <= 0) break;
        if (offset < acc + w.length) {
          const localStart = offset - acc;
          const take = Math.min(rem, w.length - localStart);
          targetSegBase.set(w.subarray(localStart, localStart + take), dstOff);
          dstOff += take;
          offset += take;
          rem -= take;
        }
        acc += w.length;
      }
    }

    const execOp = (type: number, rawSize: number, mode: number) => {
      if (type === OP_NOOP) return;
      const size = rawSize === 0 ? instCur.readVarInt() : rawSize;
      if (targetPos + size > targetWinLen) {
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
        const here = srcSegLen + targetPos;
        const addr = cache.decode(here, mode, addrCur);
        if (addr + size <= srcSegLen) {
          if (hasSource) {
            targetWin.set(source.subarray(srcSegPos + addr, srcSegPos + addr + size), targetPos);
          } else if (targetSegBase) {
            targetWin.set(targetSegBase.subarray(addr, addr + size), targetPos);
          } else {
            throw new Error('Invalid xdelta COPY from missing source segment.');
          }
          targetPos += size;
        } else {
          for (let i = 0; i < size; i++) {
            const p = addr + i;
            if (p < srcSegLen) {
              targetWin[targetPos++] = hasSource
                ? source[srcSegPos + p]
                : targetSegBase![p];
            } else {
              const tIdx = p - srcSegLen;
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

    if (targetPos !== targetWinLen) {
      throw new Error('Invalid xdelta patch: decoded window length mismatch.');
    }

    if (expectedAdler !== null) {
      const actualAdler = adler32(targetWin);
      if (actualAdler !== expectedAdler) {
        throw new Error(
          `xdelta checksum mismatch (expected 0x${expectedAdler.toString(16).toUpperCase().padStart(8, '0')}, got 0x${actualAdler.toString(16).toUpperCase().padStart(8, '0')}). This usually means the wrong base ROM or revision was selected.`
        );
      }
    }

    windows.push(targetWin);
    totalTargetLen += targetWinLen;
  }

  const patched = new Uint8Array(totalTargetLen);
  let outOffset = 0;
  for (const w of windows) {
    patched.set(w, outOffset);
    outOffset += w.length;
  }

  return {
    patched,
    metadata,
    sourceCrc32: formatCrc32Hex(computeCrc32(source)),
    targetCrc32: formatCrc32Hex(computeCrc32(patched)),
  };
}
