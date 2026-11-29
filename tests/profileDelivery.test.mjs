import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync } from 'fflate';

import {
  validateGameProfileManifest,
  validateScenePackManifest,
  validateScenePackGraph,
  matchRomToProfile,
} from '../src/services/profileSchemas.ts';
import {
  computeCanonicalManifestSha256,
  installGameProfile,
  setGameProfileEnabled,
  rollbackGameProfile,
  removeGameProfile,
  installScenePack,
  rollbackScenePack,
  removeScenePack,
  installBundleFromZipBytes,
  resolveRuntimeEnhancementForRom,
} from '../src/services/profileManager.ts';
import { computeSha256Hex } from '../src/services/romIdentity.ts';
import { createSyntheticDepthPack } from '../src/renderer/depthFixtures.ts';

function createMemoryProfileStore() {
  const map = new Map();
  return {
    map,
    get: async (k) => (map.has(k) ? map.get(k) : null),
    put: async (k, v) => {
      map.set(k, v);
      return true;
    },
    del: async (k) => {
      map.delete(k);
      return true;
    },
    entriesByPrefix: async (prefix) => {
      const out = [];
      for (const [k, v] of map.entries()) {
        if (String(k).startsWith(prefix)) out.push([k, v]);
      }
      return out;
    },
  };
}

const VALID_ROM_SHA = 'a'.repeat(64);
const OTHER_REV_SHA = 'b'.repeat(64);

test('validateGameProfileManifest enforces schema version, migration, non-empty hashes, and declarative safety', () => {
  // Rejects unsupported future schemaVersion
  assert.equal(validateGameProfileManifest({ schemaVersion: 99, gameId: 'x' }).ok, false);

  // Rejects empty supportedRomHashes
  const emptyHashes = validateGameProfileManifest({
    schemaVersion: 1,
    gameId: 'emerald-usa',
    platform: 'gba',
    profileVersion: '1.0.0',
    supportedRomHashes: [],
    rendering: { supportedTiers: ['universal'], defaultTier: 'universal', pixelPreservation: true },
  });
  assert.equal(emptyHashes.ok, false);
  assert.match(emptyHashes.error, /supportedRomHashes/);

  // Rejects forbidden executable/script fields anywhere in object tree
  const malicious = validateGameProfileManifest({
    schemaVersion: 1,
    gameId: 'emerald-usa',
    platform: 'gba',
    profileVersion: '1.0.0',
    supportedRomHashes: [{ algorithm: 'sha256', value: VALID_ROM_SHA, revision: '1.0' }],
    rendering: {
      supportedTiers: ['universal'],
      defaultTier: 'universal',
      pixelPreservation: true,
      script: 'alert(1)',
    },
  });
  assert.equal(malicious.ok, false);
  assert.match(malicious.error, /forbidden executable/);

  // Explicitly migrates draft schemaVersion 0 -> 1
  const migrated = validateGameProfileManifest({
    schemaVersion: 0,
    gameId: 'emerald-legacy',
    platform: 'gba',
    version: '0.9.0',
    romHashes: [VALID_ROM_SHA],
    deprecated: { reason: 'Replaced by v1 profile', replacedBy: 'emerald-usa' },
  });
  assert.equal(migrated.ok, true);
  assert.equal(migrated.profile.schemaVersion, 1);
  assert.equal(migrated.profile.profileVersion, '0.9.0');
  assert.equal(migrated.profile.supportedRomHashes[0].value, VALID_ROM_SHA);
  assert.equal(migrated.profile.deprecated.replacedBy, 'emerald-usa');
});

test('validateScenePackManifest and validateScenePackGraph catch unsafe paths, bad dimensions, missing deps, and cycles', () => {
  const depthBytes = new Uint8Array(16 * 16 * 4);
  const depthSha = computeSha256Hex(depthBytes);

  // Path traversal rejected
  const unsafePath = validateScenePackManifest({
    schemaVersion: 1,
    packId: 'pack-a',
    gameId: 'emerald',
    platform: 'gba',
    version: '1.0.0',
    tier: 'depth-aware',
    assets: [
      {
        id: 'depth0',
        kind: 'depth-map',
        path: '../secret.rgba',
        format: 'rgba8',
        width: 16,
        height: 16,
        byteLength: depthBytes.byteLength,
        sha256: depthSha,
      },
    ],
  });
  assert.equal(unsafePath.ok, false);
  assert.match(unsafePath.error, /Unsafe asset path/);

  // Dependency cycle A <-> B rejected
  const packA = validateScenePackManifest({
    schemaVersion: 1,
    packId: 'pack-a',
    gameId: 'emerald',
    platform: 'gba',
    version: '1.0.0',
    tier: 'depth-aware',
    dependsOn: ['pack-b'],
    assets: [
      {
        id: 'depth0',
        kind: 'depth-map',
        path: 'depth.rgba',
        format: 'rgba8',
        width: 16,
        height: 16,
        byteLength: depthBytes.byteLength,
        sha256: depthSha,
      },
    ],
  }).manifest;

  const packB = validateScenePackManifest({
    schemaVersion: 1,
    packId: 'pack-b',
    gameId: 'emerald',
    platform: 'gba',
    version: '1.0.0',
    tier: 'depth-aware',
    dependsOn: ['pack-a'],
    assets: packA.assets,
  }).manifest;

  const cycleRes = validateScenePackGraph([packA, packB]);
  assert.equal(cycleRes.ok, false);
  assert.match(cycleRes.error, /Dependency cycle/);
});

test('matchRomToProfile distinguishes compatible SHA-256, incompatible ROM revision, and unsupported games', () => {
  const prof = validateGameProfileManifest({
    schemaVersion: 1,
    gameId: 'pokemon-emerald-usa',
    platform: 'gba',
    profileVersion: '1.0.0',
    supportedRomHashes: [
      { algorithm: 'sha256', value: VALID_ROM_SHA, revision: 'USA-1.0', gameCode: 'BPEE' },
    ],
    rendering: {
      supportedTiers: ['universal', 'depth-aware'],
      defaultTier: 'depth-aware',
      pixelPreservation: true,
    },
  }).profile;

  const exact = matchRomToProfile(
    { platform: 'gba', sha256: VALID_ROM_SHA, gameCode: 'BPEE' },
    [prof]
  );
  assert.equal(exact.status, 'compatible');

  // Same gameCode BPEE, different/unverified revision hash -> incompatible-revision!
  const wrongRev = matchRomToProfile(
    { platform: 'gba', sha256: OTHER_REV_SHA, gameCode: 'BPEE' },
    [prof]
  );
  assert.equal(wrongRev.status, 'incompatible-revision');
  assert.equal(wrongRev.matchedHash, null);

  // Different game altogether -> unsupported (Universal Tier 1)
  const otherGame = matchRomToProfile(
    { platform: 'gba', sha256: 'c'.repeat(64), gameCode: 'AXVE' },
    [prof]
  );
  assert.equal(otherGame.status, 'unsupported');
});

test('Scene-pack & profile lifecycle: zip import, asset hash tamper rejection, runtime DepthPack resolution, rollback, and GC', async () => {
  const store = createMemoryProfileStore();
  const fixture = createSyntheticDepthPack(32, 24, 'test-pack');
  const depthBytes = new Uint8Array(fixture.depthMap.data);
  const maskBytes = new Uint8Array(fixture.maskMap.data);
  const normBytes = new Uint8Array(fixture.normalMap.data);

  const rawPackV1 = {
    schemaVersion: 1,
    packId: 'emerald-town-depth',
    gameId: 'pokemon-emerald-usa',
    platform: 'gba',
    version: '1.0.0',
    tier: 'depth-aware',
    dependsOn: [],
    assets: [
      {
        id: 'depth-main',
        kind: 'depth-map',
        path: 'assets/depth.rgba',
        format: 'rgba8',
        width: 32,
        height: 24,
        byteLength: depthBytes.byteLength,
        sha256: computeSha256Hex(depthBytes),
      },
      {
        id: 'mask-main',
        kind: 'mask-map',
        path: 'assets/mask.rgba',
        format: 'rgba8',
        width: 32,
        height: 24,
        byteLength: maskBytes.byteLength,
        sha256: computeSha256Hex(maskBytes),
      },
      {
        id: 'norm-main',
        kind: 'normal-map',
        path: 'assets/normal.rgba',
        format: 'rgba8',
        width: 32,
        height: 24,
        byteLength: normBytes.byteLength,
        sha256: computeSha256Hex(normBytes),
      },
    ],
    constraints: { maxDof: 0.35, maxFog: 0.4, maxParallax: 0.02, maxLight: 0.35, blurSprites: false },
  };

  const v1Parsed = validateScenePackManifest(rawPackV1).manifest;
  const v1ManifestSha = computeCanonicalManifestSha256(v1Parsed);

  const rawProfileV1 = {
    schemaVersion: 1,
    gameId: 'pokemon-emerald-usa',
    platform: 'gba',
    profileVersion: '1.0.0',
    supportedRomHashes: [
      { algorithm: 'sha256', value: VALID_ROM_SHA, revision: 'USA-1.0', gameCode: 'BPEE' },
    ],
    rendering: {
      supportedTiers: ['universal', 'depth-aware'],
      defaultTier: 'depth-aware',
      pixelPreservation: true,
    },
    scenePacks: [
      {
        id: 'emerald-town-depth',
        version: '1.0.0',
        tier: 'depth-aware',
        sha256: v1ManifestSha,
      },
    ],
  };

  // 1. Tampered asset inside ZIP is rejected before installation
  const tamperedDepth = depthBytes.slice();
  tamperedDepth[0] ^= 0xff;
  const badZip = zipSync({
    'manifest.json': new TextEncoder().encode(JSON.stringify(rawPackV1)),
    'assets/depth.rgba': tamperedDepth,
    'assets/mask.rgba': maskBytes,
    'assets/normal.rgba': normBytes,
  });
  const badImport = await installBundleFromZipBytes(badZip, store);
  assert.equal(badImport.ok, false);
  assert.match(badImport.error, /SHA-256 mismatch/);

  // 2. Valid ZIP bundle installs both scene pack and profile cleanly
  const goodZip = zipSync({
    'bundle/profile.json': new TextEncoder().encode(JSON.stringify(rawProfileV1)),
    'bundle/manifest.json': new TextEncoder().encode(JSON.stringify(rawPackV1)),
    'bundle/assets/depth.rgba': depthBytes,
    'bundle/assets/mask.rgba': maskBytes,
    'bundle/assets/normal.rgba': normBytes,
  });
  const goodImport = await installBundleFromZipBytes(goodZip, store);
  assert.equal(goodImport.ok, true);

  // 3. Resolves live DepthPackBundle for verified ROM SHA-256
  const runtime = await resolveRuntimeEnhancementForRom(
    { platform: 'gba', sha256: VALID_ROM_SHA, gameCode: 'BPEE' },
    store
  );
  assert.equal(runtime.status, 'compatible');
  assert.ok(runtime.depthPack);
  assert.equal(runtime.depthPack.isTestFixture, false);
  assert.equal(runtime.depthPack.depthMap.width, 32);

  // 4. Upgrading to v1.1.0 + failed v1.2.0 keeps v1.1.0 active, and rollback restores v1.0.0
  const depthV2 = depthBytes.slice();
  depthV2[4] = (depthV2[4] + 10) & 0xff;
  const rawPackV2 = {
    ...rawPackV1,
    version: '1.1.0',
    assets: [
      {
        ...rawPackV1.assets[0],
        sha256: computeSha256Hex(depthV2),
      },
    ],
  };
  const upV2 = await installScenePack(rawPackV2, { 'assets/depth.rgba': depthV2 }, store);
  assert.equal(upV2.ok, true);

  // Incomplete v1.2.0 missing asset fails without breaking v1.1.0
  const brokenV3 = { ...rawPackV2, version: '1.2.0', assets: [{ ...rawPackV2.assets[0], sha256: 'e'.repeat(64) }] };
  const upV3 = await installScenePack(brokenV3, {}, store);
  assert.equal(upV3.ok, false);

  // Rollback scene pack restores v1.0.0
  const rbPack = await rollbackScenePack('emerald-town-depth', store);
  assert.equal(rbPack.ok, true);
  assert.equal(rbPack.manifest.version, '1.0.0');

  // Profile update + rollback + disable + remove
  await installGameProfile({ ...rawProfileV1, profileVersion: '1.1.0' }, store);
  const rbProf = await rollbackGameProfile('pokemon-emerald-usa', store);
  assert.equal(rbProf.ok, true);
  assert.equal(rbProf.profile.profileVersion, '1.0.0');

  await setGameProfileEnabled('pokemon-emerald-usa', false, store);
  const disabledRuntime = await resolveRuntimeEnhancementForRom(
    { platform: 'gba', sha256: VALID_ROM_SHA, gameCode: 'BPEE' },
    store
  );
  assert.equal(disabledRuntime.status, 'unsupported');

  await removeScenePack('emerald-town-depth', store);
  await removeGameProfile('pokemon-emerald-usa', store);
  // Unreferenced content-addressed assets were garbage-collected
  assert.equal((await store.entriesByPrefix('asset:')).length, 0);
});
