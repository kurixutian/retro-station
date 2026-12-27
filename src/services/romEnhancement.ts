import type { RomIdentity, RomPlatform } from './romIdentity.ts';
import { computeSha256Hex, identifyRomBytes } from './romIdentity.ts';
import { applyRomPatch } from './bpsPatcher.ts';
import { computeCrc32, formatCrc32Hex, MAX_PATCHED_ROM_BYTES } from './patchCommon.ts';

export type SupportedPatchFormat = 'bps' | 'ups' | 'xdelta';

export interface PatchManifestEntry {
  id: string;
  name: string;
  version: string;
  format: SupportedPatchFormat;
  platform: RomPlatform;
  expectedSourceSha256: string;
  expectedOutputSha256?: string;
  dependsOn?: string[];
  conflictsWith?: string[];
  stackable?: boolean;
  order?: number;
  author?: string;
  license?: string;
  notes?: string;
}

export interface PatchValidationResult {
  ok: boolean;
  error: string | null;
  orderedEntries: PatchManifestEntry[];
}

export interface PatchStepInput {
  manifest: PatchManifestEntry;
  patchBytes: Uint8Array;
}

export interface PatchApplicationLog {
  timestamp: string;
  sourceSha256: string;
  sourceCrc32: string;
  appliedPatchIds: string[];
  outputSha256: string | null;
  outputCrc32: string | null;
  outputSize: number;
  ok: boolean;
  error: string | null;
}

export interface DerivedRomBuildResult {
  ok: boolean;
  patchedBytes: Uint8Array | null;
  outputSha256: string | null;
  outputCrc32: string | null;
  log: PatchApplicationLog;
}

export interface StorageBackend {
  get: (key: string) => Promise<any>;
  put: (key: string, val: any) => Promise<any>;
  del: (key: string) => Promise<any>;
}

const HEX64_RE = /^[a-f0-9]{64}$/;

export function normalizeSha256(hash: unknown): string | null {
  if (typeof hash !== 'string') return null;
  const clean = hash.trim().toLowerCase();
  return HEX64_RE.test(clean) ? clean : null;
}

/**
 * Validates patch compatibility, platform, exact source SHA-256, stackability,
 * conflicts, missing dependencies, and topological dependency order.
 */
export function validatePatchPlan(
  sourceIdentity: Pick<RomIdentity, 'platform' | 'sha256'>,
  entries: PatchManifestEntry[]
): PatchValidationResult {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { ok: false, error: 'Patch plan requires at least one patch entry.', orderedEntries: [] };
  }

  const srcSha = normalizeSha256(sourceIdentity?.sha256);
  if (!srcSha) {
    return { ok: false, error: 'Invalid source ROM SHA-256 identity.', orderedEntries: [] };
  }

  const byId = new Map<string, PatchManifestEntry>();
  const normalizedEntries: PatchManifestEntry[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: 'Malformed patch manifest entry.', orderedEntries: [] };
    }
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id) {
      return { ok: false, error: 'Patch manifest entry missing id.', orderedEntries: [] };
    }
    if (byId.has(id)) {
      return { ok: false, error: `Duplicate patch id "${id}" in plan.`, orderedEntries: [] };
    }
    if (entry.format !== 'bps' && entry.format !== 'ups' && entry.format !== 'xdelta') {
      return { ok: false, error: `Unsupported patch format "${String(entry.format)}" on "${id}".`, orderedEntries: [] };
    }
    if (entry.platform !== sourceIdentity.platform) {
      return {
        ok: false,
        error: `Platform mismatch for patch "${id}" (expected ${entry.platform}, got ${sourceIdentity.platform}).`,
        orderedEntries: [],
      };
    }
    const expSrc = normalizeSha256(entry.expectedSourceSha256);
    if (!expSrc) {
      return {
        ok: false,
        error: `Patch "${id}" is missing a valid 64-char expectedSourceSha256.`,
        orderedEntries: [],
      };
    }
    if (entry.expectedOutputSha256 !== undefined && !normalizeSha256(entry.expectedOutputSha256)) {
      return {
        ok: false,
        error: `Patch "${id}" has an invalid expectedOutputSha256.`,
        orderedEntries: [],
      };
    }
    if (entries.length > 1 && entry.stackable === false) {
      return {
        ok: false,
        error: `Patch "${id}" does not allow stacking with other patches.`,
        orderedEntries: [],
      };
    }
    const normalized: PatchManifestEntry = {
      ...entry,
      id,
      ...(entry.dependsOn
        ? {
            dependsOn: entry.dependsOn
              .filter((d): d is string => typeof d === 'string')
              .map((d) => d.trim())
              .filter(Boolean),
          }
        : {}),
      ...(entry.conflictsWith
        ? {
            conflictsWith: entry.conflictsWith
              .filter((c): c is string => typeof c === 'string')
              .map((c) => c.trim())
              .filter(Boolean),
          }
        : {}),
    };
    byId.set(id, normalized);
    normalizedEntries.push(normalized);
  }

  // Check conflicts & dependencies
  for (const entry of normalizedEntries) {
    for (const conflictId of entry.conflictsWith || []) {
      if (byId.has(conflictId)) {
        return {
          ok: false,
          error: `Patch "${entry.id}" conflicts with "${conflictId}".`,
          orderedEntries: [],
        };
      }
    }
    for (const depId of entry.dependsOn || []) {
      if (!byId.has(depId)) {
        return {
          ok: false,
          error: `Patch "${entry.id}" requires missing dependency "${depId}".`,
          orderedEntries: [],
        };
      }
    }
  }

  // Topological sort with cycle detection + deterministic order tie-break
  const visited = new Map<string, 'visiting' | 'done'>();
  const ordered: PatchManifestEntry[] = [];
  const sortedCandidates = [...normalizedEntries].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id)
  );

  const visit = (entry: PatchManifestEntry): string | null => {
    const state = visited.get(entry.id);
    if (state === 'done') return null;
    if (state === 'visiting') {
      return `Dependency cycle detected involving patch "${entry.id}".`;
    }
    visited.set(entry.id, 'visiting');
    for (const depId of entry.dependsOn || []) {
      const dep = byId.get(depId)!;
      const err = visit(dep);
      if (err) return err;
    }
    visited.set(entry.id, 'done');
    ordered.push(entry);
    return null;
  };

  for (const candidate of sortedCandidates) {
    const cycleErr = visit(candidate);
    if (cycleErr) {
      return { ok: false, error: cycleErr, orderedEntries: [] };
    }
  }

  // First patch MUST match the exact base ROM SHA-256
  const firstExpected = normalizeSha256(ordered[0].expectedSourceSha256);
  if (firstExpected !== srcSha) {
    return {
      ok: false,
      error: `Source ROM SHA-256 mismatch for patch "${ordered[0].id}" (expected ${firstExpected}, got ${srcSha}).`,
      orderedEntries: [],
    };
  }

  return { ok: true, error: null, orderedEntries: ordered };
}

/**
 * Applies one or more validated patches to a fresh derived buffer without
 * mutating `sourceBytes`, verifying source and expected output SHA-256 at each step.
 */
export function buildDerivedEnhancedRom(
  sourceBytes: Uint8Array,
  sourcePlatform: RomPlatform,
  steps: PatchStepInput[],
  options?: { maxOutputBytes?: number }
): DerivedRomBuildResult {
  const timestamp = new Date().toISOString();
  const sourceIdentity = identifyRomBytes(sourceBytes, sourcePlatform);

  if (!Array.isArray(steps) || steps.length === 0) {
    return {
      ok: false,
      patchedBytes: null,
      outputSha256: null,
      outputCrc32: null,
      log: {
        timestamp,
        sourceSha256: sourceIdentity.sha256,
        sourceCrc32: sourceIdentity.crc32,
        appliedPatchIds: [],
        outputSha256: null,
        outputCrc32: null,
        outputSize: 0,
        ok: false,
        error: 'No patches supplied.',
      },
    };
  }

  const plan = validatePatchPlan(
    sourceIdentity,
    steps.map((s) => s.manifest)
  );
  if (!plan.ok) {
    return {
      ok: false,
      patchedBytes: null,
      outputSha256: null,
      outputCrc32: null,
      log: {
        timestamp,
        sourceSha256: sourceIdentity.sha256,
        sourceCrc32: sourceIdentity.crc32,
        appliedPatchIds: [],
        outputSha256: null,
        outputCrc32: null,
        outputSize: 0,
        ok: false,
        error: plan.error,
      },
    };
  }

  const stepById = new Map(steps.map((s) => [s.manifest.id.trim(), s]));
  // Work on an isolated buffer; sourceBytes is never mutated
  let currentBytes = sourceBytes;
  let currentSha = sourceIdentity.sha256;
  const appliedIds: string[] = [];
  const maxOut = options?.maxOutputBytes ?? MAX_PATCHED_ROM_BYTES;

  try {
    for (const manifest of plan.orderedEntries) {
      const expectedStepSrc = normalizeSha256(manifest.expectedSourceSha256)!;
      if (currentSha !== expectedStepSrc) {
        throw new Error(
          `Intermediate SHA-256 mismatch before "${manifest.id}" (expected ${expectedStepSrc}, got ${currentSha}).`
        );
      }
      const step = stepById.get(manifest.id)!;
      const res = applyRomPatch(currentBytes, step.patchBytes, { maxOutputBytes: maxOut });
      const nextBytes = res.patched;
      const nextSha = computeSha256Hex(nextBytes);

      if (manifest.expectedOutputSha256) {
        const expectedOut = normalizeSha256(manifest.expectedOutputSha256)!;
        if (nextSha !== expectedOut) {
          throw new Error(
            `Output SHA-256 mismatch after "${manifest.id}" (expected ${expectedOut}, got ${nextSha}).`
          );
        }
      }

      currentBytes = nextBytes;
      currentSha = nextSha;
      appliedIds.push(manifest.id);
    }

    const finalCrc32 = formatCrc32Hex(computeCrc32(currentBytes));
    return {
      ok: true,
      patchedBytes: currentBytes,
      outputSha256: currentSha,
      outputCrc32: finalCrc32,
      log: {
        timestamp,
        sourceSha256: sourceIdentity.sha256,
        sourceCrc32: sourceIdentity.crc32,
        appliedPatchIds: appliedIds,
        outputSha256: currentSha,
        outputCrc32: finalCrc32,
        outputSize: currentBytes.byteLength,
        ok: true,
        error: null,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      patchedBytes: null,
      outputSha256: null,
      outputCrc32: null,
      log: {
        timestamp,
        sourceSha256: sourceIdentity.sha256,
        sourceCrc32: sourceIdentity.crc32,
        appliedPatchIds: appliedIds,
        outputSha256: null,
        outputCrc32: null,
        outputSize: 0,
        ok: false,
        error: err?.message || 'Patch build failed.',
      },
    };
  }
}

export const derivedRomKey = (gameId: string) => `enhanced:${gameId}`;
export const derivedPrevRomKey = (gameId: string) => `enhanced_prev:${gameId}`;
export const saveBackupKey = (gameId: string) => `srm_backup:${gameId}`;

/**
 * Backs up existing SRAM & RTC saves for `gameId` before activating a derived
 * ROM build, without altering or deleting active save keys.
 */
export async function backupGameSavesBeforeEnhancement(
  store: StorageBackend,
  gameId: string
): Promise<boolean> {
  const existingBackup = await store.get(saveBackupKey(gameId)).catch(() => null);
  if (existingBackup) return true;
  const [srm, rtc] = await Promise.all([
    store.get(`srm:${gameId}`).catch(() => null),
    store.get(`rtc:${gameId}`).catch(() => null),
  ]);
  if (!srm && !rtc) return false;
  await store.put(saveBackupKey(gameId), {
    backedUpAt: new Date().toISOString(),
    srm: srm || null,
    rtc: rtc || null,
  });
  return true;
}

/**
 * Atomically stages, verifies, and commits a derived ROM into `enhanced:<gameId>`,
 * preserving any previous verified build in `enhanced_prev:<gameId>` and never
 * touching the original ROM stored at `<gameId>`.
 */
export async function commitDerivedRomAtomically(
  store: StorageBackend,
  gameId: string,
  derivedPayload: Blob | Uint8Array,
  expectedSha256: string
): Promise<{ ok: boolean; hadPrevious: boolean; error: string | null }> {
  const tempKey = `enhanced_tmp:${gameId}`;
  const targetKey = derivedRomKey(gameId);
  const prevKey = derivedPrevRomKey(gameId);
  const normExpected = normalizeSha256(expectedSha256);
  if (!normExpected) {
    return { ok: false, hadPrevious: false, error: 'Missing expected SHA-256 for atomic commit.' };
  }

  let hadPrevious = false;
  try {
    // 1. Write to temporary staging key first
    await store.put(tempKey, derivedPayload);

    // 2. Read back staged payload and verify SHA-256 before promotion
    const staged = await store.get(tempKey);
    let stagedBytes: Uint8Array | null = null;
    if (staged instanceof Uint8Array) stagedBytes = staged;
    else if (staged instanceof ArrayBuffer) stagedBytes = new Uint8Array(staged);
    else if (typeof Blob !== 'undefined' && staged instanceof Blob) {
      stagedBytes = new Uint8Array(await staged.arrayBuffer());
    }
    if (!stagedBytes || computeSha256Hex(stagedBytes) !== normExpected) {
      await store.del(tempKey).catch(() => {});
      return { ok: false, hadPrevious: false, error: 'Staged derived ROM failed verification.' };
    }

    // 3. Preserve existing verified derived build for 1-tap rollback
    const existing = await store.get(targetKey).catch(() => null);
    if (existing) {
      await store.put(prevKey, existing);
      hadPrevious = true;
    }

    // 4. Promote verified payload to launchable cache & clean up staging key
    await store.put(targetKey, derivedPayload);
    await store.del(tempKey).catch(() => {});
    return { ok: true, hadPrevious, error: null };
  } catch (err: any) {
    // Clean up temporary staging key only; keep enhanced_prev safe if promotion failed
    await store.del(tempKey).catch(() => {});
    return { ok: false, hadPrevious, error: err?.message || 'Atomic commit failed.' };
  }
}

/**
 * Rolls back `enhanced:<gameId>` to `enhanced_prev:<gameId>` if present, leaving
 * the original ROM and all save files intact.
 */
export async function rollbackToPreviousDerivedRom(
  store: StorageBackend,
  gameId: string
): Promise<boolean> {
  const prev = await store.get(derivedPrevRomKey(gameId)).catch(() => null);
  if (!prev) return false;
  await store.put(derivedRomKey(gameId), prev);
  await store.del(derivedPrevRomKey(gameId)).catch(() => {});
  return true;
}
