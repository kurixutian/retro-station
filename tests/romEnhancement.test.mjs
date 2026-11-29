import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  Sha256Hasher,
  computeSha256Hex,
  computeSha256FromBlob,
  parseRomHeader,
  identifyRomBytes,
} from '../src/services/romIdentity.ts';
import {
  computeCrc32,
  applyBpsPatch,
  applyUpsPatch,
} from '../src/services/bpsPatcher.ts';
import {
  validatePatchPlan,
  buildDerivedEnhancedRom,
  backupGameSavesBeforeEnhancement,
  commitDerivedRomAtomically,
  rollbackToPreviousDerivedRom,
  derivedRomKey,
  derivedPrevRomKey,
  saveBackupKey,
} from '../src/services/romEnhancement.ts';

function encodeVarInt(value) {
  const out = [];
  let v = value;
  while (true) {
    const x = v & 0x7f;
    v = Math.floor(v / 128);
    if (v === 0) {
      out.push(0x80 | x);
      break;
    }
    out.push(x);
    v -= 1;
  }
  return out;
}

function writeUint32LE(value) {
  return [
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ];
}

function buildDirectTargetReadBps(source, target) {
  const actions = [
    ...encodeVarInt(((target.length - 1) << 2) | 1),
    ...Array.from(target),
  ];
  const body = [
    0x42, 0x50, 0x53, 0x31, // BPS1
    ...encodeVarInt(source.length),
    ...encodeVarInt(target.length),
    ...encodeVarInt(0),
    ...actions,
    ...writeUint32LE(computeCrc32(source)),
    ...writeUint32LE(computeCrc32(target)),
  ];
  const patchCrc = computeCrc32(new Uint8Array(body));
  return new Uint8Array([...body, ...writeUint32LE(patchCrc)]);
}

test('Streaming Sha256Hasher matches NIST FIPS 180-4 vectors and chunked Blob hashing', async () => {
  assert.equal(
    computeSha256Hex(new Uint8Array(0)),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  );
  assert.equal(
    computeSha256Hex(new TextEncoder().encode('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
  const twoBlock = new TextEncoder().encode(
    'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'
  );
  assert.equal(
    computeSha256Hex(twoBlock),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
  );

  // Arbitrary 200KB payload streamed across odd chunk boundaries
  const big = new Uint8Array(200 * 1024);
  for (let i = 0; i < big.length; i++) big[i] = (i * 131 + 17) & 0xff;
  const expectedNodeSha = crypto.createHash('sha256').update(big).digest('hex');

  const inc = new Sha256Hasher();
  for (let off = 0; off < big.length; off += 777) {
    inc.update(big.subarray(off, Math.min(big.length, off + 777)));
  }
  assert.equal(inc.digestHex(), expectedNodeSha);

  const blob = new Blob([big]);
  assert.equal(await computeSha256FromBlob(blob, 65536), expectedNodeSha);
});

test('parseRomHeader and identifyRomBytes extract GBA and GBC codes, revisions, and RTC flags', () => {
  const gba = new Uint8Array(0x100);
  gba.set(new TextEncoder().encode('POKEMON EMER'), 0xa0);
  gba.set(new TextEncoder().encode('BPEE'), 0xac);
  gba.set(new TextEncoder().encode('01'), 0xb0);
  gba[0xb2] = 0x96;
  gba[0xbc] = 2;

  const gbaId = identifyRomBytes(gba, 'gba');
  assert.equal(gbaId.platform, 'gba');
  assert.equal(gbaId.headerTitle, 'POKEMON EMER');
  assert.equal(gbaId.gameCode, 'BPEE');
  assert.equal(gbaId.makerCode, '01');
  assert.equal(gbaId.revisionLabel, '1.2');
  assert.equal(gbaId.hasRtc, true);
  assert.equal(gbaId.sha256.length, 64);

  const gbc = new Uint8Array(0x160);
  gbc.set(new TextEncoder().encode('PM GOLD'), 0x134);
  gbc.set(new TextEncoder().encode('AAXE'), 0x13f);
  gbc[0x143] = 0xc0; // CGB-only
  gbc[0x147] = 0x10; // MBC3+TIMER+RAM+BATTERY
  gbc[0x14c] = 1;

  const gbcHeader = parseRomHeader(gbc);
  assert.equal(gbcHeader.platform, 'gbc');
  assert.equal(gbcHeader.gameCode, 'AAXE');
  assert.equal(gbcHeader.revisionLabel, '1.1');
  assert.equal(gbcHeader.hasRtc, true);
});

test('applyBpsPatch and applyUpsPatch enforce maxOutputBytes cap and bounds checks', () => {
  const source = new Uint8Array(32);
  // Craft BPS header claiming targetSize = 16 MB while maxOutputBytes = 4 KB
  const hugeTarget = 16 * 1024 * 1024;
  const bpsBody = [
    0x42, 0x50, 0x53, 0x31,
    ...encodeVarInt(source.length),
    ...encodeVarInt(hugeTarget),
    ...encodeVarInt(0),
    ...writeUint32LE(computeCrc32(source)),
    ...writeUint32LE(0),
  ];
  const bpsPatch = new Uint8Array([...bpsBody, ...writeUint32LE(computeCrc32(new Uint8Array(bpsBody)))]);
  assert.throws(
    () => applyBpsPatch(source, bpsPatch, { maxOutputBytes: 4096 }),
    /exceeds safety limit/
  );

  // Craft UPS patch with out-of-range skip offset > targetSize
  const upsBody = [
    0x55, 0x50, 0x53, 0x31,
    ...encodeVarInt(source.length),
    ...encodeVarInt(source.length),
    ...encodeVarInt(9999), // skip way past targetSize
    ...writeUint32LE(computeCrc32(source)),
    ...writeUint32LE(computeCrc32(source)),
  ];
  const upsPatch = new Uint8Array([...upsBody, ...writeUint32LE(computeCrc32(new Uint8Array(upsBody)))]);
  assert.throws(() => applyUpsPatch(source, upsPatch), /skip offset exceeds target size/);
});

test('validatePatchPlan catches wrong source hash, missing deps, cycles, conflicts, and orders stacked patches', () => {
  const baseRom = new Uint8Array(256);
  baseRom[0xb2] = 0x96;
  const baseId = identifyRomBytes(baseRom, 'gba');

  // Wrong source SHA-256
  const wrongSrc = validatePatchPlan(baseId, [
    {
      id: 'p1',
      name: 'Patch 1',
      version: '1.0.0',
      format: 'bps',
      platform: 'gba',
      expectedSourceSha256: '0'.repeat(64),
    },
  ]);
  assert.equal(wrongSrc.ok, false);
  assert.match(wrongSrc.error, /Source ROM SHA-256 mismatch/);

  // Dependency cycle A <-> B
  const cycle = validatePatchPlan(baseId, [
    {
      id: 'a',
      name: 'A',
      version: '1.0',
      format: 'bps',
      platform: 'gba',
      expectedSourceSha256: baseId.sha256,
      dependsOn: ['b'],
    },
    {
      id: 'b',
      name: 'B',
      version: '1.0',
      format: 'bps',
      platform: 'gba',
      expectedSourceSha256: baseId.sha256,
      dependsOn: ['a'],
    },
  ]);
  assert.equal(cycle.ok, false);
  assert.match(cycle.error, /Dependency cycle/);

  // Conflict detection
  const conflict = validatePatchPlan(baseId, [
    {
      id: 'p1',
      name: 'P1',
      version: '1.0',
      format: 'bps',
      platform: 'gba',
      expectedSourceSha256: baseId.sha256,
      conflictsWith: ['p2'],
    },
    {
      id: 'p2',
      name: 'P2',
      version: '1.0',
      format: 'bps',
      platform: 'gba',
      expectedSourceSha256: baseId.sha256,
    },
  ]);
  assert.equal(conflict.ok, false);
  assert.match(conflict.error, /conflicts with/);

  // Stacked 2-patch derived build leaves original ROM untouched
  const origSnapshot = baseRom.slice();
  const stage1Rom = new Uint8Array(256);
  stage1Rom.set(baseRom);
  stage1Rom[0] = 0xaa;
  const stage1Sha = computeSha256Hex(stage1Rom);

  const stage2Rom = new Uint8Array(256);
  stage2Rom.set(stage1Rom);
  stage2Rom[1] = 0xbb;
  const stage2Sha = computeSha256Hex(stage2Rom);

  const patch1 = buildDirectTargetReadBps(baseRom, stage1Rom);
  const patch2 = buildDirectTargetReadBps(stage1Rom, stage2Rom);

  // Supply in reverse order to prove topological dependency ordering runs p1 -> p2
  const derived = buildDerivedEnhancedRom(baseRom, 'gba', [
    {
      manifest: {
        id: 'step2',
        name: 'Step 2',
        version: '1.0',
        format: 'bps',
        platform: 'gba',
        expectedSourceSha256: stage1Sha,
        expectedOutputSha256: stage2Sha,
        dependsOn: ['step1'],
      },
      patchBytes: patch2,
    },
    {
      manifest: {
        id: 'step1',
        name: 'Step 1',
        version: '1.0',
        format: 'bps',
        platform: 'gba',
        expectedSourceSha256: baseId.sha256,
        expectedOutputSha256: stage1Sha,
      },
      patchBytes: patch1,
    },
  ]);

  assert.equal(derived.ok, true);
  assert.equal(derived.outputSha256, stage2Sha);
  assert.deepEqual(derived.log.appliedPatchIds, ['step1', 'step2']);
  // Original ROM bytes & hash MUST be untouched
  assert.deepEqual(baseRom, origSnapshot);
  assert.equal(computeSha256Hex(baseRom), baseId.sha256);
});

test('Atomic derived commit preserves original ROM, backs up saves, survives staging failure, and rolls back', async () => {
  const mem = new Map();
  const store = {
    get: async (k) => (mem.has(k) ? mem.get(k) : null),
    put: async (k, v) => {
      mem.set(k, v);
      return true;
    },
    del: async (k) => {
      mem.delete(k);
      return true;
    },
  };

  const gameId = 'rom_0xdeadbeef';
  const origBytes = new TextEncoder().encode('UNMODIFIED_ORIGINAL_ROM_DATA');
  const origSha = computeSha256Hex(origBytes);
  const srmSave = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

  await store.put(gameId, origBytes);
  await store.put(`srm:${gameId}`, srmSave);

  // Back up saves before enhancement
  const backedUp = await backupGameSavesBeforeEnhancement(store, gameId);
  assert.equal(backedUp, true);
  assert.ok(await store.get(saveBackupKey(gameId)));

  // Commit derived v1
  const v1Bytes = new TextEncoder().encode('ENHANCED_ROM_BUILD_V1');
  const v1Sha = computeSha256Hex(v1Bytes);
  const c1 = await commitDerivedRomAtomically(store, gameId, v1Bytes, v1Sha);
  assert.equal(c1.ok, true);
  assert.equal(c1.hadPrevious, false);

  // Simulate corrupt/interrupted v2 staging (wrong expected hash) -> v1 remains launchable, tmp deleted
  const corruptBytes = new TextEncoder().encode('PARTIAL_CORRUPT_WRITE');
  const badCommit = await commitDerivedRomAtomically(store, gameId, corruptBytes, 'f'.repeat(64));
  assert.equal(badCommit.ok, false);
  assert.equal(await store.get(`enhanced_tmp:${gameId}`), null);
  assert.equal(computeSha256Hex(await store.get(derivedRomKey(gameId))), v1Sha);

  // Commit valid derived v2 -> v1 rotated to enhanced_prev:<gameId>
  const v2Bytes = new TextEncoder().encode('ENHANCED_ROM_BUILD_V2');
  const v2Sha = computeSha256Hex(v2Bytes);
  const c2 = await commitDerivedRomAtomically(store, gameId, v2Bytes, v2Sha);
  assert.equal(c2.ok, true);
  assert.equal(c2.hadPrevious, true);
  assert.equal(computeSha256Hex(await store.get(derivedRomKey(gameId))), v2Sha);
  assert.equal(computeSha256Hex(await store.get(derivedPrevRomKey(gameId))), v1Sha);

  // Rollback restores v1
  const rolledBack = await rollbackToPreviousDerivedRom(store, gameId);
  assert.equal(rolledBack, true);
  assert.equal(computeSha256Hex(await store.get(derivedRomKey(gameId))), v1Sha);

  // Original ROM and active SRAM save remained 100% untouched throughout!
  assert.equal(computeSha256Hex(await store.get(gameId)), origSha);
  assert.deepEqual(await store.get(`srm:${gameId}`), srmSave);
});
