// ============================================================================
// Offline Backup - manual "export everything / import a previous export"
// ----------------------------------------------------------------------------
// Independent of the cloud vault: a single JSON file containing cartridges,
// ROM binaries (base64), save states (base64), SRAM/RTC (base64), and cover art.
// ============================================================================

import { gzipSync, gunzipSync, Zip, ZipPassThrough, Unzip, UnzipPassThrough, UnzipInflate } from 'fflate';
import { idbGet, idbGetAllKeys, idbPut } from './storage/idb';
import { triggerBrowserDownload } from './storage/saveSlots';
import {
  collectSettingsSnapshot,
  applySettingsSnapshot,
  SETTINGS_SYNC_KEY,
} from './cloud/settingsSync';
import {
  isNativeBackupFolderSupported,
  pickNativeBackupFolder,
  listNativeBackupFolderFiles,
  writeBlobToNativeFolder,
  readBlobFromNativeFolder,
} from './storage/nativeBackupFolder';
import {
  uint8ArrayToBase64 as uint8ToBase64,
  base64ToUint8Array as base64ToUint8,
  normalizeBinaryData,
} from './storage/binary';
import {
  markLocalSaveModified,
  getDeletedGameIds,
} from '../cloudSync';
import { isNdsCore } from '../constants/cores';

const BACKUP_VERSION = 1;

export interface BackupFile {
  app: 'retro-station';
  kind: 'backup';
  version: number;
  createdAt: number;
  lists: {
    retro_games?: any[];
    library_games?: any[];
    retro_deleted_games?: string[];
  };
  items: Record<string, string | Uint8Array>;
}

const BACKUP_ITEMS_KEY = 'retro_backup_import_at';

function lastImportAt(): number {
  try {
    return Number(localStorage.getItem(BACKUP_ITEMS_KEY)) || 0;
  } catch (e) {
    return 0;
  }
}

export const MAX_MANUAL_BACKUP_ROM_BYTES = 100 * 1024 * 1024; // 100 MB per non-NDS ROM

function isNdsGameMeta(meta: any): boolean {
  if (!meta) return false;
  return (
    isNdsCore(meta.core) ||
    meta.shortSystem === 'NDS' ||
    /\.nds$/i.test(String(meta.fileName || ''))
  );
}

export function shouldIncludeRomInManualBackup(meta: any, byteLength: number): boolean {
  if (byteLength <= 0 || byteLength > MAX_MANUAL_BACKUP_ROM_BYTES) return false;
  return !isNdsGameMeta(meta);
}

export async function createBackupFile(): Promise<BackupFile> {
  const items: Record<string, string | Uint8Array> = {};

  let libraryGames: any[] | undefined;
  try {
    const lib = await idbGet('library_games');
    if (Array.isArray(lib)) libraryGames = lib;
  } catch (e) {}

  let retroGames: any[] | undefined;
  try {
    retroGames = JSON.parse(localStorage.getItem('retro_games') || 'null');
  } catch (e) {}

  const gameMetaById = new Map<string, any>();
  for (const list of [retroGames, libraryGames]) {
    if (!Array.isArray(list)) continue;
    for (const g of list) {
      if (g?.id && !gameMetaById.has(String(g.id))) {
        gameMetaById.set(String(g.id), g);
      }
    }
  }

  try {
    const keys = await idbGetAllKeys();
    for (const k of keys) {
      const key = String(k);
      if (
        key === 'library_games' ||
        key === 'retro_games' ||
        key.startsWith('boxart_index:') ||
        key.startsWith('autosave:') ||
        key.startsWith('enhanced:') ||
        key.startsWith('enhanced_tmp:') ||
        key.startsWith('enhanced_prev:') ||
        key.startsWith('profile:') ||
        key.startsWith('scenepack:') ||
        key.startsWith('asset:')
      ) {
        continue;
      }

      const isKnownItem =
        key.startsWith('state:') ||
        key.startsWith('srm:') ||
        key.startsWith('rtc:') ||
        key.startsWith('cover:');
      if (!isKnownItem) {
        // Bare ROM key: include GBA/GBC/GB/SNES ROM binaries <= 100 MB; skip NDS or > 100 MB ROMs
        if (key.includes(':')) continue;
        const meta = gameMetaById.get(key);
        if (isNdsGameMeta(meta)) continue;
        const romVal = await idbGet(key);
        if (romVal == null) continue;
        if (typeof Blob !== 'undefined' && romVal instanceof Blob) {
          if (!shouldIncludeRomInManualBackup(meta, romVal.size)) continue;
          const romBytes = new Uint8Array(await romVal.arrayBuffer());
          items[`rom:${key}`] = uint8ToBase64(romBytes);
        } else {
          const romBytes = normalizeBinaryData(romVal);
          if (romBytes && shouldIncludeRomInManualBackup(meta, romBytes.length)) {
            items[`rom:${key}`] = uint8ToBase64(romBytes);
          }
        }
        await new Promise((r) => setTimeout(r, 0));
        continue;
      }
      const val = await idbGet(key);
      if (val == null) continue;

      if (typeof val === 'string') {
        items[key] = val; // cover: data URL string
      } else if (key.startsWith('srm:') || key.startsWith('rtc:')) {
        const bin = normalizeBinaryData(val);
        if (bin) items[key] = uint8ToBase64(bin);
      } else if (typeof val === 'object') {
        // state: JSON with embedded binary -> base64'd copy (never JSON.stringify raw Uint8Array)
        const { emuState: rawEmu, stateData: rawStateData, ...rest } = val;
        const copy: any = { ...rest };
        if (rawStateData && typeof rawStateData === 'object') {
          const { emuState: _nestedEmu, ...restStateData } = rawStateData;
          copy.stateData = { ...restStateData };
        }
        const emu = normalizeBinaryData(rawEmu);
        if (emu) {
          if (emu.length > 2 * 1024 * 1024) {
            copy.emuStateBase64 = uint8ToBase64(gzipSync(emu, { level: 6 }));
            copy.emuStateGzip = true;
          } else {
            copy.emuStateBase64 = uint8ToBase64(emu);
          }
        }
        if (rawStateData?.emuState) {
          const emu2 = normalizeBinaryData(rawStateData.emuState);
          if (emu2) {
            if (emu2.length > 2 * 1024 * 1024) {
              copy.stateData = {
                ...(copy.stateData || {}),
                emuStateBase64: uint8ToBase64(gzipSync(emu2, { level: 6 })),
                emuStateGzip: true,
              };
            } else {
              copy.stateData = { ...(copy.stateData || {}), emuStateBase64: uint8ToBase64(emu2) };
            }
          }
        }
        items[key] = uint8ToBase64(new TextEncoder().encode(JSON.stringify(copy)));
      }
      await new Promise((r) => setTimeout(r, 0));
    }
  } catch (e) {
    // fallthrough: lists stay intact even if IDB items failed
  }

  return {
    app: 'retro-station',
    kind: 'backup',
    version: BACKUP_VERSION,
    createdAt: Date.now(),
    lists: {
      retro_games: Array.isArray(retroGames) ? retroGames : undefined,
      library_games: libraryGames,
      retro_deleted_games: getDeletedGameIds(),
    },
    items,
  };
}

export function getBackupFileName(backup: BackupFile): string {
  const date = new Date(backup.createdAt || Date.now()).toISOString().slice(0, 10);
  return `retro-station-backup-${date}.json`;
}

export function buildBackupBlob(backup: BackupFile): Blob {
  // Stream items as separate Blob parts so large libraries never hit V8's max string length
  const header = JSON.stringify({
    app: backup.app,
    kind: backup.kind,
    version: backup.version,
    createdAt: backup.createdAt,
    lists: backup.lists,
  });
  const parts: BlobPart[] = [header.slice(0, -1), ',"items":{'];
  let first = true;
  for (const [k, v] of Object.entries(backup.items || {})) {
    if (typeof v !== 'string') continue;
    if (!first) parts.push(',');
    first = false;
    parts.push(JSON.stringify(k), ':', JSON.stringify(v));
  }
  parts.push('}}');
  return new Blob(parts, { type: 'application/json' });
}

export interface ImportResult {
  ok: boolean;
  error?: string;
  appliedItems: number;
  appliedListItemCount: number;
}

function decodeItemValue(key: string, stored: string): any {
  if (key.startsWith('cover:')) return stored; // data URL string passthrough

  if (key.startsWith('srm:') || key.startsWith('rtc:')) {
    return base64ToUint8(stored);
  }

  if (key.startsWith('state:')) {
    try {
      const obj = JSON.parse(new TextDecoder().decode(base64ToUint8(stored)));
      if (obj.emuStateBase64) {
        const decoded = base64ToUint8(obj.emuStateBase64);
        obj.emuState = obj.emuStateGzip ? gunzipSync(decoded) : decoded;
        delete obj.emuStateBase64;
        delete obj.emuStateGzip;
      }
      if (obj.stateData?.emuStateBase64) {
        const decoded = base64ToUint8(obj.stateData.emuStateBase64);
        obj.stateData.emuState = obj.stateData.emuStateGzip ? gunzipSync(decoded) : decoded;
        delete obj.stateData.emuStateBase64;
        delete obj.stateData.emuStateGzip;
      }
      return obj;
    } catch (e) {
      return null;
    }
  }
  return null;
}

export async function importBackupFile(raw: string): Promise<ImportResult> {
  if (!raw || raw.trim().length === 0) {
    return { ok: false, error: 'Backup file is empty (0 bytes)', appliedItems: 0, appliedListItemCount: 0 };
  }
  let backup: BackupFile;
  try {
    backup = JSON.parse(raw);
  } catch (e: any) {
    const sizeMb = (raw.length / (1024 * 1024)).toFixed(2);
    const detail = e?.message || 'parse failed';
    return {
      ok: false,
      error: `Invalid JSON (${sizeMb} MB): ${detail}`,
      appliedItems: 0,
      appliedListItemCount: 0,
    };
  }

  if (!backup || backup.app !== 'retro-station' || backup.kind !== 'backup') {
    return { ok: false, error: 'Not a RetroStation backup file', appliedItems: 0, appliedListItemCount: 0 };
  }
  if (backup.version > BACKUP_VERSION) {
    return { ok: false, error: `Backup version ${backup.version} is newer than this app`, appliedItems: 0, appliedListItemCount: 0 };
  }

  let createdAt = Number(backup.createdAt) || Date.now();
  // Older imports win locally so a stale file cannot overwrite newer saves
  const knownImport = lastImportAt();
  if (createdAt < knownImport) createdAt = knownImport;

  let appliedItems = 0;
  const updatedKeys: string[] = [];

  // Lists: merge (never overwrite a richer local list with a sparse import)
  const backupGames = Array.isArray(backup.lists?.retro_games) ? backup.lists.retro_games : [];
  const backupLib = Array.isArray(backup.lists?.library_games) ? backup.lists.library_games : [];

  let localRetroGames: any[] = [];
  try {
    localRetroGames = JSON.parse(localStorage.getItem('retro_games') || '[]');
  } catch (e) {}

  const mergeLists = (a: any[], b: any[]) => {
    const map = new Map<string, any>();
    const keyOf = (g: any) => (g?.id ? String(g.id) : null);
    for (const g of a) {
      if (!g || !g.id) continue;
      map.set(keyOf(g)!, g);
    }
    for (const g of b) {
      if (!g || !g.id) continue;
      const k = keyOf(g)!;
      if (!map.has(k)) map.set(k, g);
    }
    return Array.from(map.values());
  };

  const mergedRetro = mergeLists(localRetroGames, backupGames);
  localStorage.setItem('retro_games', JSON.stringify(mergedRetro));
  updatedKeys.push('retro_games');

  if (backup.lists?.retro_deleted_games) {
    const merged = Array.from(new Set([...getDeletedGameIds(), ...backup.lists.retro_deleted_games]));
    localStorage.setItem('retro_deleted_games', JSON.stringify(merged));
    updatedKeys.push('retro_deleted_games');
  }

  // Per-item values
  const items = backup.items || {};
  const writeErrors: string[] = [];
  for (const [key, stored] of Object.entries(items)) {
    if (typeof stored !== 'string') continue;
    if (key.startsWith('rom:')) {
      const gameId = key.slice('rom:'.length);
      if (!gameId) continue;
      let bytes: Uint8Array | null = null;
      try {
        bytes = base64ToUint8(stored);
      } catch (e) {}
      if (bytes && bytes.length > 0) {
        const meta = mergedRetro.find((g) => g && String(g.id) === gameId);
        const fileName = (meta?.fileName && String(meta.fileName)) || `${gameId}.rom`;
        const file = new File([bytes as unknown as BlobPart], fileName, {
          type: 'application/octet-stream',
        });
        try {
          await idbPut(gameId, file);
          appliedItems++;
          updatedKeys.push(key);
        } catch (err: any) {
          writeErrors.push(`${key}: ${err?.message || 'write failed'}`);
        }
      }
      continue;
    }
    if (!(key.startsWith('state:') || key.startsWith('srm:') || key.startsWith('rtc:') || key.startsWith('cover:'))) continue;
    const value = decodeItemValue(key, stored);
    if (value == null) continue;
    try {
      await idbPut(key, value);
      appliedItems++;
      updatedKeys.push(key);
    } catch (err: any) {
      writeErrors.push(`${key}: ${err?.message || 'write failed'}`);
    }
  }

  // IDB library mirror
  const idbLib = await idbGet('library_games').catch(() => []);
  const mergedLibRaw = mergeLists(Array.isArray(idbLib) ? idbLib : [], backupLib);
  const mergedLib = mergedLibRaw.filter((g) => g && g.real && g.id !== 'pokemon_gold');
  try {
    await idbPut('library_games', mergedLib);
    updatedKeys.push('library_games');
  } catch (err: any) {
    writeErrors.push(`library_games: ${err?.message || 'write failed'}`);
  }

  try {
    localStorage.setItem(BACKUP_ITEMS_KEY, String(createdAt));
  } catch (e) {}

  // Arm the sync engine so an import also propagates to the vault
  for (const g of backupListsForSync(mergedRetro, mergedLib, backup.lists?.retro_deleted_games)) {
    await markLocalSaveModified(g);
  }
  for (const key of updatedKeys) {
    if (key.startsWith('state:') || key.startsWith('srm:') || key.startsWith('rtc:') || key.startsWith('cover:') || key.startsWith('rom:')) {
      await markLocalSaveModified(key).catch(() => {});
    }
  }

  notifyBackupApplied(updatedKeys);

  if (writeErrors.length > 0) {
    return {
      ok: false,
      error: `Failed to write ${writeErrors.length} item(s): ${writeErrors[0]}`,
      appliedItems,
      appliedListItemCount: mergedRetro.length,
    };
  }

  return {
    ok: true,
    appliedItems,
    appliedListItemCount: mergedRetro.length,
  };
}

function backupListsForSync(retro: any[], lib: any[], deleted?: string[]): string[] {
  const out = ['retro_games', 'library_games'];
  if (deleted && deleted.length > 0) out.push('retro_deleted_games');
  return out;
}

const backupListeners = new Set<(keys: string[]) => void>();
function notifyBackupApplied(keys: string[]) {
  backupListeners.forEach((fn) => {
    try { fn(keys); } catch (e) {}
  });
}
export function onBackupApplied(listener: (keys: string[]) => void): () => void {
  backupListeners.add(listener);
  return () => backupListeners.delete(listener);
}

const ARCHIVE_VERSION = 2;
const ZIP_STREAM_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB slices for streaming ZIP I/O

export interface BackupArchiveManifest {
  app: 'retro-station';
  kind: 'retro-station-archive';
  version: number;
  createdAt: number;
  lists: {
    retro_games?: any[];
    library_games?: any[];
    retro_deleted_games?: string[];
  };
  covers: Record<string, string>;
  settings: Record<string, string>;
  roms: Record<string, { gameId: string; fileName: string }>;
  saves: Record<string, { key: string; kind: 'srm' | 'rtc' | 'state' }>;
}

function sanitizeArchiveFileName(raw: string, used: Set<string>): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^[._]+/, '');
  const base = cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'file';
  let candidate = base;
  let n = 1;
  while (used.has(candidate)) {
    const dot = base.lastIndexOf('.');
    candidate = dot > 0 ? `${base.slice(0, dot)}_${n}${base.slice(dot)}` : `${base}_${n}`;
    n++;
  }
  used.add(candidate);
  return candidate;
}

function encodeStateObjectToBytes(val: any): Uint8Array {
  const { emuState: rawEmu, stateData: rawStateData, ...rest } = val;
  const copy: any = { ...rest };
  if (rawStateData && typeof rawStateData === 'object') {
    const { emuState: _nestedEmu, ...restStateData } = rawStateData;
    copy.stateData = { ...restStateData };
  }
  const emu = normalizeBinaryData(rawEmu);
  if (emu) {
    if (emu.length > 2 * 1024 * 1024) {
      copy.emuStateBase64 = uint8ToBase64(gzipSync(emu, { level: 6 }));
      copy.emuStateGzip = true;
    } else {
      copy.emuStateBase64 = uint8ToBase64(emu);
    }
  }
  if (rawStateData?.emuState) {
    const emu2 = normalizeBinaryData(rawStateData.emuState);
    if (emu2) {
      if (emu2.length > 2 * 1024 * 1024) {
        copy.stateData = {
          ...(copy.stateData || {}),
          emuStateBase64: uint8ToBase64(gzipSync(emu2, { level: 6 })),
          emuStateGzip: true,
        };
      } else {
        copy.stateData = { ...(copy.stateData || {}), emuStateBase64: uint8ToBase64(emu2) };
      }
    }
  }
  return new TextEncoder().encode(JSON.stringify(copy));
}

function decodeStateBytesToObject(bytes: Uint8Array): any {
  try {
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (obj.emuStateBase64) {
      const decoded = base64ToUint8(obj.emuStateBase64);
      obj.emuState = obj.emuStateGzip ? gunzipSync(decoded) : decoded;
      delete obj.emuStateBase64;
      delete obj.emuStateGzip;
    }
    if (obj.stateData?.emuStateBase64) {
      const decoded = base64ToUint8(obj.stateData.emuStateBase64);
      obj.stateData.emuState = obj.stateData.emuStateGzip ? gunzipSync(decoded) : decoded;
      delete obj.stateData.emuStateBase64;
      delete obj.stateData.emuStateGzip;
    }
    return obj;
  } catch {
    return null;
  }
}

interface ArchiveEntryPlan {
  manifest: BackupArchiveManifest;
  romEntries: Array<{ archivePath: string; fileName: string; idbKey: string }>;
  saveEntries: Array<{ archivePath: string; fileName: string; idbKey: string; kind: 'srm' | 'rtc' | 'state' }>;
}

async function collectArchivePlan(): Promise<ArchiveEntryPlan> {
  let libraryGames: any[] | undefined;
  try {
    const lib = await idbGet('library_games');
    if (Array.isArray(lib)) libraryGames = lib;
  } catch {}

  let retroGames: any[] | undefined;
  try {
    retroGames = JSON.parse(localStorage.getItem('retro_games') || 'null');
  } catch {}

  const gameMetaById = new Map<string, any>();
  for (const list of [retroGames, libraryGames]) {
    if (!Array.isArray(list)) continue;
    for (const g of list) {
      if (g?.id && !gameMetaById.has(String(g.id))) {
        gameMetaById.set(String(g.id), g);
      }
    }
  }

  const covers: Record<string, string> = {};
  const roms: Record<string, { gameId: string; fileName: string }> = {};
  const saves: Record<string, { key: string; kind: 'srm' | 'rtc' | 'state' }> = {};
  const romEntries: ArchiveEntryPlan['romEntries'] = [];
  const saveEntries: ArchiveEntryPlan['saveEntries'] = [];
  const usedRomNames = new Set<string>();
  const usedSaveNames = new Set<string>();

  try {
    const keys = await idbGetAllKeys();
    for (const k of keys) {
      const key = String(k);
      if (
        key === 'library_games' ||
        key === 'retro_games' ||
        key.startsWith('boxart_index:') ||
        key.startsWith('autosave:') ||
        key.startsWith('enhanced:') ||
        key.startsWith('enhanced_tmp:') ||
        key.startsWith('enhanced_prev:') ||
        key.startsWith('profile:') ||
        key.startsWith('scenepack:') ||
        key.startsWith('asset:')
      ) {
        continue;
      }
      if (key.startsWith('cover:')) {
        const val = await idbGet(key);
        if (typeof val === 'string') covers[key] = val;
        continue;
      }
      if (key.startsWith('srm:') || key.startsWith('rtc:') || key.startsWith('state:')) {
        const kind: 'srm' | 'rtc' | 'state' = key.startsWith('srm:')
          ? 'srm'
          : key.startsWith('rtc:')
          ? 'rtc'
          : 'state';
        const ext = kind === 'state' ? '.state.json' : `.${kind}`;
        const safeName = sanitizeArchiveFileName(`${key.replace(/:/g, '__')}${ext}`, usedSaveNames);
        const archivePath = `saves/${safeName}`;
        saves[archivePath] = { key, kind };
        saveEntries.push({ archivePath, fileName: safeName, idbKey: key, kind });
        continue;
      }
      if (!key.includes(':')) {
        const meta = gameMetaById.get(key);
        const rawName = (meta?.fileName && String(meta.fileName)) || `${key}.rom`;
        const safeName = sanitizeArchiveFileName(rawName, usedRomNames);
        const archivePath = `roms/${safeName}`;
        roms[archivePath] = { gameId: key, fileName: rawName };
        romEntries.push({ archivePath, fileName: safeName, idbKey: key });
      }
    }
  } catch {}

  const manifest: BackupArchiveManifest = {
    app: 'retro-station',
    kind: 'retro-station-archive',
    version: ARCHIVE_VERSION,
    createdAt: Date.now(),
    lists: {
      retro_games: Array.isArray(retroGames) ? retroGames : undefined,
      library_games: libraryGames,
      retro_deleted_games: getDeletedGameIds(),
    },
    covers,
    settings: collectSettingsSnapshot(),
    roms,
    saves,
  };

  return { manifest, romEntries, saveEntries };
}

export async function buildBackupZipBlob(): Promise<{ blob: Blob; fileName: string; romCount: number; saveCount: number }> {
  const plan = await collectArchivePlan();
  const zipParts: BlobPart[] = [];

  const zip = new Zip((err, chunk) => {
    if (err) throw err;
    if (chunk && chunk.length > 0) {
      zipParts.push(new Blob([chunk as unknown as BlobPart]));
    }
  });

  // 1. Write manifest.json first (STORE / level 0)
  const manifestEntry = new ZipPassThrough('manifest.json');
  zip.add(manifestEntry);
  manifestEntry.push(new TextEncoder().encode(JSON.stringify(plan.manifest)), true);

  // 2. Stream each ROM binary in 4 MB slices (zero base64)
  let romCount = 0;
  for (const item of plan.romEntries) {
    const val = await idbGet(item.idbKey);
    if (val == null) continue;
    const entry = new ZipPassThrough(item.archivePath);
    zip.add(entry);
    if (typeof Blob !== 'undefined' && val instanceof Blob) {
      for (let off = 0; off < val.size; off += ZIP_STREAM_CHUNK_BYTES) {
        const end = Math.min(val.size, off + ZIP_STREAM_CHUNK_BYTES);
        const sliceBytes = new Uint8Array(await val.slice(off, end).arrayBuffer());
        entry.push(sliceBytes, end >= val.size);
      }
      if (val.size === 0) entry.push(new Uint8Array(0), true);
    } else {
      const bin = normalizeBinaryData(val);
      if (bin) entry.push(bin, true);
      else entry.push(new Uint8Array(0), true);
    }
    romCount++;
  }

  // 3. Stream each save / save-state
  let saveCount = 0;
  for (const item of plan.saveEntries) {
    const val = await idbGet(item.idbKey);
    if (val == null) continue;
    let payload: Uint8Array | null = null;
    if (item.kind === 'srm' || item.kind === 'rtc') {
      payload = normalizeBinaryData(val);
    } else if (typeof val === 'object') {
      payload = encodeStateObjectToBytes(val);
    }
    if (!payload) continue;
    const entry = new ZipPassThrough(item.archivePath);
    zip.add(entry);
    entry.push(payload, true);
    saveCount++;
  }

  zip.end();
  const date = new Date(plan.manifest.createdAt).toISOString().slice(0, 10);
  return {
    blob: new Blob(zipParts, { type: 'application/zip' }),
    fileName: `retro-station-backup-${date}.zip`,
    romCount,
    saveCount,
  };
}

export async function exportBackupZip(): Promise<{ fileName: string; romCount: number; saveCount: number }> {
  const { blob, fileName, romCount, saveCount } = await buildBackupZipBlob();
  triggerBrowserDownload(blob, fileName);
  return { fileName, romCount, saveCount };
}

export async function exportBackupToFolder(): Promise<{
  cancelled: boolean;
  folderName?: string;
  romCount: number;
  saveCount: number;
}> {
  if (!isNativeBackupFolderSupported()) {
    throw new Error('Native folder export is only available on Android APK');
  }
  const picked = await pickNativeBackupFolder();
  if (picked.cancelled || !picked.treeUri) {
    return { cancelled: true, romCount: 0, saveCount: 0 };
  }

  const plan = await collectArchivePlan();
  await writeBlobToNativeFolder(
    picked.treeUri,
    '',
    'manifest.json',
    JSON.stringify(plan.manifest),
    'application/json'
  );

  let romCount = 0;
  for (const item of plan.romEntries) {
    const val = await idbGet(item.idbKey);
    if (val == null) continue;
    if (typeof Blob !== 'undefined' && val instanceof Blob) {
      await writeBlobToNativeFolder(picked.treeUri, 'roms', item.fileName, val);
    } else {
      const bin = normalizeBinaryData(val);
      if (bin) {
        await writeBlobToNativeFolder(picked.treeUri, 'roms', item.fileName, bin);
      }
    }
    romCount++;
  }

  let saveCount = 0;
  for (const item of plan.saveEntries) {
    const val = await idbGet(item.idbKey);
    if (val == null) continue;
    let payload: Uint8Array | null = null;
    if (item.kind === 'srm' || item.kind === 'rtc') {
      payload = normalizeBinaryData(val);
    } else if (typeof val === 'object') {
      payload = encodeStateObjectToBytes(val);
    }
    if (!payload) continue;
    await writeBlobToNativeFolder(picked.treeUri, 'saves', item.fileName, payload);
    saveCount++;
  }

  return {
    cancelled: false,
    folderName: picked.name || 'Selected Folder',
    romCount,
    saveCount,
  };
}

function parseAndValidateArchiveManifest(
  raw: string
): { manifest: BackupArchiveManifest; error?: undefined } | { manifest?: undefined; error: string } {
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch (e: any) {
    return { error: `Invalid archive manifest JSON: ${e?.message || 'parse failed'}` };
  }
  if (!parsed || parsed.app !== 'retro-station' || parsed.kind !== 'retro-station-archive') {
    return { error: 'Not a RetroStation archive manifest' };
  }
  const version = Number(parsed.version);
  if (!Number.isFinite(version) || version > ARCHIVE_VERSION) {
    return { error: `Archive version ${parsed.version} is newer than this app` };
  }
  return { manifest: parsed as BackupArchiveManifest };
}

function isValidRomGameId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    !id.includes(':') &&
    id !== 'library_games' &&
    id !== 'retro_games'
  );
}

function isValidSaveKeyForKind(key: unknown, kind: unknown): key is string {
  return (
    typeof key === 'string' &&
    (kind === 'srm' || kind === 'rtc' || kind === 'state') &&
    key.startsWith(`${kind}:`) &&
    key.length > kind.length + 1
  );
}

async function applyManifestAndFinalize(
  manifest: BackupArchiveManifest,
  appliedKeys: string[],
  appliedItems: number
): Promise<ImportResult> {
  if (!manifest || manifest.app !== 'retro-station' || manifest.kind !== 'retro-station-archive') {
    return { ok: false, error: 'Not a RetroStation archive manifest', appliedItems: 0, appliedListItemCount: 0 };
  }
  const version = Number(manifest.version);
  if (!Number.isFinite(version) || version > ARCHIVE_VERSION) {
    return { ok: false, error: `Archive version ${manifest.version} is newer than this app`, appliedItems: 0, appliedListItemCount: 0 };
  }

  let createdAt = Number(manifest.createdAt) || Date.now();
  const knownImport = lastImportAt();
  if (createdAt < knownImport) createdAt = knownImport;

  const mergeLists = (a: any[], b: any[]) => {
    const map = new Map<string, any>();
    for (const g of a) if (g?.id) map.set(String(g.id), g);
    for (const g of b) if (g?.id && !map.has(String(g.id))) map.set(String(g.id), g);
    return Array.from(map.values());
  };

  let localRetroGames: any[] = [];
  try {
    localRetroGames = JSON.parse(localStorage.getItem('retro_games') || '[]');
  } catch {}
  const backupGames = Array.isArray(manifest.lists?.retro_games) ? manifest.lists.retro_games : [];
  const mergedRetro = mergeLists(localRetroGames, backupGames);
  localStorage.setItem('retro_games', JSON.stringify(mergedRetro));
  appliedKeys.push('retro_games');

  if (manifest.lists?.retro_deleted_games) {
    const merged = Array.from(new Set([...getDeletedGameIds(), ...manifest.lists.retro_deleted_games]));
    localStorage.setItem('retro_deleted_games', JSON.stringify(merged));
    appliedKeys.push('retro_deleted_games');
  }

  const writeErrors: string[] = [];
  for (const [k, v] of Object.entries(manifest.covers || {})) {
    if (typeof v === 'string' && k.startsWith('cover:')) {
      try {
        await idbPut(k, v);
        appliedItems++;
        appliedKeys.push(k);
      } catch (err: any) {
        writeErrors.push(`${k}: ${err?.message || 'write failed'}`);
      }
    }
  }

  if (applySettingsSnapshot(manifest.settings)) {
    appliedKeys.push(SETTINGS_SYNC_KEY);
  }

  const idbLib = await idbGet('library_games').catch(() => []);
  const backupLib = Array.isArray(manifest.lists?.library_games) ? manifest.lists.library_games : [];
  const mergedLibRaw = mergeLists(Array.isArray(idbLib) ? idbLib : [], backupLib);
  const mergedLib = mergedLibRaw.filter((g) => g && g.real && g.id !== 'pokemon_gold');
  try {
    await idbPut('library_games', mergedLib);
    appliedKeys.push('library_games');
  } catch (err: any) {
    writeErrors.push(`library_games: ${err?.message || 'write failed'}`);
  }

  try {
    localStorage.setItem(BACKUP_ITEMS_KEY, String(createdAt));
  } catch {}

  for (const g of backupListsForSync(mergedRetro, mergedLib, manifest.lists?.retro_deleted_games)) {
    await markLocalSaveModified(g);
  }
  for (const key of appliedKeys) {
    if (key.startsWith('state:') || key.startsWith('srm:') || key.startsWith('rtc:') || key.startsWith('cover:') || key.startsWith('rom:')) {
      await markLocalSaveModified(key).catch(() => {});
    }
  }

  notifyBackupApplied(appliedKeys);
  if (writeErrors.length > 0) {
    return {
      ok: false,
      error: `Failed to write ${writeErrors.length} item(s): ${writeErrors[0]}`,
      appliedItems,
      appliedListItemCount: mergedRetro.length,
    };
  }
  return {
    ok: true,
    appliedItems,
    appliedListItemCount: mergedRetro.length,
  };
}

async function flushArchiveFileEntry(
  path: string,
  blob: Blob,
  manifest: BackupArchiveManifest,
  appliedKeys: string[]
): Promise<boolean> {
  const romMeta = manifest.roms?.[path];
  if (romMeta && isValidRomGameId(romMeta.gameId)) {
    const file = new File([blob], romMeta.fileName || `${romMeta.gameId}.rom`, {
      type: 'application/octet-stream',
    });
    await idbPut(romMeta.gameId, file);
    appliedKeys.push(`rom:${romMeta.gameId}`);
    return true;
  }

  const saveMeta = manifest.saves?.[path];
  if (saveMeta && isValidSaveKeyForKind(saveMeta.key, saveMeta.kind)) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (saveMeta.kind === 'srm' || saveMeta.kind === 'rtc') {
      await idbPut(saveMeta.key, bytes);
      appliedKeys.push(saveMeta.key);
      return true;
    }
    if (saveMeta.kind === 'state') {
      const obj = decodeStateBytesToObject(bytes);
      if (obj) {
        await idbPut(saveMeta.key, obj);
        appliedKeys.push(saveMeta.key);
        return true;
      }
    }
  }
  return false;
}

export async function importBackupArchiveOrJson(file: Blob): Promise<ImportResult> {
  if (!file || file.size <= 0) {
    return { ok: false, error: 'Backup file is empty (0 bytes)', appliedItems: 0, appliedListItemCount: 0 };
  }

  const magic = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const isZip = magic[0] === 0x50 && magic[1] === 0x4b && magic[2] === 0x03 && magic[3] === 0x04;
  if (!isZip) {
    const raw = await file.text();
    return importBackupFile(raw);
  }

  let manifest: BackupArchiveManifest | null = null;
  let manifestError: string | null = null;
  const appliedKeys: string[] = [];
  let appliedItems = 0;
  const deferredEntries: Array<{ path: string; blob: Blob }> = [];
  let writeQueue: Promise<void> = Promise.resolve();
  let zipError: unknown = null;
  let rejectZip!: (err: unknown) => void;
  const zipFailed = new Promise<never>((_, rej) => {
    rejectZip = rej;
  });
  zipFailed.catch(() => {});

  const unzipper = new Unzip((entry) => {
    const entryPath = entry.name;
    const chunks: BlobPart[] = [];
    entry.ondata = (err, data, final) => {
      if (err) {
        if (!zipError) zipError = err;
        rejectZip(err);
        return;
      }
      if (manifestError || zipError) return;
      if (data && data.length > 0) {
        chunks.push(new Blob([data as unknown as BlobPart]));
      }
      if (final) {
        const entryBlob = new Blob(chunks, { type: 'application/octet-stream' });
        chunks.length = 0;
        writeQueue = writeQueue.then(async () => {
          if (manifestError || zipError) return;
          if (entryPath === 'manifest.json') {
            const parsed = parseAndValidateArchiveManifest(await entryBlob.text());
            if (parsed.error) {
              manifestError = parsed.error;
              deferredEntries.length = 0;
              return;
            }
            manifest = parsed.manifest!;
            for (const pending of deferredEntries.splice(0)) {
              if (await flushArchiveFileEntry(pending.path, pending.blob, manifest, appliedKeys)) {
                appliedItems++;
              }
            }
          } else if (manifest) {
            if (await flushArchiveFileEntry(entryPath, entryBlob, manifest, appliedKeys)) {
              appliedItems++;
            }
          } else {
            deferredEntries.push({ path: entryPath, blob: entryBlob });
          }
        });
      }
    };
    entry.start();
  });
  unzipper.register(UnzipPassThrough);
  unzipper.register(UnzipInflate);

  try {
    // Stream archive in 4 MB slices so 1 GB+ archives never OOM Android WebView
    for (let off = 0; off < file.size; off += ZIP_STREAM_CHUNK_BYTES) {
      if (zipError) throw zipError;
      if (manifestError) {
        return { ok: false, error: manifestError, appliedItems: 0, appliedListItemCount: 0 };
      }
      const end = Math.min(file.size, off + ZIP_STREAM_CHUNK_BYTES);
      const slice = new Uint8Array(await file.slice(off, end).arrayBuffer());
      unzipper.push(slice, end >= file.size);
      await Promise.race([writeQueue, zipFailed]);
      if (zipError) throw zipError;
      if (manifestError) {
        return { ok: false, error: manifestError, appliedItems: 0, appliedListItemCount: 0 };
      }
    }
    await Promise.race([writeQueue, zipFailed]);
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Corrupt ZIP archive',
      appliedItems,
      appliedListItemCount: 0,
    };
  }

  if (manifestError) {
    return { ok: false, error: manifestError, appliedItems: 0, appliedListItemCount: 0 };
  }
  if (!manifest) {
    return { ok: false, error: 'Archive missing manifest.json', appliedItems: 0, appliedListItemCount: 0 };
  }
  return applyManifestAndFinalize(manifest, appliedKeys, appliedItems);
}

export async function importBackupFromNativeFolder(): Promise<ImportResult & { cancelled?: boolean }> {
  if (!isNativeBackupFolderSupported()) {
    return { ok: false, error: 'Native folder import is only available on Android APK', appliedItems: 0, appliedListItemCount: 0 };
  }
  const picked = await pickNativeBackupFolder();
  if (picked.cancelled || !picked.treeUri) {
    return { ok: false, cancelled: true, appliedItems: 0, appliedListItemCount: 0 };
  }

  const { files } = await listNativeBackupFolderFiles(picked.treeUri);
  const manifestEntry = files.find((f) => f.path === 'manifest.json');
  if (!manifestEntry) {
    return { ok: false, error: 'Selected folder does not contain manifest.json', appliedItems: 0, appliedListItemCount: 0 };
  }

  const manifestBlob = await readBlobFromNativeFolder(manifestEntry.docUri, 'application/json');
  const parsed = parseAndValidateArchiveManifest(await manifestBlob.text());
  if (parsed.error) {
    return { ok: false, error: parsed.error, appliedItems: 0, appliedListItemCount: 0 };
  }
  const manifest = parsed.manifest!;

  const appliedKeys: string[] = [];
  let appliedItems = 0;
  for (const entry of files) {
    if (entry.path === 'manifest.json') continue;
    const blob = await readBlobFromNativeFolder(entry.docUri);
    if (await flushArchiveFileEntry(entry.path, blob, manifest, appliedKeys)) {
      appliedItems++;
    }
  }
  return applyManifestAndFinalize(manifest, appliedKeys, appliedItems);
}

export function isBrowserFolderImportSupported(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof (window as any).showDirectoryPicker === 'function') return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isMobile = /Android|iPhone|iPad|iPod/i.test(ua);
  if (isMobile) return false;
  return 'webkitdirectory' in document.createElement('input');
}

export async function importBackupFromBrowserFiles(
  entries: Array<{ path: string; file: File }>
): Promise<ImportResult> {
  const normalized = entries.map((e) => {
    const parts = e.path.replace(/\\/g, '/').split('/').filter(Boolean);
    const rel = parts.length > 1 && (parts[1] === 'roms' || parts[1] === 'saves' || parts[1] === 'manifest.json')
      ? parts.slice(1).join('/')
      : parts.join('/');
    return { path: rel, file: e.file };
  });

  const manifestItem = normalized.find((e) => e.path === 'manifest.json');
  if (!manifestItem) {
    return { ok: false, error: 'Selected folder does not contain manifest.json', appliedItems: 0, appliedListItemCount: 0 };
  }

  const parsed = parseAndValidateArchiveManifest(await manifestItem.file.text());
  if (parsed.error) {
    return { ok: false, error: parsed.error, appliedItems: 0, appliedListItemCount: 0 };
  }
  const manifest = parsed.manifest!;

  const appliedKeys: string[] = [];
  let appliedItems = 0;
  for (const entry of normalized) {
    if (entry.path === 'manifest.json') continue;
    if (await flushArchiveFileEntry(entry.path, entry.file, manifest, appliedKeys)) {
      appliedItems++;
    }
  }
  return applyManifestAndFinalize(manifest, appliedKeys, appliedItems);
}

export async function importBackupFromDirectoryPicker(): Promise<ImportResult & { cancelled?: boolean }> {
  const picker = typeof window !== 'undefined' ? (window as any).showDirectoryPicker : undefined;
  if (typeof picker !== 'function') {
    return { ok: false, error: 'Directory picker not supported in this browser', appliedItems: 0, appliedListItemCount: 0 };
  }
  try {
    const dirHandle = await picker({ mode: 'read' });
    const collected: Array<{ path: string; file: File }> = [];
    const walk = async (handle: any, prefix: string, depth: number) => {
      if (depth > 2) return;
      for await (const [name, child] of handle.entries()) {
        const rel = prefix ? `${prefix}/${name}` : name;
        if (child.kind === 'file') {
          collected.push({ path: rel, file: await child.getFile() });
        } else if (child.kind === 'directory' && (name === 'roms' || name === 'saves')) {
          await walk(child, rel, depth + 1);
        }
      }
    };
    await walk(dirHandle, '', 0);
    return importBackupFromBrowserFiles(collected);
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { ok: false, cancelled: true, appliedItems: 0, appliedListItemCount: 0 };
    }
    throw err;
  }
}
