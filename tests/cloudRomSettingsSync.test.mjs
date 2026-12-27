import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSyncableKey,
  isRomKey,
  romLocalIdbKey,
  keyToDriveFilename,
  driveFilenameToKey,
} from '../src/services/cloud/driveApi.ts';
import {
  SETTINGS_SYNC_KEY,
  collectSettingsSnapshot,
  applySettingsSnapshot,
  applySettingsSnapshotDetailed,
  isRomSyncEnabled,
} from '../src/services/cloud/settingsSync.ts';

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

test('rom: cloud keys decode to bare IndexedDB ids', () => {
  assert.equal(isRomKey('rom:rom_0x12345678'), true);
  assert.equal(romLocalIdbKey('rom:rom_0x12345678'), 'rom_0x12345678');
  assert.equal(romLocalIdbKey('rom:pokemon_gold'), 'pokemon_gold');
  assert.equal(romLocalIdbKey('srm:rom_0x12345678'), null);
  assert.equal(romLocalIdbKey('rom:'), null);
});

test('ROM binaries round-trip through .bin Drive filenames', () => {
  const key = 'rom:rom_0x1a1a1a1a';
  const fname = keyToDriveFilename(key);
  assert.equal(fname, 'rs_v2_rom%3Arom_0x1a1a1a1a.bin');
  const decoded = driveFilenameToKey(fname);
  assert.equal(decoded, key);
  assert.ok(isSyncableKey(decoded));
});

test('isSyncableKey rejects internal rom:* namespaces and bare rom_ ids', () => {
  assert.equal(isSyncableKey('rom:enhanced:abc'), false);
  assert.equal(isSyncableKey('rom:asset:abc'), false);
  assert.equal(isSyncableKey('rom:profile:abc'), false);
  assert.equal(isSyncableKey('rom:scenepack:abc'), false);
  assert.equal(isSyncableKey('rom:abc'), true);
  assert.equal(isSyncableKey('rom_0x12345678'), false);
  assert.equal(isSyncableKey('rom:rom_0x12345678'), true);
  assert.equal(isSyncableKey('rom:pokemon_gold'), false);
  assert.equal(isSyncableKey(SETTINGS_SYNC_KEY), true);
  assert.equal(driveFilenameToKey('rs_v2_rom%3Aenhanced%3Aabc.bin'), null);
  assert.equal(driveFilenameToKey('rs_v2_rom%3Aasset%3Aabc.bin'), null);
});

test('collectSettingsSnapshot includes retro_accent and excludes retro_sync_roms', () => {
  withMockLocalStorage(
    {
      retro_theme: '"crt"',
      retro_accent: '"amber"',
      retro_sync_roms: '0',
      retro_google_token: '{"accessToken":"secret"}',
      retro_deleted_games: '[]',
    },
    () => {
      const snap = collectSettingsSnapshot();
      assert.equal(snap.retro_theme, '"crt"');
      assert.equal(snap.retro_accent, '"amber"');
      assert.equal('retro_sync_roms' in snap, false);
      assert.equal('retro_google_token' in snap, false);
      assert.equal('retro_deleted_games' in snap, false);
      assert.equal(isRomSyncEnabled(), false);
    }
  );
});

test('isRomSyncEnabled defaults to true when unset and respects "0"/"1"', () => {
  withMockLocalStorage({}, (map) => {
    assert.equal(isRomSyncEnabled(), true);
    map.set('retro_sync_roms', '1');
    assert.equal(isRomSyncEnabled(), true);
    map.set('retro_sync_roms', '0');
    assert.equal(isRomSyncEnabled(), false);
  });
});

test('applySettingsSnapshot and Detailed validate input and avoid no-op writes', () => {
  withMockLocalStorage(
    {
      retro_theme: '"crt"',
      retro_haptics: 'true',
      retro_accent: '"emerald"',
    },
    (map) => {
      assert.deepEqual(applySettingsSnapshotDetailed(null), { valid: false, changed: false });
      assert.deepEqual(applySettingsSnapshotDetailed([]), { valid: false, changed: false });
      assert.deepEqual(applySettingsSnapshotDetailed('bad'), { valid: false, changed: false });

      const unchanged = { retro_theme: '"crt"', retro_haptics: 'true' };
      assert.deepEqual(applySettingsSnapshotDetailed(unchanged), { valid: true, changed: false });
      assert.equal(applySettingsSnapshot(unchanged), false);

      assert.equal(
        applySettingsSnapshot({ retro_theme: '"pixel"', retro_accent: '"violet"', retro_haptics: 'true' }),
        true
      );
      assert.equal(map.get('retro_theme'), '"pixel"');
      assert.equal(map.get('retro_accent'), '"violet"');

      // Unknown keys, non-string values, and retro_sync_roms are ignored
      assert.equal(
        applySettingsSnapshot({
          retro_token: 'secret',
          retro_google_token: 'secret',
          retro_theme: 5,
          retro_sync_roms: '0',
          retro_deleted_games: '[]',
        }),
        false
      );
      assert.equal(map.get('retro_token'), undefined);
      assert.equal(map.get('retro_google_token'), undefined);
      assert.equal(map.get('retro_sync_roms'), undefined);
      assert.equal(map.get('retro_theme'), '"pixel"');
    }
  );
});
