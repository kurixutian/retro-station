import { unzipSync } from 'fflate';
import type {
  GameProfileManifest,
  ScenePackManifest,
  ProfileCompatibilityStatus,
} from './profileSchemas.ts';
import {
  validateGameProfileManifest,
  validateScenePackManifest,
  validateScenePackGraph,
  matchRomToProfile,
  inspectDeclarativeSafety,
} from './profileSchemas.ts';
import type { DepthPackBundle } from '../renderer/depthTypes.ts';
import type { Hd2dScenePackBundle } from '../renderer/hd2dTypes.ts';
import { validateDepthPack } from '../renderer/depthTypes.ts';
import { validateHd2dScenePack } from '../renderer/hd2dTypes.ts';
import { computeSha256Hex } from './romIdentity.ts';
import {
  idbGet,
  idbPut,
  idbDelete,
  idbGetEntriesByPrefix,
  idbGetKeysByPrefix,
} from './storage/idb.ts';

const MAX_BUNDLE_UNCOMPRESSED_BYTES = 128 * 1024 * 1024; // 128 MB hard ceiling for bundle ZIPs

const hasOwn = (obj: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

export interface ProfileStoreBackend {
  get: (key: string) => Promise<any>;
  put: (key: string, val: any) => Promise<any>;
  del: (key: string) => Promise<any>;
  entriesByPrefix: (prefix: string) => Promise<Array<[string, any]>>;
  keysByPrefix?: (prefix: string) => Promise<string[]>;
}

export const defaultProfileStore: ProfileStoreBackend = {
  get: idbGet,
  put: idbPut,
  del: idbDelete,
  entriesByPrefix: idbGetEntriesByPrefix,
  keysByPrefix: idbGetKeysByPrefix,
};

export interface InstalledProfileRecord {
  profile: GameProfileManifest;
  enabled: boolean;
  installedAt: string;
  previousProfile: GameProfileManifest | null;
}

export interface InstalledScenePackRecord {
  manifest: ScenePackManifest;
  manifestSha256: string;
  enabled: boolean;
  installedAt: string;
  previousManifest: ScenePackManifest | null;
  previousManifestSha256: string | null;
}

export interface ResolvedRuntimeEnhancement {
  status: ProfileCompatibilityStatus | 'pack-fallback-tier1';
  profile: GameProfileManifest | null;
  packManifest: ScenePackManifest | null;
  depthPack: DepthPackBundle | null;
  hd2dPackManifest?: ScenePackManifest | null;
  hd2dPack?: Hd2dScenePackBundle | null;
  deprecationWarning: string | null;
  reason: string;
}

export const profileKey = (gameId: string) => `profile:${gameId}`;
export const scenePackKey = (packId: string) => `scenepack:${packId}`;
export const assetBlobKey = (sha256: string) => `asset:${sha256.toLowerCase()}`;

export function computeCanonicalManifestSha256(manifest: ScenePackManifest): string {
  const payload: Record<string, unknown> = {
    schemaVersion: manifest.schemaVersion,
    packId: manifest.packId,
    gameId: manifest.gameId,
    platform: manifest.platform,
    version: manifest.version,
    tier: manifest.tier,
    dependsOn: manifest.dependsOn,
    assets: manifest.assets,
  };
  if (manifest.constraints !== undefined) payload.constraints = manifest.constraints;
  if (manifest.scenes !== undefined) payload.scenes = manifest.scenes;
  if (manifest.deprecated !== undefined) payload.deprecated = manifest.deprecated;
  return computeSha256Hex(new TextEncoder().encode(JSON.stringify(payload)));
}

async function toBytes(val: unknown): Promise<Uint8Array | null> {
  if (!val) return null;
  if (val instanceof Uint8Array) return val;
  if (val instanceof ArrayBuffer) return new Uint8Array(val);
  if (ArrayBuffer.isView(val)) return new Uint8Array(val.buffer, val.byteOffset, val.byteLength);
  if (typeof Blob !== 'undefined' && val instanceof Blob) {
    return new Uint8Array(await val.arrayBuffer());
  }
  return null;
}

export async function listInstalledProfiles(
  store: ProfileStoreBackend = defaultProfileStore
): Promise<InstalledProfileRecord[]> {
  const rows = await store.entriesByPrefix('profile:');
  const out: InstalledProfileRecord[] = [];
  for (const [, val] of rows) {
    if (val && typeof val === 'object' && val.profile) {
      out.push(val as InstalledProfileRecord);
    }
  }
  return out;
}

export async function listInstalledScenePacks(
  store: ProfileStoreBackend = defaultProfileStore
): Promise<InstalledScenePackRecord[]> {
  const rows = await store.entriesByPrefix('scenepack:');
  const out: InstalledScenePackRecord[] = [];
  for (const [, val] of rows) {
    if (val && typeof val === 'object' && val.manifest) {
      out.push(val as InstalledScenePackRecord);
    }
  }
  return out;
}

export async function installGameProfile(
  rawManifest: unknown,
  store: ProfileStoreBackend = defaultProfileStore
): Promise<{ ok: boolean; profile: GameProfileManifest | null; error: string | null }> {
  const res = validateGameProfileManifest(rawManifest);
  if (!res.ok || !res.profile) {
    return { ok: false, profile: null, error: res.error || 'Invalid profile manifest.' };
  }

  const key = profileKey(res.profile.gameId);
  const existing = (await store.get(key).catch(() => null)) as InstalledProfileRecord | null;
  const record: InstalledProfileRecord = {
    profile: res.profile,
    enabled: existing ? existing.enabled : true,
    installedAt: new Date().toISOString(),
    previousProfile: existing?.profile || null,
  };

  await store.put(key, record);
  return { ok: true, profile: res.profile, error: null };
}

export async function setGameProfileEnabled(
  gameId: string,
  enabled: boolean,
  store: ProfileStoreBackend = defaultProfileStore
): Promise<boolean> {
  const key = profileKey(gameId);
  const existing = (await store.get(key).catch(() => null)) as InstalledProfileRecord | null;
  if (!existing) return false;
  await store.put(key, { ...existing, enabled: Boolean(enabled) });
  return true;
}

export async function rollbackGameProfile(
  gameId: string,
  store: ProfileStoreBackend = defaultProfileStore
): Promise<{ ok: boolean; profile: GameProfileManifest | null }> {
  const key = profileKey(gameId);
  const existing = (await store.get(key).catch(() => null)) as InstalledProfileRecord | null;
  if (!existing || !existing.previousProfile) {
    return { ok: false, profile: null };
  }
  const restored: InstalledProfileRecord = {
    profile: existing.previousProfile,
    enabled: existing.enabled,
    installedAt: new Date().toISOString(),
    previousProfile: null,
  };
  await store.put(key, restored);
  return { ok: true, profile: restored.profile };
}

export async function removeGameProfile(
  gameId: string,
  store: ProfileStoreBackend = defaultProfileStore
): Promise<void> {
  await store.del(profileKey(gameId));
}

/**
 * Validates and installs a ScenePackManifest + binary assets atomically.
 * Every required asset's byte length and exact SHA-256 are verified BEFORE
 * updating `scenepack:<packId>`. Prior verified version stays untouched if validation fails.
 */
export async function installScenePack(
  rawManifest: unknown,
  suppliedAssets: Record<string, Uint8Array>,
  store: ProfileStoreBackend = defaultProfileStore
): Promise<{
  ok: boolean;
  manifest: ScenePackManifest | null;
  manifestSha256: string | null;
  error: string | null;
}> {
  const vRes = validateScenePackManifest(rawManifest);
  if (!vRes.ok || !vRes.manifest) {
    return { ok: false, manifest: null, manifestSha256: null, error: vRes.error };
  }
  const manifest = vRes.manifest;

  // Validate dependency graph against currently installed scene packs
  const existingPacks = await listInstalledScenePacks(store);
  const graphCandidates = [
    ...existingPacks.filter((r) => r.manifest.packId !== manifest.packId).map((r) => r.manifest),
    manifest,
  ];
  const graphRes = validateScenePackGraph(graphCandidates);
  if (!graphRes.ok) {
    return { ok: false, manifest: null, manifestSha256: null, error: graphRes.error };
  }

  // Verify every asset buffer and SHA-256 BEFORE writing pack record
  const verifiedBlobs = new Map<string, Uint8Array>();
  for (const asset of manifest.assets) {
    let bytes: Uint8Array | null = hasOwn(suppliedAssets, asset.path)
      ? suppliedAssets[asset.path] || null
      : null;
    if (!bytes) {
      // Allow content-addressed cache hit if already stored & hash-verified
      bytes = await toBytes(await store.get(assetBlobKey(asset.sha256)).catch(() => null));
    }
    if (!bytes) {
      return {
        ok: false,
        manifest: null,
        manifestSha256: null,
        error: `Missing required asset file "${asset.path}" (${asset.id}).`,
      };
    }
    if (bytes.byteLength !== asset.byteLength) {
      return {
        ok: false,
        manifest: null,
        manifestSha256: null,
        error: `Asset "${asset.id}" byteLength mismatch (expected ${asset.byteLength}, got ${bytes.byteLength}).`,
      };
    }
    const actualSha = computeSha256Hex(bytes);
    if (actualSha !== asset.sha256) {
      return {
        ok: false,
        manifest: null,
        manifestSha256: null,
        error: `Asset "${asset.id}" SHA-256 mismatch (expected ${asset.sha256.slice(0, 12)}…, got ${actualSha.slice(0, 12)}…).`,
      };
    }
    verifiedBlobs.set(asset.sha256, bytes);
  }

  // Persist content-addressed asset blobs, rolling back newly created keys on failure
  const newlyWrittenAssetKeys: string[] = [];
  try {
    for (const [sha, bytes] of verifiedBlobs.entries()) {
      const aKey = assetBlobKey(sha);
      const existed = (await store.get(aKey).catch(() => null)) != null;
      await store.put(aKey, bytes);
      if (!existed) newlyWrittenAssetKeys.push(aKey);
    }

    const manifestSha256 = computeCanonicalManifestSha256(manifest);
    const key = scenePackKey(manifest.packId);
    const prevRec = (await store.get(key).catch(() => null)) as InstalledScenePackRecord | null;

    const nextRec: InstalledScenePackRecord = {
      manifest,
      manifestSha256,
      enabled: prevRec ? prevRec.enabled : true,
      installedAt: new Date().toISOString(),
      previousManifest: prevRec?.manifest || null,
      previousManifestSha256: prevRec?.manifestSha256 || null,
    };
    await store.put(key, nextRec);

    return { ok: true, manifest, manifestSha256, error: null };
  } catch (err: any) {
    for (const aKey of newlyWrittenAssetKeys) {
      await store.del(aKey).catch(() => {});
    }
    return {
      ok: false,
      manifest: null,
      manifestSha256: null,
      error: err?.message || 'Failed to persist scene pack.',
    };
  }
}

export async function setScenePackEnabled(
  packId: string,
  enabled: boolean,
  store: ProfileStoreBackend = defaultProfileStore
): Promise<boolean> {
  const key = scenePackKey(packId);
  const existing = (await store.get(key).catch(() => null)) as InstalledScenePackRecord | null;
  if (!existing) return false;
  await store.put(key, { ...existing, enabled: Boolean(enabled) });
  return true;
}

export async function rollbackScenePack(
  packId: string,
  store: ProfileStoreBackend = defaultProfileStore
): Promise<{ ok: boolean; manifest: ScenePackManifest | null; error: string | null }> {
  const key = scenePackKey(packId);
  const existing = (await store.get(key).catch(() => null)) as InstalledScenePackRecord | null;
  if (!existing || !existing.previousManifest || !existing.previousManifestSha256) {
    return { ok: false, manifest: null, error: 'No previous scene-pack version available.' };
  }

  // Re-verify all content-addressed assets of previousManifest before activating rollback
  for (const asset of existing.previousManifest.assets) {
    const bytes = await toBytes(await store.get(assetBlobKey(asset.sha256)).catch(() => null));
    if (!bytes || computeSha256Hex(bytes) !== asset.sha256) {
      return {
        ok: false,
        manifest: null,
        error: `Cannot roll back: asset "${asset.id}" is missing or corrupt.`,
      };
    }
  }

  const restored: InstalledScenePackRecord = {
    manifest: existing.previousManifest,
    manifestSha256: existing.previousManifestSha256,
    enabled: existing.enabled,
    installedAt: new Date().toISOString(),
    previousManifest: null,
    previousManifestSha256: null,
  };
  await store.put(key, restored);
  return { ok: true, manifest: restored.manifest, error: null };
}

export async function removeScenePack(
  packId: string,
  store: ProfileStoreBackend = defaultProfileStore
): Promise<void> {
  const installedPacks = await listInstalledScenePacks(store);
  const dependents = installedPacks
    .filter((rec) => rec.manifest.packId !== packId && rec.manifest.dependsOn.includes(packId))
    .map((rec) => rec.manifest.packId);
  if (dependents.length > 0) {
    throw new Error(
      `Cannot remove scene pack "${packId}" because it is required by: ${dependents.join(', ')}.`
    );
  }

  await store.del(scenePackKey(packId));

  // Garbage-collect unreferenced content-addressed assets without loading blobs into RAM
  const remainingPacks = installedPacks.filter((rec) => rec.manifest.packId !== packId);
  const referencedHashes = new Set<string>();
  for (const rec of remainingPacks) {
    for (const a of rec.manifest.assets) referencedHashes.add(a.sha256);
    for (const a of rec.previousManifest?.assets || []) referencedHashes.add(a.sha256);
  }
  const storedAssetKeys = store.keysByPrefix
    ? await store.keysByPrefix('asset:')
    : (await store.entriesByPrefix('asset:')).map(([k]) => k);
  for (const k of storedAssetKeys) {
    const sha = k.slice('asset:'.length);
    if (!referencedHashes.has(sha)) {
      await store.del(k).catch(() => {});
    }
  }
}

/**
 * Extracts and installs a `.zip` bundle containing `manifest.json` + binary assets,
 * and optionally `profile.json` if bundled together.
 */
export async function installBundleFromZipBytes(
  zipBytes: Uint8Array,
  store: ProfileStoreBackend = defaultProfileStore
): Promise<{
  ok: boolean;
  profile: GameProfileManifest | null;
  pack: ScenePackManifest | null;
  error: string | null;
}> {
  let totalDeclaredBytes = 0;
  let limitExceeded = false;
  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(zipBytes, {
      filter: (file) => {
        const clean = file.name.replace(/\\/g, '/').replace(/^\/+/, '');
        if (!clean || clean.endsWith('/') || clean.includes('__MACOSX/')) return false;
        totalDeclaredBytes += file.originalSize || 0;
        if (totalDeclaredBytes > MAX_BUNDLE_UNCOMPRESSED_BYTES) {
          limitExceeded = true;
          return false;
        }
        return true;
      },
    });
  } catch (err: any) {
    return { ok: false, profile: null, pack: null, error: `Invalid ZIP archive: ${err?.message || 'corrupt'}` };
  }

  if (limitExceeded) {
    return {
      ok: false,
      profile: null,
      pack: null,
      error: `Bundle exceeds maximum uncompressed size limit (${MAX_BUNDLE_UNCOMPRESSED_BYTES} bytes).`,
    };
  }

  let totalActualBytes = 0;
  const normalizedFiles: Record<string, Uint8Array> = Object.create(null);
  for (const [rawPath, data] of Object.entries(unzipped)) {
    const clean = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean || clean.endsWith('/') || clean.includes('__MACOSX/')) continue;
    totalActualBytes += data.byteLength;
    if (totalActualBytes > MAX_BUNDLE_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        profile: null,
        pack: null,
        error: `Bundle exceeds maximum uncompressed size limit (${MAX_BUNDLE_UNCOMPRESSED_BYTES} bytes).`,
      };
    }
    normalizedFiles[clean] = data;
  }

  // Strip optional single top-level directory prefix
  const keys = Object.keys(normalizedFiles);
  let prefix = '';
  if (
    !hasOwn(normalizedFiles, 'manifest.json') &&
    !hasOwn(normalizedFiles, 'profile.json') &&
    keys.length > 0
  ) {
    const firstSlash = keys[0].indexOf('/');
    if (firstSlash > 0) {
      const candidate = keys[0].slice(0, firstSlash + 1);
      if (keys.every((k) => k.startsWith(candidate))) {
        prefix = candidate;
      }
    }
  }

  const files: Record<string, Uint8Array> = Object.create(null);
  for (const [k, v] of Object.entries(normalizedFiles)) {
    files[prefix ? k.slice(prefix.length) : k] = v;
  }

  const hasManifest = hasOwn(files, 'manifest.json');
  const hasProfile = hasOwn(files, 'profile.json');
  if (!hasManifest && !hasProfile) {
    return {
      ok: false,
      profile: null,
      pack: null,
      error: 'Archive must contain profile.json and/or manifest.json.',
    };
  }

  // Parse and validate BOTH manifest.json and profile.json BEFORE persisting either
  let parsedManifest: unknown = null;
  if (hasManifest) {
    try {
      parsedManifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));
    } catch {
      return { ok: false, profile: null, pack: null, error: 'manifest.json is not valid JSON.' };
    }
    const vManifest = validateScenePackManifest(parsedManifest);
    if (!vManifest.ok) {
      return { ok: false, profile: null, pack: null, error: vManifest.error };
    }
  }

  let parsedProfile: unknown = null;
  if (hasProfile) {
    try {
      parsedProfile = JSON.parse(new TextDecoder().decode(files['profile.json']));
    } catch {
      return { ok: false, profile: null, pack: null, error: 'profile.json is not valid JSON.' };
    }
    const vProfile = validateGameProfileManifest(parsedProfile);
    if (!vProfile.ok) {
      return { ok: false, profile: null, pack: null, error: vProfile.error };
    }
  }

  let installedPack: ScenePackManifest | null = null;
  if (hasManifest) {
    const packRes = await installScenePack(parsedManifest, files, store);
    if (!packRes.ok) {
      return { ok: false, profile: null, pack: null, error: packRes.error };
    }
    installedPack = packRes.manifest;
  }

  let installedProfile: GameProfileManifest | null = null;
  if (hasProfile) {
    const profRes = await installGameProfile(parsedProfile, store);
    if (!profRes.ok) {
      return { ok: false, profile: null, pack: installedPack, error: profRes.error };
    }
    installedProfile = profRes.profile;
  }

  return { ok: true, profile: installedProfile, pack: installedPack, error: null };
}

/**
 * Resolves the verified runtime enhancement state & optional Tier 2 DepthPackBundle
 * for a game's exact verified ROM identity. Any missing/corrupt pack safely falls
 * back to Tier 1 without throwing or blocking launch.
 */
export async function resolveRuntimeEnhancementForRom(
  rom: { platform?: string; sha256?: string | null; gameCode?: string | null },
  store: ProfileStoreBackend = defaultProfileStore
): Promise<ResolvedRuntimeEnhancement> {
  const profileRecords = await listInstalledProfiles(store);
  const enabledProfiles = profileRecords.filter((r) => r.enabled).map((r) => r.profile);

  const match = matchRomToProfile(rom, enabledProfiles);
  if (match.status !== 'compatible' || !match.profile) {
    return {
      status: match.status,
      profile: match.profile,
      packManifest: null,
      depthPack: null,
      hd2dPackManifest: null,
      hd2dPack: null,
      deprecationWarning: match.deprecationWarning,
      reason: match.reason,
    };
  }

  const profile = match.profile;
  const depthRef = profile.scenePacks.find((sp) => sp.tier === 'depth-aware');
  const hd2dRef = profile.scenePacks.find((sp) => sp.tier === 'hd2d');

  let resolvedDepthManifest: ScenePackManifest | null = null;
  let resolvedDepthBundle: DepthPackBundle | null = null;
  let resolvedHd2dManifest: ScenePackManifest | null = null;
  let resolvedHd2dBundle: Hd2dScenePackBundle | null = null;
  const fallbackNotes: string[] = [];

  const verifyAssetBytes = async (manifest: ScenePackManifest, assetIdOrKind: string, byId = false) => {
    const desc = byId
      ? manifest.assets.find((a) => a.id === assetIdOrKind)
      : manifest.assets.find((a) => a.kind === assetIdOrKind);
    if (!desc) return null;
    const bytes = await toBytes(await store.get(assetBlobKey(desc.sha256)).catch(() => null));
    if (!bytes || bytes.byteLength !== desc.byteLength || computeSha256Hex(bytes) !== desc.sha256) {
      throw new Error(`Asset "${desc.id}" failed runtime SHA-256 verification.`);
    }
    return { desc, bytes };
  };

  if (depthRef) {
    const packRec = (await store
      .get(scenePackKey(depthRef.id))
      .catch(() => null)) as InstalledScenePackRecord | null;
    if (!packRec || !packRec.enabled) {
      fallbackNotes.push(`Scene pack "${depthRef.id}" is not installed or is disabled; using Tier 1.`);
    } else if (
      packRec.manifest.version !== depthRef.version ||
      packRec.manifestSha256 !== depthRef.sha256
    ) {
      fallbackNotes.push(
        `Scene pack "${depthRef.id}" version/hash does not match profile pin; using Tier 1.`
      );
    } else {
      try {
        const dp = await verifyAssetBytes(packRec.manifest, 'depth-map');
        if (!dp || dp.desc.format !== 'rgba8') {
          throw new Error('Missing verified depth-map in pack.');
        }
        const mk = await verifyAssetBytes(packRec.manifest, 'mask-map');
        const nm = await verifyAssetBytes(packRec.manifest, 'normal-map');
        const candidateBundle: DepthPackBundle = {
          id: `${packRec.manifest.packId}@${packRec.manifest.version}`,
          version: packRec.manifest.version,
          depthMap: { width: dp.desc.width!, height: dp.desc.height!, data: dp.bytes },
          maskMap:
            mk && mk.desc.format === 'rgba8'
              ? { width: mk.desc.width!, height: mk.desc.height!, data: mk.bytes }
              : null,
          normalMap:
            nm && nm.desc.format === 'rgba8'
              ? { width: nm.desc.width!, height: nm.desc.height!, data: nm.bytes }
              : null,
          constraints:
            packRec.manifest.constraints || profile.rendering.tier2Constraints || undefined,
          isTestFixture: false,
        };
        const validated = validateDepthPack(candidateBundle);
        if (!validated.ok) {
          throw new Error(validated.error || 'Depth bundle validation failed.');
        }
        resolvedDepthManifest = packRec.manifest;
        resolvedDepthBundle = candidateBundle;
      } catch (err: any) {
        fallbackNotes.push(`Scene pack fallback to Tier 1: ${err?.message || 'asset error'}`);
      }
    }
  }

  if (hd2dRef) {
    const packRec = (await store
      .get(scenePackKey(hd2dRef.id))
      .catch(() => null)) as InstalledScenePackRecord | null;
    if (!packRec || !packRec.enabled) {
      fallbackNotes.push(`HD-2D pack "${hd2dRef.id}" is not installed or is disabled.`);
    } else if (
      packRec.manifest.version !== hd2dRef.version ||
      packRec.manifestSha256 !== hd2dRef.sha256
    ) {
      fallbackNotes.push(`HD-2D pack "${hd2dRef.id}" version/hash does not match profile pin.`);
    } else {
      try {
        const sceneDesc = packRec.manifest.scenes?.[0];
        const geomAsset = sceneDesc?.geometryAssetId
          ? await verifyAssetBytes(packRec.manifest, sceneDesc.geometryAssetId, true)
          : await verifyAssetBytes(packRec.manifest, 'geometry', false);
        if (!geomAsset || geomAsset.desc.format !== 'json') {
          throw new Error('Missing verified JSON geometry asset in HD-2D pack.');
        }
        const geomJson = JSON.parse(new TextDecoder().decode(geomAsset.bytes));
        const geomSafetyErr = inspectDeclarativeSafety(geomJson);
        if (geomSafetyErr) {
          throw new Error(`Unsafe geometry JSON in HD-2D pack: ${geomSafetyErr}`);
        }
        const matAsset = sceneDesc?.materialAssetId
          ? await verifyAssetBytes(packRec.manifest, sceneDesc.materialAssetId, true)
          : await verifyAssetBytes(packRec.manifest, 'material', false);
        if (!matAsset || matAsset.desc.format !== 'rgba8') {
          throw new Error('Missing verified rgba8 material atlas in HD-2D pack.');
        }
        const sprAsset = sceneDesc?.spriteAtlasAssetId
          ? await verifyAssetBytes(packRec.manifest, sceneDesc.spriteAtlasAssetId, true)
          : await verifyAssetBytes(packRec.manifest, 'sprite-atlas', false);

        const candidateHd2d: Hd2dScenePackBundle = {
          id: `${packRec.manifest.packId}@${packRec.manifest.version}`,
          version: packRec.manifest.version,
          sceneId: sceneDesc?.sceneId || geomJson.sceneId || 'scene-01',
          sceneLabel:
            sceneDesc?.label || geomJson.sceneLabel || `${packRec.manifest.packId} (Scene Slice)`,
          isVerticalSlice: geomJson.isVerticalSlice !== false,
          camera: sceneDesc?.cameraPreset
            ? {
                fovDeg: sceneDesc.cameraPreset.fovDeg,
                position: sceneDesc.cameraPreset.position,
                target: sceneDesc.cameraPreset.target,
                near: geomJson.camera?.near ?? 0.35,
                far: geomJson.camera?.far ?? 32.0,
                maxSway: geomJson.camera?.maxSway ?? [0.65, 0.28],
              }
            : geomJson.camera,
          lighting: sceneDesc?.lightingPreset
            ? {
                ambientColor: sceneDesc.lightingPreset.ambientColor,
                ambientIntensity: sceneDesc.lightingPreset.ambientIntensity,
                sunDirection: sceneDesc.lightingPreset.sunDirection,
                sunColor: sceneDesc.lightingPreset.sunColor,
                sunIntensity: sceneDesc.lightingPreset.sunIntensity,
                castShadows: sceneDesc.lightingPreset.castShadows !== false,
                pointLights: geomJson.lighting?.pointLights || [],
              }
            : geomJson.lighting,
          mesh: geomJson.mesh,
          materialAtlas: {
            width: matAsset.desc.width!,
            height: matAsset.desc.height!,
            data: matAsset.bytes,
          },
          spriteAtlas:
            sprAsset && sprAsset.desc.format === 'rgba8'
              ? {
                  width: sprAsset.desc.width!,
                  height: sprAsset.desc.height!,
                  data: sprAsset.bytes,
                }
              : null,
          sprites: geomJson.sprites || [],
        };

        const validatedHd2d = validateHd2dScenePack(candidateHd2d);
        if (!validatedHd2d.ok) {
          throw new Error(validatedHd2d.error || 'HD-2D scene bundle validation failed.');
        }
        resolvedHd2dManifest = packRec.manifest;
        resolvedHd2dBundle = candidateHd2d;
      } catch (err: any) {
        fallbackNotes.push(`HD-2D pack fallback to Tier 1: ${err?.message || 'asset error'}`);
      }
    }
  }

  const anyRequestedFailed =
    fallbackNotes.length > 0 && !resolvedDepthBundle && !resolvedHd2dBundle;

  const activePackLabel = resolvedHd2dManifest
    ? `Active HD-2D slice: ${resolvedHd2dManifest.packId} v${resolvedHd2dManifest.version}`
    : resolvedDepthManifest
      ? `Active pack: ${resolvedDepthManifest.packId} v${resolvedDepthManifest.version}`
      : match.reason;

  return {
    status: anyRequestedFailed ? 'pack-fallback-tier1' : 'compatible',
    profile,
    packManifest: resolvedDepthManifest || resolvedHd2dManifest,
    depthPack: resolvedDepthBundle,
    hd2dPackManifest: resolvedHd2dManifest,
    hd2dPack: resolvedHd2dBundle,
    deprecationWarning: match.deprecationWarning,
    reason: fallbackNotes.length > 0 ? fallbackNotes.join(' ') : activePackLabel,
  };
}
