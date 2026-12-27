import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import {
  keyToDriveFilename,
  driveFilenameToKey,
} from '../src/services/cloud/driveApi.ts';
import {
  uint8ArrayToBase64,
  base64ToUint8Array,
} from '../src/services/storage/binary.ts';

async function loadCloudSyncModule() {
  const res = await build({
    entryPoints: ['src/cloudSync.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    external: ['@capacitor/*'],
  });
  const code = `/* ${Math.random()} */\n` + res.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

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

test('mergeAndDeduplicateGames deduplicates matching game IDs and records aliasIds', async () => {
  const { mergeAndDeduplicateGames } = await loadCloudSyncModule();
  withMockLocalStorage({}, () => {
    const local = [{ id: 'rom_123', title: 'Pokemon Red', core: 'gambatte', crc32: '0xaaaa' }];
    const remote = [{ id: 'rom_456', title: 'Pokemon Red (Updated)', core: 'gambatte', crc32: '0xaaaa' }];
    const merged = mergeAndDeduplicateGames(local, remote, true);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].id, 'rom_456');
    assert.equal(merged[0].title, 'Pokemon Red (Updated)');
    assert.deepEqual(new Set(merged[0].aliasIds), new Set(['rom_456', 'rom_123']));
  });
});

test('mergeAndDeduplicateGames with preferRemote=false preserves local edits over remote', async () => {
  const { mergeAndDeduplicateGames } = await loadCloudSyncModule();
  withMockLocalStorage({}, () => {
    const local = [{ id: 'rom_123', title: 'My Custom Title', core: 'gambatte', favorite: true }];
    const remote = [{ id: 'rom_123', title: 'Old Remote Title', core: 'gambatte', favorite: false, playCount: 5 }];
    const merged = mergeAndDeduplicateGames(local, remote, false);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].id, 'rom_123');
    assert.equal(merged[0].title, 'My Custom Title');
    assert.equal(merged[0].favorite, true);
    assert.deepEqual(merged[0].aliasIds, ['rom_123']);
  });
});

test('mergeAndDeduplicateGames filters tombstoned deleted games from localStorage', async () => {
  const { mergeAndDeduplicateGames } = await loadCloudSyncModule();
  withMockLocalStorage({ retro_deleted_games: JSON.stringify(['rom_deleted']) }, () => {
    const local = [
      { id: 'rom_keep', title: 'Zelda', core: 'gambatte' },
      { id: 'rom_deleted', title: 'Mario', core: 'fceumm' },
    ];
    const remote = [{ id: 'rom_deleted', title: 'Mario', core: 'fceumm' }];
    const merged = mergeAndDeduplicateGames(local, remote, true);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].id, 'rom_keep');
  });
});

test('uint8ArrayToBase64 / base64ToUint8Array round-trip correctly across chunk boundaries', () => {
  const small = new Uint8Array([0, 1, 2, 250, 255, 42]);
  assert.deepEqual(Array.from(base64ToUint8Array(uint8ArrayToBase64(small))), Array.from(small));

  const large = new Uint8Array(0x8000 + 137);
  for (let i = 0; i < large.length; i++) large[i] = i & 0xff;
  assert.deepEqual(Array.from(base64ToUint8Array(uint8ArrayToBase64(large))), Array.from(large));
});

test('Google Drive filename encoding round-trips keys with double underscores and colons losslessly', () => {
  const trickyKeys = [
    'library_games',
    'retro_games',
    'state:rom_pokemon__emerald_v1:1',
    'srm:rom_zelda__links_awakening',
    'rtc:rom_gold:crystal',
    'cover:rom_ff7__disc1',
  ];

  for (const key of trickyKeys) {
    const fname = keyToDriveFilename(key);
    assert.ok(fname.endsWith('.json'));
    assert.equal(driveFilenameToKey(fname), key);
  }
});

test('save state binary payload round-trips cleanly through base64 JSON', () => {
  const localVal = {
    slot: 1,
    gameId: 'rom_0x12345678',
    gameTitle: 'Pokemon Emerald',
    fileName: 'Pokemon Emerald.gba',
    crc32: '0x12345678',
    label: 'Saved 10:30:00',
    timestamp: '10:30:00',
    screenshot: 'data:image/jpeg;base64,abc',
    emuState: new Uint8Array([10, 20, 30, 40, 255]),
  };

  const { emuState: rawEmuState, ...restMeta } = localVal;
  const parsed = JSON.parse(
    JSON.stringify({
      ...restMeta,
      emuStateBase64: uint8ArrayToBase64(rawEmuState),
    })
  );

  assert.equal(parsed.emuState, undefined);
  assert.equal(typeof parsed.emuStateBase64, 'string');
  assert.deepEqual(Array.from(base64ToUint8Array(parsed.emuStateBase64)), [10, 20, 30, 40, 255]);
});
