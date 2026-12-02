// ============================================================================
// Offline Backup - manual "export everything / import a previous export"
// ----------------------------------------------------------------------------
// Independent of the cloud vault: a single JSON file containing cartridges,
// ROM binaries (base64), save states (base64), SRAM/RTC (base64), and cover art.
// ============================================================================

import { gzipSync, gunzipSync } from 'fflate';
import { idbGet, idbGetAllKeys, idbPut } from './storage/idb';
import { saveFileToDevice } from './storage/saveSlots';
import {
  uint8ArrayToBase64 as uint8ToBase64,
  base64ToUint8Array as base64ToUint8,
  normalizeBinaryData,
} from './storage/binary';
import {
  markLocalSaveModified,
  getDeletedGameIds,
} from '../cloudSync';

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

export async function createBackupFile(): Promise<BackupFile> {
  const items: Record<string, string | Uint8Array> = {};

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
        // Exclude ROM binaries from manual JSON backup so huge .nds/.gba ROMs never exceed mobile JSON limits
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

  let libraryGames: any[] | undefined;
  try {
    const lib = await idbGet('library_games');
    if (Array.isArray(lib)) libraryGames = lib;
  } catch (e) {}

  let retroGames: any[] | undefined;
  try {
    retroGames = JSON.parse(localStorage.getItem('retro_games') || 'null');
  } catch (e) {}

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

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function exportBackupFile(
  backup: BackupFile,
  chooseLocation = false
): Promise<{ fileName: string; blob: Blob; nativeLocation?: string; cancelled?: boolean }> {
  const fileName = getBackupFileName(backup);
  const blob = buildBackupBlob(backup);
  const res = await saveFileToDevice(blob, fileName, 'application/json', chooseLocation);
  return {
    fileName,
    blob,
    nativeLocation: res.saved ? res.location : undefined,
    cancelled: res.cancelled,
  };
}

export function downloadBackup(backup: BackupFile): void {
  triggerBlobDownload(buildBackupBlob(backup), getBackupFileName(backup));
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
  for (const [key, stored] of Object.entries(items)) {
    if (typeof stored !== 'string') continue;
    if (key.startsWith('rom:')) {
      const gameId = key.slice('rom:'.length);
      if (!gameId) continue;
      try {
        const bytes = base64ToUint8(stored);
        if (bytes && bytes.length > 0) {
          const meta = mergedRetro.find((g) => g && String(g.id) === gameId);
          const fileName = (meta?.fileName && String(meta.fileName)) || `${gameId}.rom`;
          const file = new File([bytes as unknown as BlobPart], fileName, {
            type: 'application/octet-stream',
          });
          await idbPut(gameId, file).catch(() => {});
          appliedItems++;
          updatedKeys.push(key);
        }
      } catch (e) {}
      continue;
    }
    if (!(key.startsWith('state:') || key.startsWith('srm:') || key.startsWith('rtc:') || key.startsWith('cover:'))) continue;
    const value = decodeItemValue(key, stored);
    if (value == null) continue;
    await idbPut(key, value).catch(() => {});
    appliedItems++;
    updatedKeys.push(key);
  }

  // IDB library mirror
  const idbLib = await idbGet('library_games').catch(() => []);
  const mergedLibRaw = mergeLists(Array.isArray(idbLib) ? idbLib : [], backupLib);
  const mergedLib = mergedLibRaw.filter((g) => g && g.real && g.id !== 'pokemon_gold');
  await idbPut('library_games', mergedLib).catch(() => {});
  updatedKeys.push('library_games');

  try {
    localStorage.setItem(BACKUP_ITEMS_KEY, String(createdAt));
  } catch (e) {}

  // Arm the sync engine so an import also propagates to the vault
  for (const g of backupListsForSync(mergedRetro, mergedLib, backup.lists?.retro_deleted_games)) {
    await markLocalSaveModified(g);
  }
  for (const key of Object.keys(items)) {
    await markLocalSaveModified(key).catch(() => {});
  }

  notifyBackupApplied(updatedKeys);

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
