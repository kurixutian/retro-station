import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { dsvToRawSrm, rawSrmToDsv, DSV_FOOTER_BYTES } from '../src/services/emulator/ndsSaveFormat.ts';
import { isZipBuffer } from '../src/services/romArchive.ts';
import { parseRomHeader, computeSha256Hex } from '../src/services/romIdentity.ts';
import { computeCanonicalManifestSha256 } from '../src/services/profileManager.ts';
import { applySettingsSnapshot } from '../src/services/cloud/settingsSync.ts';
import { packMelonAudioSamples, isValidMelonDsState } from '../src/services/emulator/wasmMelonNds.ts';

function withMockLocalStorage(initial, fn) {
  const map = new Map(Object.entries(initial));
  const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    },
  });
  try {
    return fn(map);
  } finally {
    if (origDesc) Object.defineProperty(globalThis, 'localStorage', origDesc);
    else delete globalThis.localStorage;
  }
}

test('dsvToRawSrm validates strict footer bounds and returns non-aliasing copy', () => {
  const raw = new Uint8Array(64 * 1024);
  raw[0] = 0x42;
  raw[123] = 0x99;

  // Non-DSV raw input returns a separate copy (non-aliasing)
  const rawCopy = dsvToRawSrm(raw);
  assert.notEqual(rawCopy.buffer, raw.buffer);
  rawCopy[0] = 0xff;
  assert.equal(raw[0], 0x42);

  // Valid DSV round-trips cleanly and returns non-aliasing copy
  const dsv = rawSrmToDsv(raw);
  assert.equal(dsv.length, raw.length + DSV_FOOTER_BYTES);
  const extracted = dsvToRawSrm(dsv);
  assert.notEqual(extracted.buffer, dsv.buffer);
  assert.equal(extracted.length, raw.length);
  assert.equal(extracted[123], 0x99);
  extracted[123] = 0x00;
  assert.equal(dsv[123], 0x99);

  // Reject corrupt footer text
  const badText = new Uint8Array(dsv);
  badText[raw.length + 5] ^= 0xff;
  assert.throws(() => dsvToRawSrm(badText), /footer text/i);

  // Reject corrupt footer padSize / memSize
  const badMeta = new Uint8Array(dsv);
  const view = new DataView(badMeta.buffer, raw.length + 82, 24);
  view.setUint32(4, 32 * 1024, true); // mismatch padSize vs footerStart
  assert.throws(() => dsvToRawSrm(badMeta), /bounds/i);

  // Reject unrecognized raw size
  assert.throws(() => dsvToRawSrm(new Uint8Array(1234)), /Unrecognized raw NDS save size/i);
});

test('isZipBuffer accepts valid ZIP signatures and rejects invalid mixed PK headers', () => {
  assert.equal(isZipBuffer(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), true); // local file header
  assert.equal(isZipBuffer(new Uint8Array([0x50, 0x4b, 0x05, 0x06])), true); // EOCD
  assert.equal(isZipBuffer(new Uint8Array([0x50, 0x4b, 0x07, 0x08])), true); // spanned/data descriptor
  assert.equal(isZipBuffer(new Uint8Array([0x50, 0x4b, 0x03, 0x06])), false); // invalid combo
  assert.equal(isZipBuffer(new Uint8Array([0x50, 0x4b, 0x05, 0x04])), false); // invalid combo
  assert.equal(isZipBuffer(new Uint8Array([0x50, 0x4b, 0x03])), false); // too short
});

test('parseRomHeader extracts NDS NTR title, gameCode, makerCode, and revision', () => {
  const nds = new Uint8Array(0x200);
  const title = 'POKEMON B2';
  for (let i = 0; i < title.length; i++) nds[i] = title.charCodeAt(i);
  const gameCode = 'IREO';
  for (let i = 0; i < 4; i++) nds[0x0c + i] = gameCode.charCodeAt(i);
  nds[0x10] = '0'.charCodeAt(0);
  nds[0x11] = '1'.charCodeAt(0);
  nds[0x1e] = 2; // ROM version/revision

  const header = parseRomHeader(nds, 'nds');
  assert.equal(header.platform, 'nds');
  assert.equal(header.headerTitle, 'POKEMON B2');
  assert.equal(header.gameCode, 'IREO');
  assert.equal(header.makerCode, '01');
  assert.equal(header.revision, 2);
});

test('computeCanonicalManifestSha256 detects tampering in constraints and scenes', () => {
  const base = {
    schemaVersion: 1,
    packId: 'test-pack',
    gameId: 'test-game',
    platform: 'gba',
    version: '1.0.0',
    tier: 'hd2d',
    dependsOn: [],
    constraints: { maxShadowSize: 1024 },
    assets: [
      {
        id: 'geom',
        kind: 'geometry',
        path: 'scene.json',
        format: 'json',
        sha256: computeSha256Hex(new Uint8Array([1, 2, 3])),
        byteLength: 3,
      },
    ],
    scenes: [
      {
        sceneId: 'scene-1',
        label: 'Courtyard',
        geometryAssetId: 'geom',
      },
    ],
  };

  const baseHash = computeCanonicalManifestSha256(base);
  const tamperedConstraints = {
    ...base,
    constraints: { maxShadowSize: 4096 },
  };
  const tamperedScenes = {
    ...base,
    scenes: [{ ...base.scenes[0], label: 'Tampered Courtyard' }],
  };

  assert.notEqual(
    computeCanonicalManifestSha256(tamperedConstraints),
    baseHash,
    'constraints tampering must change canonical manifest SHA-256'
  );
  assert.notEqual(
    computeCanonicalManifestSha256(tamperedScenes),
    baseHash,
    'scenes tampering must change canonical manifest SHA-256'
  );
});

test('backup settings allowlist blocks retro_google_token injection while allowing valid theme keys', () => {
  withMockLocalStorage({ retro_theme: '"crt"' }, (map) => {
    const changed = applySettingsSnapshot({
      retro_google_token: '{"accessToken":"evil"}',
      retro_google_client_id: 'evil-client',
      retro_sync_roms: '0',
      retro_theme: '"emerald"',
    });
    assert.equal(changed, true);
    assert.equal(map.get('retro_theme'), '"emerald"');
    assert.equal(map.get('retro_google_token'), undefined);
    assert.equal(map.get('retro_google_client_id'), undefined);
    assert.equal(map.get('retro_sync_roms'), undefined);
  });
});

test('wasmMelonNds helpers validate state header and clamp PCM audio packing', () => {
  const valid = new Uint8Array(16);
  valid.set([0x4d, 0x45, 0x4c, 0x4e, 14, 0], 0);
  assert.equal(isValidMelonDsState(valid), true);
  assert.equal(isValidMelonDsState(new Uint8Array([0x4d, 0x45, 0x4c, 0x4e, 13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), false);
  assert.equal(isValidMelonDsState(new Uint8Array(8)), false);

  const heap16 = new Int16Array([0, 32767, -32768, 16384]);
  const packed = packMelonAudioSamples(heap16, 0, 2);
  assert.equal(packed.length, 4);
  assert.equal(packed[0], 0);
  assert.ok(packed[1] > 0.99 && packed[1] <= 1);
  assert.equal(packed[2], -1);
  assert.equal(packed[3], 0.5);
});

test('audio-worklet.js ring buffer handles underrun silence, clear, and overflow safely', () => {
  const src = fs.readFileSync(path.resolve('public/melonds/audio-worklet.js'), 'utf8');
  let RegisteredCtor = null;

  class BaseProcessor {
    constructor() {
      this.port = { onmessage: null };
    }
  }

  vm.runInNewContext(src, {
    AudioWorkletProcessor: BaseProcessor,
    Float32Array,
    Math,
    registerProcessor: (_name, ctor) => {
      RegisteredCtor = ctor;
    },
  });

  assert.ok(RegisteredCtor, 'audio-worklet must register processor');
  const proc = new RegisteredCtor();

  // 1. Underrun produces exact silence (0)
  const outL = new Float32Array(4).fill(9);
  const outR = new Float32Array(4).fill(9);
  proc.process([], [[outL, outR]]);
  assert.deepEqual(Array.from(outL), [0, 0, 0, 0]);
  assert.deepEqual(Array.from(outR), [0, 0, 0, 0]);

  // 2. Push stereo frames and drain, remaining slots are zeroed (partial underrun)
  proc.port.onmessage({ data: { type: 'samples', samples: new Float32Array([0.25, -0.25, 0.5, -0.5]) } });
  proc.process([], [[outL, outR]]);
  assert.deepEqual(Array.from(outL), [0.25, 0.5, 0, 0]);
  assert.deepEqual(Array.from(outR), [-0.25, -0.5, 0, 0]);

  // 3. Clear drops queued samples
  proc.port.onmessage({ data: { type: 'samples', samples: new Float32Array([0.9, 0.9, 0.9, 0.9]) } });
  proc.port.onmessage({ data: { type: 'clear' } });
  assert.equal(proc.count, 0);
  proc.process([], [[outL, outR]]);
  assert.deepEqual(Array.from(outL), [0, 0, 0, 0]);

  // 4. Overflow (> 16384 samples) retains most recent stereo-aligned samples without corrupting count
  const big = new Float32Array(17000);
  for (let i = 0; i < big.length; i += 2) {
    big[i] = i;
    big[i + 1] = -i;
  }
  proc.port.onmessage({ data: { type: 'samples', samples: big } });
  assert.equal(proc.count, 16384);
  proc.process([], [[outL, outR]]);
  const expectedFirst = 17000 - 16384;
  assert.equal(outL[0], expectedFirst);
  assert.equal(outR[0], -expectedFirst);
});
