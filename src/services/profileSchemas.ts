import type { RomPlatform } from './romIdentity.ts';
import type { DepthProfileConstraints } from '../renderer/depthTypes.ts';
import type { PatchManifestEntry } from './romEnhancement.ts';
import {
  HARD_MAX_DEPTH_ASSET_DIM,
  MIN_DEPTH_ASSET_DIM,
  normalizeProfileConstraints,
} from '../renderer/depthTypes.ts';

export const CURRENT_PROFILE_SCHEMA_VERSION = 1;
export const CURRENT_SCENE_PACK_SCHEMA_VERSION = 1;
export const MAX_SCENE_ASSET_BYTES = 32 * 1024 * 1024; // 32 MB per asset ceiling

export type EnhancementTierId = 'universal' | 'depth-aware' | 'hd2d';

export type SceneAssetKind =
  | 'depth-map'
  | 'mask-map'
  | 'normal-map'
  | 'layer-image'
  | 'geometry'
  | 'material'
  | 'sprite-atlas';

export type SceneAssetFormat = 'rgba8' | 'json' | 'glb';

export interface SupportedRomHashEntry {
  algorithm: 'sha256';
  value: string;
  revision: string;
  gameCode?: string;
}

export interface ProfileScenePackRef {
  id: string;
  version: string;
  tier: 'depth-aware' | 'hd2d';
  sha256: string;
}

export interface ProfileDeprecationInfo {
  reason: string;
  replacedBy?: string;
}

export interface GameProfileManifest {
  schemaVersion: 1;
  gameId: string;
  title?: string;
  platform: RomPlatform;
  profileVersion: string;
  supportedRomHashes: SupportedRomHashEntry[];
  rendering: {
    supportedTiers: EnhancementTierId[];
    defaultTier: EnhancementTierId;
    pixelPreservation: boolean;
    tier2Constraints?: DepthProfileConstraints;
  };
  patches: PatchManifestEntry[];
  scenePacks: ProfileScenePackRef[];
  limitations: string[];
  deprecated?: ProfileDeprecationInfo;
}

export interface ScenePackAssetDescriptor {
  id: string;
  kind: SceneAssetKind;
  path: string;
  format: SceneAssetFormat;
  sha256: string;
  byteLength: number;
  width?: number;
  height?: number;
}

export interface Hd2dSceneDescriptor {
  sceneId: string;
  label?: string;
  geometryAssetId: string;
  materialAssetId?: string;
  spriteAtlasAssetId?: string;
  cameraPreset?: {
    fovDeg: number;
    position: [number, number, number];
    target: [number, number, number];
  };
  lightingPreset?: {
    ambientColor: [number, number, number];
    ambientIntensity: number;
    sunDirection: [number, number, number];
    sunColor: [number, number, number];
    sunIntensity: number;
    castShadows?: boolean;
  };
}

export interface ScenePackManifest {
  schemaVersion: 1;
  packId: string;
  gameId: string;
  platform: RomPlatform;
  version: string;
  tier: 'depth-aware' | 'hd2d';
  dependsOn: string[];
  assets: ScenePackAssetDescriptor[];
  constraints?: DepthProfileConstraints;
  scenes?: Hd2dSceneDescriptor[];
  deprecated?: ProfileDeprecationInfo;
}

export type ProfileCompatibilityStatus =
  | 'compatible'
  | 'incompatible-revision'
  | 'missing-rom-hash'
  | 'unsupported';

export interface ProfileMatchResult {
  status: ProfileCompatibilityStatus;
  profile: GameProfileManifest | null;
  matchedHash: SupportedRomHashEntry | null;
  deprecationWarning: string | null;
  reason: string;
}

const SLUG_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/i;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

const FORBIDDEN_DECLARATIVE_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'script',
  'scripts',
  'eval',
  'code',
  'exec',
  'execute',
  'onload',
  'onerror',
  'handler',
  'wasm',
  'function',
]);

const ALLOWED_PROFILE_TOP_KEYS = new Set([
  'schemaVersion',
  'gameId',
  'title',
  'platform',
  'profileVersion',
  'supportedRomHashes',
  'rendering',
  'patches',
  'scenePacks',
  'limitations',
  'deprecated',
]);

const ALLOWED_PACK_TOP_KEYS = new Set([
  'schemaVersion',
  'packId',
  'gameId',
  'platform',
  'version',
  'tier',
  'dependsOn',
  'assets',
  'constraints',
  'scenes',
  'deprecated',
]);

const VALID_PLATFORMS = new Set<string>(['gb', 'gbc', 'gba', 'nds']);
const VALID_PATCH_FORMATS = new Set<string>(['bps', 'ups', 'xdelta']);
const VALID_TIERS = new Set<string>(['universal', 'depth-aware', 'hd2d']);
const VALID_ASSET_KINDS = new Set<string>([
  'depth-map',
  'mask-map',
  'normal-map',
  'layer-image',
  'geometry',
  'material',
  'sprite-atlas',
]);
const VALID_ASSET_FORMATS = new Set<string>(['rgba8', 'json', 'glb']);

function isFiniteVec3(v: unknown): v is [number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

export function inspectDeclarativeSafety(node: unknown, depth = 0): string | null {
  if (depth > 8) return 'Manifest exceeds maximum nesting depth (8).';
  if (typeof node === 'function' || typeof node === 'symbol') {
    return 'Manifest contains non-declarative executable values.';
  }
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const err = inspectDeclarativeSafety(node[i], depth + 1);
      if (err) return err;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_DECLARATIVE_KEYS.has(key.toLowerCase())) {
      return `Manifest contains forbidden executable or unsafe field "${key}".`;
    }
    const err = inspectDeclarativeSafety(obj[key], depth + 1);
    if (err) return err;
  }
  return null;
}

function isSafeRelativeAssetPath(p: unknown): p is string {
  if (typeof p !== 'string') return false;
  const trimmed = p.trim();
  if (!trimmed || trimmed.length > 180) return false;
  if (
    trimmed.startsWith('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    trimmed.includes('://') ||
    trimmed.includes('\0')
  ) {
    return false;
  }
  return true;
}

export interface ProfileMigrationResult {
  ok: boolean;
  migrated: Record<string, unknown> | null;
  error: string | null;
}

/**
 * Explicit schema migration for GameProfileManifest (e.g. draft v0 -> v1).
 */
export function migrateProfileManifest(raw: unknown): ProfileMigrationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, migrated: null, error: 'Profile manifest must be a JSON object.' };
  }
  const safetyErr = inspectDeclarativeSafety(raw);
  if (safetyErr) return { ok: false, migrated: null, error: safetyErr };

  const src = { ...(raw as Record<string, unknown>) };
  if (src.schemaVersion === 0) {
    // Explicit v0 -> v1 upgrade: `version` -> `profileVersion`, string[] `romHashes` -> object[]
    const legacyHashes = Array.isArray(src.romHashes) ? src.romHashes : [];
    const upgradedHashes = legacyHashes
      .filter((h): h is string => typeof h === 'string')
      .map((h, idx) => ({
        algorithm: 'sha256' as const,
        value: h.trim().toLowerCase(),
        revision: `legacy-${idx + 1}`,
      }));
    const migrated: Record<string, unknown> = {
      schemaVersion: 1,
      gameId: src.gameId,
      title: src.title,
      platform: src.platform,
      profileVersion: src.profileVersion || src.version || '1.0.0',
      supportedRomHashes: src.supportedRomHashes || upgradedHashes,
      rendering: src.rendering || {
        supportedTiers: ['universal'],
        defaultTier: 'universal',
        pixelPreservation: true,
      },
      patches: src.patches || [],
      scenePacks: src.scenePacks || [],
      limitations: src.limitations || [],
      ...(src.deprecated ? { deprecated: src.deprecated } : {}),
    };
    return { ok: true, migrated, error: null };
  }

  if (src.schemaVersion !== CURRENT_PROFILE_SCHEMA_VERSION) {
    return {
      ok: false,
      migrated: null,
      error: `Unsupported profile schemaVersion "${String(src.schemaVersion)}" (expected ${CURRENT_PROFILE_SCHEMA_VERSION}).`,
    };
  }
  return { ok: true, migrated: src, error: null };
}

export function validateGameProfileManifest(
  raw: unknown
): { ok: boolean; profile: GameProfileManifest | null; error: string | null } {
  const mig = migrateProfileManifest(raw);
  if (!mig.ok || !mig.migrated) {
    return { ok: false, profile: null, error: mig.error };
  }
  const obj = mig.migrated;

  for (const key of Object.keys(obj)) {
    if (!ALLOWED_PROFILE_TOP_KEYS.has(key)) {
      return { ok: false, profile: null, error: `Unknown profile field "${key}".` };
    }
  }

  const gameId = typeof obj.gameId === 'string' ? obj.gameId.trim() : '';
  if (!SLUG_RE.test(gameId)) {
    return { ok: false, profile: null, error: 'Invalid or missing profile "gameId".' };
  }

  const platform = typeof obj.platform === 'string' ? obj.platform.toLowerCase() : '';
  if (!VALID_PLATFORMS.has(platform)) {
    return { ok: false, profile: null, error: `Unsupported platform "${String(obj.platform)}".` };
  }

  const profileVersion = typeof obj.profileVersion === 'string' ? obj.profileVersion.trim() : '';
  if (!SEMVER_RE.test(profileVersion)) {
    return { ok: false, profile: null, error: `Invalid profileVersion "${profileVersion}".` };
  }

  if (!Array.isArray(obj.supportedRomHashes) || obj.supportedRomHashes.length === 0) {
    return {
      ok: false,
      profile: null,
      error: 'Profile must declare at least one verified SHA-256 entry in supportedRomHashes.',
    };
  }

  const hashes: SupportedRomHashEntry[] = [];
  const seenHashes = new Set<string>();
  for (const item of obj.supportedRomHashes) {
    if (!item || typeof item !== 'object') {
      return { ok: false, profile: null, error: 'Invalid entry in supportedRomHashes.' };
    }
    const h = item as Record<string, unknown>;
    const val = typeof h.value === 'string' ? h.value.trim().toLowerCase() : '';
    const rev = typeof h.revision === 'string' ? h.revision.trim() : '';
    if (h.algorithm !== 'sha256' || !SHA256_RE.test(val) || !rev) {
      return {
        ok: false,
        profile: null,
        error: 'Each supportedRomHashes entry requires algorithm="sha256", 64-hex value, and revision.',
      };
    }
    if (seenHashes.has(val)) continue;
    seenHashes.add(val);
    hashes.push({
      algorithm: 'sha256',
      value: val,
      revision: rev,
      ...(typeof h.gameCode === 'string' && h.gameCode.trim()
        ? { gameCode: h.gameCode.trim().toUpperCase() }
        : {}),
    });
  }

  if (!obj.rendering || typeof obj.rendering !== 'object') {
    return { ok: false, profile: null, error: 'Profile missing "rendering" configuration.' };
  }
  const rend = obj.rendering as Record<string, unknown>;
  if (!Array.isArray(rend.supportedTiers) || rend.supportedTiers.length === 0) {
    return { ok: false, profile: null, error: 'rendering.supportedTiers must be a non-empty array.' };
  }
  const supportedTiers: EnhancementTierId[] = [];
  for (const t of rend.supportedTiers) {
    if (typeof t !== 'string' || !VALID_TIERS.has(t)) {
      return { ok: false, profile: null, error: `Unknown rendering tier "${String(t)}".` };
    }
    if (!supportedTiers.includes(t as EnhancementTierId)) {
      supportedTiers.push(t as EnhancementTierId);
    }
  }
  if (!supportedTiers.includes('universal')) {
    supportedTiers.unshift('universal');
  }
  const defaultTier = String(rend.defaultTier || 'universal') as EnhancementTierId;
  if (!supportedTiers.includes(defaultTier)) {
    return {
      ok: false,
      profile: null,
      error: `rendering.defaultTier "${defaultTier}" must be listed in supportedTiers.`,
    };
  }

  const scenePacks: ProfileScenePackRef[] = [];
  if (obj.scenePacks !== undefined) {
    if (!Array.isArray(obj.scenePacks)) {
      return { ok: false, profile: null, error: 'scenePacks must be an array.' };
    }
    for (const sp of obj.scenePacks) {
      if (!sp || typeof sp !== 'object') {
        return { ok: false, profile: null, error: 'Malformed scenePacks reference.' };
      }
      const r = sp as Record<string, unknown>;
      const id = typeof r.id === 'string' ? r.id.trim() : '';
      const ver = typeof r.version === 'string' ? r.version.trim() : '';
      const tier = String(r.tier || '');
      const sha = typeof r.sha256 === 'string' ? r.sha256.trim().toLowerCase() : '';
      if (
        !SLUG_RE.test(id) ||
        !SEMVER_RE.test(ver) ||
        (tier !== 'depth-aware' && tier !== 'hd2d') ||
        !SHA256_RE.test(sha)
      ) {
        return {
          ok: false,
          profile: null,
          error: `Invalid scenePack reference "${id || '?'}" (requires slug id, semver, tier, 64-hex sha256).`,
        };
      }
      scenePacks.push({ id, version: ver, tier, sha256: sha });
    }
  }

  let deprecated: ProfileDeprecationInfo | undefined;
  if (obj.deprecated !== undefined) {
    if (!obj.deprecated || typeof obj.deprecated !== 'object') {
      return { ok: false, profile: null, error: 'Invalid deprecated metadata.' };
    }
    const d = obj.deprecated as Record<string, unknown>;
    if (typeof d.reason !== 'string' || !d.reason.trim()) {
      return { ok: false, profile: null, error: 'deprecated.reason must be a non-empty string.' };
    }
    deprecated = {
      reason: d.reason.trim(),
      ...(typeof d.replacedBy === 'string' && d.replacedBy.trim()
        ? { replacedBy: d.replacedBy.trim() }
        : {}),
    };
  }

  const limitations = Array.isArray(obj.limitations)
    ? obj.limitations.filter((x): x is string => typeof x === 'string')
    : [];

  const patches: PatchManifestEntry[] = [];
  if (obj.patches !== undefined) {
    if (!Array.isArray(obj.patches)) {
      return { ok: false, profile: null, error: 'patches must be an array.' };
    }
    for (const p of obj.patches) {
      if (!p || typeof p !== 'object' || Array.isArray(p)) {
        return { ok: false, profile: null, error: 'Malformed patch entry in profile "patches".' };
      }
      const pObj = p as Record<string, unknown>;
      const pId = typeof pObj.id === 'string' ? pObj.id.trim() : '';
      if (!pId) {
        return { ok: false, profile: null, error: 'Each patch entry must have a non-empty "id".' };
      }
      const pFmt = typeof pObj.format === 'string' ? pObj.format.trim().toLowerCase() : '';
      if (!VALID_PATCH_FORMATS.has(pFmt)) {
        return {
          ok: false,
          profile: null,
          error: `Patch entry "${pId}" has unsupported format "${String(pObj.format)}".`,
        };
      }
      if (pObj.expectedSourceSha256 !== undefined) {
        const expSrc =
          typeof pObj.expectedSourceSha256 === 'string'
            ? pObj.expectedSourceSha256.trim().toLowerCase()
            : '';
        if (!SHA256_RE.test(expSrc)) {
          return {
            ok: false,
            profile: null,
            error: `Patch entry "${pId}" has invalid expectedSourceSha256.`,
          };
        }
      }
      if (pObj.expectedOutputSha256 !== undefined) {
        const expOut =
          typeof pObj.expectedOutputSha256 === 'string'
            ? pObj.expectedOutputSha256.trim().toLowerCase()
            : '';
        if (!SHA256_RE.test(expOut)) {
          return {
            ok: false,
            profile: null,
            error: `Patch entry "${pId}" has invalid expectedOutputSha256.`,
          };
        }
      }
      if (pObj.sha256 !== undefined) {
        const pSha =
          typeof pObj.sha256 === 'string' ? pObj.sha256.trim().toLowerCase() : '';
        if (!SHA256_RE.test(pSha)) {
          return {
            ok: false,
            profile: null,
            error: `Patch entry "${pId}" has invalid sha256.`,
          };
        }
      }
      patches.push(p as PatchManifestEntry);
    }
  }

  return {
    ok: true,
    error: null,
    profile: {
      schemaVersion: 1,
      gameId,
      ...(typeof obj.title === 'string' && obj.title.trim() ? { title: obj.title.trim() } : {}),
      platform: platform as RomPlatform,
      profileVersion,
      supportedRomHashes: hashes,
      rendering: {
        supportedTiers,
        defaultTier,
        pixelPreservation: rend.pixelPreservation !== false,
        ...(rend.tier2Constraints
          ? {
              tier2Constraints: normalizeProfileConstraints(
                rend.tier2Constraints as DepthProfileConstraints
              ),
            }
          : {}),
      },
      patches,
      scenePacks,
      limitations,
      ...(deprecated ? { deprecated } : {}),
    },
  };
}

export function validateScenePackManifest(
  raw: unknown,
  maxDim = HARD_MAX_DEPTH_ASSET_DIM
): { ok: boolean; manifest: ScenePackManifest | null; error: string | null } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, manifest: null, error: 'Scene-pack manifest must be a JSON object.' };
  }
  const safetyErr = inspectDeclarativeSafety(raw);
  if (safetyErr) return { ok: false, manifest: null, error: safetyErr };

  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== CURRENT_SCENE_PACK_SCHEMA_VERSION) {
    return {
      ok: false,
      manifest: null,
      error: `Unsupported scene-pack schemaVersion "${String(obj.schemaVersion)}" (expected ${CURRENT_SCENE_PACK_SCHEMA_VERSION}).`,
    };
  }

  for (const key of Object.keys(obj)) {
    if (!ALLOWED_PACK_TOP_KEYS.has(key)) {
      return { ok: false, manifest: null, error: `Unknown scene-pack field "${key}".` };
    }
  }

  const packId = typeof obj.packId === 'string' ? obj.packId.trim() : '';
  const gameId = typeof obj.gameId === 'string' ? obj.gameId.trim() : '';
  const version = typeof obj.version === 'string' ? obj.version.trim() : '';
  const platform = typeof obj.platform === 'string' ? obj.platform.toLowerCase() : '';
  const tier = String(obj.tier || '');

  if (!SLUG_RE.test(packId) || !SLUG_RE.test(gameId)) {
    return { ok: false, manifest: null, error: 'Invalid packId or gameId slug.' };
  }
  if (!SEMVER_RE.test(version)) {
    return { ok: false, manifest: null, error: `Invalid scene-pack version "${version}".` };
  }
  if (!VALID_PLATFORMS.has(platform)) {
    return { ok: false, manifest: null, error: `Unsupported platform "${platform}".` };
  }
  if (tier !== 'depth-aware' && tier !== 'hd2d') {
    return { ok: false, manifest: null, error: `Invalid scene-pack tier "${tier}".` };
  }

  const dependsOn: string[] = [];
  const seenDeps = new Set<string>();
  if (obj.dependsOn !== undefined) {
    if (!Array.isArray(obj.dependsOn)) {
      return { ok: false, manifest: null, error: 'dependsOn must be an array of pack IDs.' };
    }
    for (const dep of obj.dependsOn) {
      if (typeof dep !== 'string' || !SLUG_RE.test(dep.trim())) {
        return { ok: false, manifest: null, error: `Invalid dependency pack ID "${String(dep)}".` };
      }
      const cleanDep = dep.trim();
      if (cleanDep === packId) {
        return { ok: false, manifest: null, error: `Scene pack "${packId}" cannot depend on itself.` };
      }
      if (!seenDeps.has(cleanDep)) {
        seenDeps.add(cleanDep);
        dependsOn.push(cleanDep);
      }
    }
  }

  if (!Array.isArray(obj.assets) || obj.assets.length === 0) {
    return { ok: false, manifest: null, error: 'Scene pack must declare at least one asset.' };
  }

  const capDim = Math.min(HARD_MAX_DEPTH_ASSET_DIM, Math.max(MIN_DEPTH_ASSET_DIM, maxDim));
  const assets: ScenePackAssetDescriptor[] = [];
  const seenAssetIds = new Set<string>();
  for (const item of obj.assets) {
    if (!item || typeof item !== 'object') {
      return { ok: false, manifest: null, error: 'Malformed asset descriptor.' };
    }
    const a = item as Record<string, unknown>;
    const id = typeof a.id === 'string' ? a.id.trim() : '';
    const kind = String(a.kind || '');
    const format = String(a.format || '');
    const path = a.path;
    const sha = typeof a.sha256 === 'string' ? a.sha256.trim().toLowerCase() : '';
    const byteLength = Number(a.byteLength);

    if (!SLUG_RE.test(id) || seenAssetIds.has(id)) {
      return { ok: false, manifest: null, error: `Invalid or duplicate asset id "${id}".` };
    }
    seenAssetIds.add(id);
    if (!VALID_ASSET_KINDS.has(kind)) {
      return { ok: false, manifest: null, error: `Unsupported asset kind "${kind}".` };
    }
    if (!VALID_ASSET_FORMATS.has(format)) {
      return { ok: false, manifest: null, error: `Unsupported asset format "${format}".` };
    }
    if (!isSafeRelativeAssetPath(path)) {
      return { ok: false, manifest: null, error: `Unsafe asset path "${String(path)}".` };
    }
    if (!SHA256_RE.test(sha)) {
      return { ok: false, manifest: null, error: `Asset "${id}" requires a 64-hex sha256.` };
    }
    if (!Number.isInteger(byteLength) || byteLength <= 0 || byteLength > MAX_SCENE_ASSET_BYTES) {
      return { ok: false, manifest: null, error: `Asset "${id}" has invalid byteLength (${String(a.byteLength)}).` };
    }

    let width: number | undefined;
    let height: number | undefined;
    if (format === 'rgba8') {
      const w = Number(a.width);
      const h = Number(a.height);
      if (!Number.isInteger(w) || !Number.isInteger(h) || w < MIN_DEPTH_ASSET_DIM || h < MIN_DEPTH_ASSET_DIM || w > capDim || h > capDim) {
        return { ok: false, manifest: null, error: `Asset "${id}" has invalid rgba8 dimensions (${String(a.width)}x${String(a.height)}).` };
      }
      if (byteLength !== w * h * 4) {
        return {
          ok: false,
          manifest: null,
          error: `Asset "${id}" byteLength (${byteLength}) does not match ${w}x${h}x4 (${w * h * 4}).`,
        };
      }
      width = w;
      height = h;
    }

    assets.push({
      id,
      kind: kind as SceneAssetKind,
      path: path.trim(),
      format: format as SceneAssetFormat,
      sha256: sha,
      byteLength,
      ...(width !== undefined ? { width, height } : {}),
    });
  }

  if (tier === 'depth-aware' && !assets.some((a) => a.kind === 'depth-map' && a.format === 'rgba8')) {
    return {
      ok: false,
      manifest: null,
      error: 'A depth-aware scene pack must include at least one rgba8 "depth-map" asset.',
    };
  }

  if (tier === 'hd2d') {
    if (!assets.some((a) => a.kind === 'geometry' && a.format === 'json')) {
      return {
        ok: false,
        manifest: null,
        error: 'An hd2d scene pack must include at least one json "geometry" asset.',
      };
    }
    if (!assets.some((a) => a.kind === 'material' && a.format === 'rgba8')) {
      return {
        ok: false,
        manifest: null,
        error: 'An hd2d scene pack must include at least one rgba8 "material" atlas asset.',
      };
    }
  }

  let scenes: Hd2dSceneDescriptor[] | undefined;
  if (obj.scenes !== undefined) {
    if (!Array.isArray(obj.scenes) || (tier === 'hd2d' && obj.scenes.length === 0)) {
      return {
        ok: false,
        manifest: null,
        error: 'Scene-pack "scenes" must be a non-empty array for hd2d packs.',
      };
    }
    scenes = [];
    const seenSceneIds = new Set<string>();
    for (const sc of obj.scenes) {
      if (!sc || typeof sc !== 'object' || Array.isArray(sc)) {
        return { ok: false, manifest: null, error: 'Malformed scene descriptor in "scenes".' };
      }
      const sObj = sc as Record<string, unknown>;
      const sceneId = typeof sObj.sceneId === 'string' ? sObj.sceneId.trim() : '';
      const geometryAssetId =
        typeof sObj.geometryAssetId === 'string' ? sObj.geometryAssetId.trim() : '';
      if (!SLUG_RE.test(sceneId) || seenSceneIds.has(sceneId)) {
        return {
          ok: false,
          manifest: null,
          error: `Scene "${sceneId || '?'}" has an invalid or duplicate sceneId.`,
        };
      }
      seenSceneIds.add(sceneId);
      if (!seenAssetIds.has(geometryAssetId)) {
        return {
          ok: false,
          manifest: null,
          error: `Scene "${sceneId}" must reference a valid declared geometryAssetId.`,
        };
      }
      let label: string | undefined;
      if (sObj.label !== undefined) {
        if (typeof sObj.label !== 'string' || !sObj.label.trim()) {
          return {
            ok: false,
            manifest: null,
            error: `Scene "${sceneId}" label must be a non-empty string when provided.`,
          };
        }
        label = sObj.label.trim();
      }
      let materialAssetId: string | undefined;
      if (sObj.materialAssetId !== undefined) {
        if (typeof sObj.materialAssetId !== 'string' || !seenAssetIds.has(sObj.materialAssetId.trim())) {
          return {
            ok: false,
            manifest: null,
            error: `Scene "${sceneId}" references unknown materialAssetId.`,
          };
        }
        materialAssetId = sObj.materialAssetId.trim();
      }
      let spriteAtlasAssetId: string | undefined;
      if (sObj.spriteAtlasAssetId !== undefined) {
        if (
          typeof sObj.spriteAtlasAssetId !== 'string' ||
          !seenAssetIds.has(sObj.spriteAtlasAssetId.trim())
        ) {
          return {
            ok: false,
            manifest: null,
            error: `Scene "${sceneId}" references unknown spriteAtlasAssetId.`,
          };
        }
        spriteAtlasAssetId = sObj.spriteAtlasAssetId.trim();
      }
      let cameraPreset: Hd2dSceneDescriptor['cameraPreset'] | undefined;
      if (sObj.cameraPreset !== undefined) {
        if (!sObj.cameraPreset || typeof sObj.cameraPreset !== 'object' || Array.isArray(sObj.cameraPreset)) {
          return { ok: false, manifest: null, error: `Scene "${sceneId}" has invalid cameraPreset.` };
        }
        const cam = sObj.cameraPreset as Record<string, unknown>;
        if (
          typeof cam.fovDeg !== 'number' ||
          !Number.isFinite(cam.fovDeg) ||
          cam.fovDeg <= 0 ||
          cam.fovDeg >= 180 ||
          !isFiniteVec3(cam.position) ||
          !isFiniteVec3(cam.target)
        ) {
          return {
            ok: false,
            manifest: null,
            error: `Scene "${sceneId}" cameraPreset requires finite fovDeg (0..180), position[3], and target[3].`,
          };
        }
        cameraPreset = {
          fovDeg: cam.fovDeg,
          position: [...cam.position] as [number, number, number],
          target: [...cam.target] as [number, number, number],
        };
      }
      let lightingPreset: Hd2dSceneDescriptor['lightingPreset'] | undefined;
      if (sObj.lightingPreset !== undefined) {
        if (!sObj.lightingPreset || typeof sObj.lightingPreset !== 'object' || Array.isArray(sObj.lightingPreset)) {
          return { ok: false, manifest: null, error: `Scene "${sceneId}" has invalid lightingPreset.` };
        }
        const lit = sObj.lightingPreset as Record<string, unknown>;
        if (
          !isFiniteVec3(lit.ambientColor) ||
          typeof lit.ambientIntensity !== 'number' ||
          !Number.isFinite(lit.ambientIntensity) ||
          lit.ambientIntensity < 0 ||
          !isFiniteVec3(lit.sunDirection) ||
          !isFiniteVec3(lit.sunColor) ||
          typeof lit.sunIntensity !== 'number' ||
          !Number.isFinite(lit.sunIntensity) ||
          lit.sunIntensity < 0 ||
          (lit.castShadows !== undefined && typeof lit.castShadows !== 'boolean')
        ) {
          return {
            ok: false,
            manifest: null,
            error: `Scene "${sceneId}" lightingPreset contains invalid lighting parameters.`,
          };
        }
        lightingPreset = {
          ambientColor: [...lit.ambientColor] as [number, number, number],
          ambientIntensity: lit.ambientIntensity,
          sunDirection: [...lit.sunDirection] as [number, number, number],
          sunColor: [...lit.sunColor] as [number, number, number],
          sunIntensity: lit.sunIntensity,
          ...(typeof lit.castShadows === 'boolean' ? { castShadows: lit.castShadows } : {}),
        };
      }
      scenes.push({
        sceneId,
        ...(label !== undefined ? { label } : {}),
        geometryAssetId,
        ...(materialAssetId !== undefined ? { materialAssetId } : {}),
        ...(spriteAtlasAssetId !== undefined ? { spriteAtlasAssetId } : {}),
        ...(cameraPreset !== undefined ? { cameraPreset } : {}),
        ...(lightingPreset !== undefined ? { lightingPreset } : {}),
      });
    }
  }
  let deprecated: ProfileDeprecationInfo | undefined;
  if (obj.deprecated !== undefined) {
    if (!obj.deprecated || typeof obj.deprecated !== 'object' || Array.isArray(obj.deprecated)) {
      return { ok: false, manifest: null, error: 'Invalid deprecated metadata.' };
    }
    const d = obj.deprecated as Record<string, unknown>;
    if (typeof d.reason !== 'string' || !d.reason.trim()) {
      return { ok: false, manifest: null, error: 'deprecated.reason must be a non-empty string.' };
    }
    if (d.replacedBy !== undefined && (typeof d.replacedBy !== 'string' || !d.replacedBy.trim())) {
      return {
        ok: false,
        manifest: null,
        error: 'deprecated.replacedBy must be a non-empty string when provided.',
      };
    }
    deprecated = {
      reason: d.reason.trim(),
      ...(typeof d.replacedBy === 'string' && d.replacedBy.trim()
        ? { replacedBy: d.replacedBy.trim() }
        : {}),
    };
  }

  return {
    ok: true,
    error: null,
    manifest: {
      schemaVersion: 1,
      packId,
      gameId,
      platform: platform as RomPlatform,
      version,
      tier: tier as 'depth-aware' | 'hd2d',
      dependsOn,
      assets,
      ...(obj.constraints
        ? { constraints: normalizeProfileConstraints(obj.constraints as DepthProfileConstraints) }
        : {}),
      ...(scenes ? { scenes } : {}),
      ...(deprecated ? { deprecated } : {}),
    },
  };
}

export function validateScenePackGraph(
  packs: ScenePackManifest[]
): { ok: boolean; error: string | null } {
  const byId = new Map<string, ScenePackManifest>();
  for (const p of packs) {
    byId.set(p.packId, p);
  }
  for (const p of packs) {
    for (const dep of p.dependsOn) {
      const target = byId.get(dep);
      if (!target) {
        return { ok: false, error: `Scene pack "${p.packId}" requires missing pack "${dep}".` };
      }
      if (target.platform !== p.platform) {
        return {
          ok: false,
          error: `Scene pack "${p.packId}" (${p.platform}) cannot depend on "${dep}" (${target.platform}).`,
        };
      }
    }
  }

  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (pack: ScenePackManifest): string | null => {
    const st = state.get(pack.packId);
    if (st === 'done') return null;
    if (st === 'visiting') {
      return `Dependency cycle detected in scene packs involving "${pack.packId}".`;
    }
    state.set(pack.packId, 'visiting');
    for (const depId of pack.dependsOn) {
      const err = visit(byId.get(depId)!);
      if (err) return err;
    }
    state.set(pack.packId, 'done');
    return null;
  };

  for (const p of packs) {
    const err = visit(p);
    if (err) return { ok: false, error: err };
  }
  return { ok: true, error: null };
}

export function matchRomToProfile(
  rom: { platform?: string; sha256?: string | null; gameCode?: string | null },
  profiles: GameProfileManifest[]
): ProfileMatchResult {
  const sha = typeof rom.sha256 === 'string' ? rom.sha256.trim().toLowerCase() : '';
  if (!SHA256_RE.test(sha)) {
    return {
      status: 'missing-rom-hash',
      profile: null,
      matchedHash: null,
      deprecationWarning: null,
      reason: 'ROM SHA-256 identity has not been computed yet.',
    };
  }

  const normPlatform = String(rom.platform || '').toLowerCase();
  const normCode = typeof rom.gameCode === 'string' ? rom.gameCode.trim().toUpperCase() : '';

  for (const prof of profiles) {
    if (normPlatform && prof.platform !== normPlatform) continue;
    const hit = prof.supportedRomHashes.find((h) => h.value === sha);
    if (hit) {
      const depWarn = prof.deprecated
        ? `Profile "${prof.gameId}" is deprecated: ${prof.deprecated.reason}${
            prof.deprecated.replacedBy ? ` (use ${prof.deprecated.replacedBy})` : ''
          }`
        : null;
      return {
        status: 'compatible',
        profile: prof,
        matchedHash: hit,
        deprecationWarning: depWarn,
        reason: `Verified SHA-256 match (${hit.revision}).`,
      };
    }
  }

  // Check if an installed profile targets the same cartridge gameCode on this platform,
  // meaning the user has a different/unverified ROM revision!
  if (normCode) {
    const revisionMismatch = profiles.find(
      (prof) =>
        (!normPlatform || prof.platform === normPlatform) &&
        prof.supportedRomHashes.some((h) => h.gameCode === normCode)
    );
    if (revisionMismatch) {
      return {
        status: 'incompatible-revision',
        profile: revisionMismatch,
        matchedHash: null,
        deprecationWarning: null,
        reason: `ROM revision (${normCode}, SHA-256 ${sha.slice(0, 10)}…) is not verified for profile "${revisionMismatch.gameId}".`,
      };
    }
  }

  return {
    status: 'unsupported',
    profile: null,
    matchedHash: null,
    deprecationWarning: null,
    reason: 'No matching game profile installed. Universal Tier 1 enhancement remains available.',
  };
}
