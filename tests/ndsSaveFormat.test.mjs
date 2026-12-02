import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DSV_FOOTER_BYTES,
  isDsv,
  dsvToRawSrm,
  rawSrmToDsv,
} from '../src/services/emulator/ndsSaveFormat.ts';

function makePatternSave(size) {
  const buf = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    buf[i] = (i * 31 + 7) & 0xff;
  }
  return buf;
}

test('rawSrmToDsv appends exact 122-byte DeSmuME footer and round-trips standard sizes', () => {
  const sizes = [512, 8 * 1024, 32 * 1024, 64 * 1024, 256 * 1024, 512 * 1024];
  for (const size of sizes) {
    const raw = makePatternSave(size);
    assert.equal(isDsv(raw), false);

    const dsv = rawSrmToDsv(raw);
    assert.equal(dsv.length, size + DSV_FOOTER_BYTES);
    assert.equal(isDsv(dsv), true);

    const footerStr = new TextDecoder().decode(dsv.slice(size, size + 82));
    assert.equal(
      footerStr,
      '|<--Snip above here to create a raw sav by excluding this DeSmuME savedata footer:'
    );

    const cookieStr = new TextDecoder().decode(dsv.slice(dsv.length - 16));
    assert.equal(cookieStr, '|-DESMUME SAVE-|');

    const view = new DataView(dsv.buffer, dsv.byteOffset + size + 82, 24);
    assert.equal(view.getUint32(0, true), size);   // size
    assert.equal(view.getUint32(4, true), size);   // padSize
    assert.equal(view.getUint32(16, true), size);  // mem_size
    assert.equal(view.getUint32(20, true), 0);     // version

    const back = dsvToRawSrm(dsv);
    assert.equal(back.length, size);
    assert.deepEqual(back, raw);
  }
});

test('128 KiB (1 Mbit) raw save pads with 0xFF to 256 KiB in .dsv and preserves data', () => {
  const raw128 = makePatternSave(128 * 1024);
  const dsv = rawSrmToDsv(raw128);
  assert.equal(dsv.length, 256 * 1024 + DSV_FOOTER_BYTES);
  assert.equal(isDsv(dsv), true);

  const unwrapped = dsvToRawSrm(dsv);
  assert.equal(unwrapped.length, 256 * 1024);
  assert.deepEqual(unwrapped.slice(0, 128 * 1024), raw128);
  for (let i = 128 * 1024; i < 256 * 1024; i++) {
    assert.equal(unwrapped[i], 0xff);
  }
});

test('dsvToRawSrm and rawSrmToDsv are idempotent for valid inputs', () => {
  const heartGoldRaw = makePatternSave(512 * 1024);
  assert.deepEqual(dsvToRawSrm(heartGoldRaw), heartGoldRaw);

  const dsv = rawSrmToDsv(heartGoldRaw);
  assert.deepEqual(rawSrmToDsv(dsv), dsv);
});

test('fail-closed on empty, unrecognized size, or corrupt/truncated .dsv footer', () => {
  assert.throws(() => dsvToRawSrm(new Uint8Array(0)));
  assert.throws(() => dsvToRawSrm(new Uint8Array(1234)));
  assert.throws(() => rawSrmToDsv(new Uint8Array(1234)));

  const dsv = rawSrmToDsv(makePatternSave(64 * 1024));
  // Corrupt version != 0
  const badVersion = dsv.slice();
  new DataView(badVersion.buffer, badVersion.byteOffset + 64 * 1024 + 82, 24).setUint32(20, 1, true);
  assert.throws(() => dsvToRawSrm(badVersion));

  // Corrupt padSize > payload
  const badPad = dsv.slice();
  new DataView(badPad.buffer, badPad.byteOffset + 64 * 1024 + 82, 24).setUint32(4, 128 * 1024, true);
  assert.throws(() => dsvToRawSrm(badPad));
});

test('isValidMelonDsState accepts MELN v14 header and rejects corrupt or mismatched states', async () => {
  const { isValidMelonDsState } = await import('../src/services/emulator/wasmMelonNds.ts');
  const valid = new Uint8Array(64);
  valid.set([0x4d, 0x45, 0x4c, 0x4e], 0); // MELN
  new DataView(valid.buffer).setUint16(4, 14, true);
  assert.equal(isValidMelonDsState(valid), true);

  const badMagic = valid.slice();
  badMagic[0] = 0x58;
  assert.equal(isValidMelonDsState(badMagic), false);

  const badVersion = valid.slice();
  new DataView(badVersion.buffer).setUint16(4, 13, true);
  assert.equal(isValidMelonDsState(badVersion), false);

  assert.equal(isValidMelonDsState(new Uint8Array(8)), false);
  assert.equal(isValidMelonDsState(null), false);
});

test('packMelonAudioSamples converts interleaved int16 stereo frames to clamped Float32Array', async () => {
  const { packMelonAudioSamples } = await import('../src/services/emulator/wasmMelonNds.ts');
  const heap16 = new Int16Array([0, 0, 16384, -16384, 32767, -32768]);
  const packed = packMelonAudioSamples(heap16, 4, 2); // start at byte offset 4 (index 2), 2 stereo frames = 4 samples
  assert.equal(packed instanceof Float32Array, true);
  assert.equal(packed.length, 4);
  assert.ok(Math.abs(packed[0] - 0.5) < 1e-5);
  assert.ok(Math.abs(packed[1] + 0.5) < 1e-5);
  assert.ok(packed[2] <= 1 && packed[2] > 0.99);
  assert.equal(packed[3], -1);
});

test('DEFAULT_NDS_PAD_LAYOUT centers 2-btn transport, avoids overlaps, and isolates NDS persistence', async () => {
  const {
    DEFAULT_NDS_PAD_LAYOUT,
    DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT,
    getDefaultPadLayout,
    loadPadLayout,
    savePadLayout,
  } = await import('../src/constants/controls.ts');

  assert.equal(DEFAULT_NDS_PAD_LAYOUT.transport.x, 0.5);
  assert.ok(DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.transport.x < 0.25);
  assert.ok(DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.transport.y < DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.btnL.y);
  assert.equal(DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.btnL.y, DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.btnR.y);
  assert.equal(DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.dpad.y, DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.actions.y);
  assert.equal(DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.select.y, DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.start.y);
  assert.ok(DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.dpad.y > DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.btnL.y);
  assert.ok(DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.select.y > DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT.dpad.y);
  assert.equal(getDefaultPadLayout(false, 'nds'), DEFAULT_NDS_PAD_LAYOUT);
  assert.notEqual(getDefaultPadLayout(false, 'default'), DEFAULT_NDS_PAD_LAYOUT);

  // Verify portrait row separation (top L/2-Btn/R, mid D-Pad/ABXY, bottom Select/Start) with non-overlapping boxes
  const W = 375;
  const H = 310;
  const box = (id, w, h) => {
    const g = DEFAULT_NDS_PAD_LAYOUT[id];
    const hw = (w * g.s) / 2;
    const hh = (h * g.s) / 2;
    const cx = g.x * W;
    const cy = g.y * H;
    return { l: cx - hw, r: cx + hw, t: cy - hh, b: cy + hh };
  };
  const overlaps = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;

  const btnL = box('btnL', 64, 36);
  const transport = box('transport', 156, 36);
  const btnR = box('btnR', 64, 36);
  const dpad = box('dpad', 116, 116);
  const actions = box('actions', 124, 124);
  const select = box('select', 60, 32);
  const start = box('start', 60, 32);

  assert.equal(overlaps(btnL, transport), false);
  assert.equal(overlaps(transport, btnR), false);
  assert.equal(overlaps(btnL, dpad), false);
  assert.equal(overlaps(transport, dpad), false);
  assert.equal(overlaps(transport, actions), false);
  assert.equal(overlaps(btnR, actions), false);
  assert.equal(overlaps(dpad, select), false);
  assert.equal(overlaps(actions, start), false);
  assert.equal(overlaps(select, start), false);

  // Verify localStorage isolation between NDS and non-NDS layouts
  const store = new Map();
  const prevLs = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    const customNds = { ...DEFAULT_NDS_PAD_LAYOUT, screen: { x: 0.5, y: 0.35, s: 0.9 } };
    savePadLayout(false, 1, customNds, 'nds');
    const loadedNds = loadPadLayout(false, 1, 'nds');
    const loadedDefault = loadPadLayout(false, 1, 'default');
    assert.equal(loadedNds.screen.y, 0.35);
    assert.notEqual(loadedDefault.screen.y, 0.35);
    assert.equal(store.has('retro_nds_pad_layout_portrait_1'), true);
    assert.equal(store.has('retro_pad_layout_portrait_1'), false);
  } finally {
    globalThis.localStorage = prevLs;
  }
});

test('mirrorPadPosition mirrors L<->R and Select<->Start symmetrically with clamping, leaving D-Pad/ABXY unaffected', async () => {
  const { getMirroredPartner, mirrorPadPosition } = await import('../src/constants/controls.ts');

  assert.equal(getMirroredPartner('btnL'), 'btnR');
  assert.equal(getMirroredPartner('btnR'), 'btnL');
  assert.equal(getMirroredPartner('select'), 'start');
  assert.equal(getMirroredPartner('start'), 'select');
  assert.equal(getMirroredPartner('dpad'), undefined);
  assert.equal(getMirroredPartner('actions'), undefined);

  const lr = mirrorPadPosition('btnL', 0.12, 0.4);
  assert.equal(lr.x, 0.12);
  assert.equal(lr.y, 0.4);
  assert.equal(lr.partnerId, 'btnR');
  assert.equal(lr.partnerX, 0.88);
  assert.equal(lr.partnerY, 0.4);

  const clamped = mirrorPadPosition('select', 0.75, 0.9);
  assert.equal(clamped.x, 0.46);
  assert.equal(clamped.partnerId, 'start');
  assert.equal(clamped.partnerX, 0.54);

  const dpad = mirrorPadPosition('dpad', 0.2, 0.6);
  assert.equal(dpad.partnerId, undefined);
  assert.equal(dpad.x, 0.2);
  assert.equal(dpad.y, 0.6);
});
