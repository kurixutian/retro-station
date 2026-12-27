import test from 'node:test';
import assert from 'node:assert/strict';
import { applyXdeltaPatch } from '../src/services/xdeltaPatcher.ts';

function encodeVcdVarInt(value) {
  const bytes = [];
  let v = value;
  bytes.unshift(v & 0x7f);
  v = Math.floor(v / 128);
  while (v > 0) {
    bytes.unshift(0x80 | (v & 0x7f));
    v = Math.floor(v / 128);
  }
  return bytes;
}

function adler32BE(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  const val = ((b << 16) | a) >>> 0;
  return [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
}

function copyOp(mode, size) {
  if (size === 0) return 19 + mode * 16;
  return 19 + mode * 16 + (size - 3);
}

function addOp(size) {
  return size >= 1 && size <= 17 ? size + 1 : 1;
}

function buildVcdWindow({
  indicator = 0,
  srcSegLen = 0,
  srcSegPos = 0,
  targetWinLen,
  dataSec = [],
  instSec = [],
  addrSec = [],
  adlerBytes = null,
}) {
  const header = [];
  header.push(indicator);
  if (indicator & (0x01 | 0x02)) {
    header.push(...encodeVcdVarInt(srcSegLen));
    header.push(...encodeVcdVarInt(srcSegPos));
  }
  const deltaBody = [
    ...encodeVcdVarInt(targetWinLen),
    0x00, // delIndicator: uncompressed
    ...encodeVcdVarInt(dataSec.length),
    ...encodeVcdVarInt(instSec.length),
    ...encodeVcdVarInt(addrSec.length),
    ...(adlerBytes ? adlerBytes : []),
    ...dataSec,
    ...instSec,
    ...addrSec,
  ];
  return [...header, ...encodeVcdVarInt(deltaBody.length), ...deltaBody];
}

function buildVcdiff(windows, appHeader = '') {
  const metaBytes = Array.from(new TextEncoder().encode(appHeader));
  const out = [0xd6, 0xc3, 0xc4, 0x00];
  if (metaBytes.length > 0) {
    out.push(0x04, ...encodeVcdVarInt(metaBytes.length), ...metaBytes);
  } else {
    out.push(0x00);
  }
  for (const w of windows) out.push(...w);
  return new Uint8Array(out);
}

test('applyXdeltaPatch handles multi-window VCDIFF with VCD_SOURCE and VCD_ADLER32', () => {
  const source = new TextEncoder().encode('AAAABBBBCCCCDDDD');
  const win1Target = new TextEncoder().encode('AAAABBBB');
  const win2Target = new TextEncoder().encode('CCCC!DDDD');

  const w1 = buildVcdWindow({
    indicator: 0x01 | 0x04,
    srcSegLen: 8,
    srcSegPos: 0,
    targetWinLen: win1Target.length,
    instSec: [copyOp(0, 8)],
    addrSec: [...encodeVcdVarInt(0)],
    adlerBytes: adler32BE(win1Target),
  });

  const w2 = buildVcdWindow({
    indicator: 0x01 | 0x04,
    srcSegLen: 8,
    srcSegPos: 8,
    targetWinLen: win2Target.length,
    dataSec: [0x21], // '!'
    instSec: [copyOp(0, 4), addOp(1), copyOp(0, 4)],
    addrSec: [...encodeVcdVarInt(0), ...encodeVcdVarInt(4)],
    adlerBytes: adler32BE(win2Target),
  });

  const patch = buildVcdiff([w1, w2], 'multi-win');
  const res = applyXdeltaPatch(source, patch);
  assert.equal(new TextDecoder().decode(res.patched), 'AAAABBBBCCCC!DDDD');
  assert.equal(res.metadata, 'multi-win');
});

test('applyXdeltaPatch supports VCD_TARGET referencing previously decoded windows', () => {
  const source = new TextEncoder().encode('0123456789');
  const win1Target = new TextEncoder().encode('WXYZ_0123');
  const win2Target = new TextEncoder().encode('WXYZ_0123+');

  // Window 1: ADD "WXYZ_" + COPY 4 bytes from source[0]
  const w1 = buildVcdWindow({
    indicator: 0x01 | 0x04,
    srcSegLen: 10,
    srcSegPos: 0,
    targetWinLen: win1Target.length,
    dataSec: Array.from(new TextEncoder().encode('WXYZ_')),
    instSec: [addOp(5), copyOp(0, 4)],
    addrSec: [...encodeVcdVarInt(0)],
    adlerBytes: adler32BE(win1Target),
  });

  // Window 2: VCD_TARGET (0x02) copying 9 bytes from target[0..9], then ADD '+'
  const w2 = buildVcdWindow({
    indicator: 0x02 | 0x04,
    srcSegLen: win1Target.length,
    srcSegPos: 0,
    targetWinLen: win2Target.length,
    dataSec: [0x2b], // '+'
    instSec: [copyOp(0, 9), addOp(1)],
    addrSec: [...encodeVcdVarInt(0)],
    adlerBytes: adler32BE(win2Target),
  });

  const patch = buildVcdiff([w1, w2]);
  const res = applyXdeltaPatch(source, patch);
  assert.equal(new TextDecoder().decode(res.patched), 'WXYZ_0123WXYZ_0123+');
});

test('applyXdeltaPatch handles overlapping self-COPY within the same window', () => {
  const source = new Uint8Array(0);
  // Window: ADD "AB" (2 bytes), then COPY size=6 from addr=0 (target[0..2] overlapping -> "ABABAB")
  // Total = "ABABABAB" (8 bytes)
  const expected = new TextEncoder().encode('ABABABAB');
  const w1 = buildVcdWindow({
    indicator: 0x04, // no VCD_SOURCE/VCD_TARGET, srcSegLen=0
    targetWinLen: expected.length,
    dataSec: [0x41, 0x42],
    instSec: [addOp(2), copyOp(0, 6)],
    addrSec: [...encodeVcdVarInt(0)],
    adlerBytes: adler32BE(expected),
  });

  const patch = buildVcdiff([w1]);
  const res = applyXdeltaPatch(source, patch);
  assert.equal(new TextDecoder().decode(res.patched), 'ABABABAB');
});

test('applyXdeltaPatch decodes HERE, NEAR, and SAME address cache modes accurately', () => {
  const source = new TextEncoder().encode('0123456789ABCDEF');
  // 1) COPY 4 from source[4] using mode 0 (SELF): addr=4 -> near[0]=4, same[4]=4, emits "4567"
  //    (targetPos=4, here=16+4=20)
  // 2) COPY 4 using mode 1 (HERE): delta=16 -> addr=20-16=4 -> emits "4567"
  //    (near[1]=4, same[4]=4, targetPos=8, here=24)
  // 3) COPY 4 using mode 2 (NEAR[0]): delta=4 -> addr=near[0]+4=8 -> emits "89AB"
  //    (near[2]=8, same[8]=8, targetPos=12)
  // 4) COPY 4 using mode 6 (SAME[0]): byte=4 -> addr=same[4]=4 -> emits "4567"
  const expected = new TextEncoder().encode('4567456789AB4567');
  const w1 = buildVcdWindow({
    indicator: 0x01 | 0x04,
    srcSegLen: source.length,
    srcSegPos: 0,
    targetWinLen: expected.length,
    instSec: [
      copyOp(0, 4), // SELF -> addr 4
      copyOp(1, 4), // HERE -> 20 - 16 = 4
      copyOp(2, 4), // NEAR[0] -> 4 + 4 = 8
      copyOp(6, 4), // SAME[0] -> slot 4 -> addr 4
    ],
    addrSec: [
      ...encodeVcdVarInt(4),  // SELF
      ...encodeVcdVarInt(16), // HERE
      ...encodeVcdVarInt(4),  // NEAR[0]
      4,                      // SAME[0] raw byte index
    ],
    adlerBytes: adler32BE(expected),
  });

  const patch = buildVcdiff([w1]);
  const res = applyXdeltaPatch(source, patch);
  assert.equal(new TextDecoder().decode(res.patched), '4567456789AB4567');
});

test('applyXdeltaPatch rejects corrupt deltaLen smaller than window header', () => {
  const source = new TextEncoder().encode('ABCDEFGH');
  // Window claims deltaLen = 2, even though header alone (targetWinLen + delIndicator + 3 lens) needs >= 5 bytes
  const patch = new Uint8Array([
    0xd6, 0xc3, 0xc4, 0x00,
    0x00, // hdrIndicator
    0x01, // winIndicator: VCD_SOURCE
    ...encodeVcdVarInt(source.length),
    ...encodeVcdVarInt(0),
    ...encodeVcdVarInt(2), // corrupt deltaLen = 2
    ...encodeVcdVarInt(4), // targetWinLen
    0x00, // delIndicator
    ...encodeVcdVarInt(0), // dataLen
    ...encodeVcdVarInt(0), // instLen
    ...encodeVcdVarInt(0), // addrLen
  ]);

  assert.throws(
    () => applyXdeltaPatch(source, patch),
    /Invalid xdelta|unexpected end|window delta|bounds/i
  );
});

test('applyXdeltaPatch rejects 0-window VCDIFF file', () => {
  const source = new TextEncoder().encode('ABCD');
  const patch = buildVcdiff([]);
  assert.throws(() => applyXdeltaPatch(source, patch), /Invalid xdelta|no windows|0 windows|empty/i);
});

test('applyXdeltaPatch enforces maxOutputBytes cap', () => {
  const source = new TextEncoder().encode('ABCD');
  const target = new TextEncoder().encode('0123456789ABCDEF');
  const w1 = buildVcdWindow({
    indicator: 0x00,
    targetWinLen: target.length,
    dataSec: Array.from(target),
    instSec: [addOp(16)],
  });
  const patch = buildVcdiff([w1]);
  assert.throws(
    () => applyXdeltaPatch(source, patch, { maxOutputBytes: 8 }),
    /exceeds safety limit/i
  );
});
