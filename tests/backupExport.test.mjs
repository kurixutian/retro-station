import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function loadBackupModule() {
  const res = await build({
    entryPoints: ['src/services/backup.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
  });
  const code = `/* ${Math.random()} */\n` + res.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('buildBackupBlob serializes backup lists and items as valid JSON', async () => {
  const { buildBackupBlob, getBackupFileName } = await loadBackupModule();
  const sample = {
    app: 'retro-station',
    kind: 'backup',
    version: 1,
    createdAt: Date.UTC(2026, 10, 27),
    lists: {
      retro_games: [{ id: 'g1', title: 'Test Game' }],
      library_games: [{ id: 'g1', title: 'Test Game', real: true }],
      retro_deleted_games: ['old_1'],
    },
    items: {
      'rom:g1': 'AQID',
      'cover:g1': 'data:image/webp;base64,AAA',
    },
  };

  assert.equal(getBackupFileName(sample), 'retro-station-backup-2026-11-27.json');
  const blob = buildBackupBlob(sample);
  assert.equal(blob.type, 'application/json');
  const parsed = JSON.parse(await blob.text());
  assert.deepEqual(parsed, sample);
});

test('saveFileToDevice streams large payloads in chunks to AndroidDownloads bridge', async () => {
  const { saveFileToDevice } = await (async () => {
    const res = await build({
      entryPoints: ['src/services/storage/saveSlots.ts'],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
    });
    return import(`data:text/javascript;base64,${Buffer.from(res.outputFiles[0].text).toString('base64')}`);
  })();

  const chunks = [];
  let finished = false;
  const origWindow = globalThis.window;
  globalThis.window = {
    AndroidDownloads: {
      beginDownloadsSave: (name) => `sid:${name}`,
      appendChunk: (_sid, b64) => {
        chunks.push(Buffer.from(b64, 'base64'));
        return 'OK';
      },
      finishSave: (sid) => {
        finished = true;
        return `OK:Downloads/${sid.slice(4)}`;
      },
      cancelSave: () => {},
    },
  };

  try {
    const payload = new Uint8Array(450 * 1024).fill(0x5a);
    const res = await saveFileToDevice(new Blob([payload]), 'test.gba', 'application/octet-stream', false);
    assert.equal(res.saved, true);
    assert.equal(res.location, 'Downloads/test.gba');
    assert.equal(finished, true);
    assert.equal(chunks.length, 3);
    assert.equal(Buffer.concat(chunks).length, payload.length);
  } finally {
    globalThis.window = origWindow;
  }
});

test('createBackupFile excludes ROM binaries, compresses large melonds state, and importBackupFile round-trips it', async () => {
  const { createBackupFile, buildBackupBlob, importBackupFile } = await loadBackupModule();

  // Mock minimal global indexedDB + localStorage for createBackupFile / importBackupFile
  const store = new Map();
  const melonState = new Uint8Array(2.5 * 1024 * 1024);
  melonState.set([0x4d, 0x45, 0x4c, 0x4e, 14, 0], 0);
  store.set('g1', new Uint8Array(1024)); // bare ROM binary -> must be excluded
  store.set('srm:g1', new Uint8Array([1, 2, 3, 4]));
  store.set('state:g1:melonds:1', {
    slot: 1,
    gameId: 'g1',
    emuState: melonState,
  });
  store.set('library_games', [{ id: 'g1', title: 'HeartGold', core: 'melonds', real: true }]);

  const origLSDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const origIDB = globalThis.indexedDB;
  const lsMap = new Map([['retro_games', JSON.stringify([{ id: 'g1', title: 'HeartGold', core: 'melonds', real: true }])]]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => lsMap.get(k) ?? null,
      setItem: (k, v) => lsMap.set(k, String(v)),
      removeItem: (k) => lsMap.delete(k),
    },
  });
  globalThis.indexedDB = {
    open: () => {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          transaction: () => {
            const tx = {
              oncomplete: null,
              onerror: null,
              objectStore: () => ({
                getAllKeys: () => {
                  const r = { result: Array.from(store.keys()), onsuccess: null, onerror: null };
                  queueMicrotask(() => r.onsuccess && r.onsuccess({ target: r }));
                  return r;
                },
                get: (k) => {
                  const r = { result: store.get(k), onsuccess: null, onerror: null };
                  queueMicrotask(() => r.onsuccess && r.onsuccess({ target: r }));
                  return r;
                },
                put: (v, k) => {
                  store.set(k, v);
                  const r = { result: k, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    r.onsuccess && r.onsuccess({ target: r });
                    tx.oncomplete && tx.oncomplete();
                  });
                  return r;
                },
              }),
            };
            return tx;
          },
        };
        req.onsuccess && req.onsuccess({ target: req });
      });
      return req;
    },
  };

  try {
    const backup = await createBackupFile();
    assert.equal('rom:g1' in backup.items, false, 'ROM binaries must be excluded from manual JSON backup');
    assert.ok(backup.items['srm:g1']);
    assert.ok(backup.items['state:g1:melonds:1']);

    const jsonText = await buildBackupBlob(backup).text();
    // Clear state & srm, then import back
    store.delete('srm:g1');
    store.delete('state:g1:melonds:1');

    const res = await importBackupFile(jsonText);
    assert.equal(res.ok, true);
    assert.equal(res.appliedItems, 2);
    assert.deepEqual(store.get('srm:g1'), new Uint8Array([1, 2, 3, 4]));
    const restoredState = store.get('state:g1:melonds:1');
    assert.equal(restoredState.emuState.length, melonState.length);
    assert.equal(restoredState.emuState[0], 0x4d);

    const bad = await importBackupFile('{broken');
    assert.equal(bad.ok, false);
    assert.match(bad.error, /Invalid JSON/);
  } finally {
    if (origLSDesc) Object.defineProperty(globalThis, 'localStorage', origLSDesc);
    else delete globalThis.localStorage;
    globalThis.indexedDB = origIDB;
  }
});

test('buildResumableChunkRanges computes 8 MB Content-Range chunks accurately', async () => {
  const { buildResumableChunkRanges, RESUMABLE_CHUNK_BYTES } = await import('../src/services/cloud/driveApi.ts');
  assert.equal(RESUMABLE_CHUNK_BYTES, 8 * 1024 * 1024);

  const total = 20 * 1024 * 1024;
  const ranges = buildResumableChunkRanges(total);
  assert.equal(ranges.length, 3);
  assert.equal(ranges[0].contentRange, `bytes 0-${8 * 1024 * 1024 - 1}/${total}`);
  assert.equal(ranges[1].contentRange, `bytes ${8 * 1024 * 1024}-${16 * 1024 * 1024 - 1}/${total}`);
  assert.equal(ranges[2].contentRange, `bytes ${16 * 1024 * 1024}-${total - 1}/${total}`);
});

test('createBackupFile includes GBA/GBC/GB/SNES ROM binaries <= 100 MB while skipping NDS and > 100 MB ROMs', async () => {
  const { createBackupFile, shouldIncludeRomInManualBackup, MAX_MANUAL_BACKUP_ROM_BYTES } = await loadBackupModule();
  assert.equal(shouldIncludeRomInManualBackup({ core: 'mgba', shortSystem: 'GBA' }, MAX_MANUAL_BACKUP_ROM_BYTES), true);
  assert.equal(shouldIncludeRomInManualBackup({ core: 'mgba', shortSystem: 'GBA' }, MAX_MANUAL_BACKUP_ROM_BYTES + 1), false);
  assert.equal(shouldIncludeRomInManualBackup({ core: 'melonds', shortSystem: 'NDS' }, 1024), false);

  const store = new Map();
  store.set('nds_1', new Uint8Array([0xde, 0xad]));
  store.set('gba_1', new Uint8Array([0x01, 0x02, 0x03, 0x04]));
  store.set('srm:nds_1', new Uint8Array([9, 8]));
  store.set('library_games', [
    { id: 'nds_1', title: 'Black 2', core: 'melonds', shortSystem: 'NDS', real: true },
    { id: 'gba_1', title: 'Emerald', core: 'mgba', shortSystem: 'GBA', real: true },
  ]);

  const origLSDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const origIDB = globalThis.indexedDB;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  });
  globalThis.indexedDB = {
    open: () => {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          transaction: () => {
            const tx = {
              oncomplete: null,
              onerror: null,
              objectStore: () => ({
                getAllKeys: () => {
                  const r = { result: Array.from(store.keys()), onsuccess: null };
                  queueMicrotask(() => r.onsuccess && r.onsuccess({ target: r }));
                  return r;
                },
                get: (k) => {
                  const r = { result: store.get(k), onsuccess: null };
                  queueMicrotask(() => r.onsuccess && r.onsuccess({ target: r }));
                  return r;
                },
              }),
            };
            return tx;
          },
        };
        req.onsuccess && req.onsuccess({ target: req });
      });
      return req;
    },
  };

  try {
    const backup = await createBackupFile();
    assert.equal('rom:nds_1' in backup.items, false, 'NDS ROM binary must be excluded');
    assert.ok(backup.items['srm:nds_1'], 'NDS SRAM save must be preserved');
    assert.ok(backup.items['rom:gba_1'], 'GBA ROM binary must be included');
  } finally {
    if (origLSDesc) Object.defineProperty(globalThis, 'localStorage', origLSDesc);
    else delete globalThis.localStorage;
    globalThis.indexedDB = origIDB;
  }
});

test('buildBackupZipBlob and importBackupArchiveOrJson round-trip uncompressed STORE zip cleanly', async () => {
  const { buildBackupZipBlob, importBackupArchiveOrJson } = await loadBackupModule();
  const store = new Map();
  const ndsRom = new Uint8Array([0x4e, 0x44, 0x53, 0x21]);
  const srmSave = new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]);
  const stateObj = { slot: 1, gameId: 'nds_zip', emuState: new Uint8Array([0x4d, 0x45, 0x4c, 0x4e]) };
  store.set('nds_zip', ndsRom);
  store.set('srm:nds_zip', srmSave);
  store.set('state:nds_zip:melonds:1', stateObj);
  store.set('library_games', [{ id: 'nds_zip', title: 'SoulSilver', fileName: 'SoulSilver.nds', core: 'melonds', real: true }]);

  const origLSDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const origIDB = globalThis.indexedDB;
  const lsMap = new Map([
    ['retro_games', JSON.stringify([{ id: 'nds_zip', title: 'SoulSilver', fileName: 'SoulSilver.nds', core: 'melonds', real: true }])],
    ['retro_theme', 'emerald'],
  ]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      get length() { return lsMap.size; },
      key: (i) => Array.from(lsMap.keys())[i] ?? null,
      getItem: (k) => lsMap.get(k) ?? null,
      setItem: (k, v) => lsMap.set(k, String(v)),
      removeItem: (k) => lsMap.delete(k),
    },
  });
  globalThis.indexedDB = {
    open: () => {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          transaction: () => {
            const tx = {
              oncomplete: null,
              onerror: null,
              objectStore: () => ({
                getAllKeys: () => {
                  const r = { result: Array.from(store.keys()), onsuccess: null };
                  queueMicrotask(() => r.onsuccess && r.onsuccess({ target: r }));
                  return r;
                },
                get: (k) => {
                  const r = { result: store.get(k), onsuccess: null };
                  queueMicrotask(() => r.onsuccess && r.onsuccess({ target: r }));
                  return r;
                },
                put: (val, k) => {
                  store.set(k, val);
                  const r = { result: k, onsuccess: null };
                  queueMicrotask(() => {
                    r.onsuccess && r.onsuccess({ target: r });
                    tx.oncomplete && tx.oncomplete();
                  });
                  return r;
                },
              }),
            };
            return tx;
          },
        };
        req.onsuccess && req.onsuccess({ target: req });
      });
      return req;
    },
  };

  try {
    const { blob, fileName, romCount, saveCount } = await buildBackupZipBlob();
    assert.match(fileName, /^retro-station-backup-\d{4}-\d{2}-\d{2}\.zip$/);
    assert.equal(romCount, 1);
    assert.equal(saveCount, 2);

    const magic = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    assert.deepEqual(Array.from(magic), [0x50, 0x4b, 0x03, 0x04]);

    // Clear store & settings, then stream-import back from the .zip Blob
    store.clear();
    lsMap.clear();
    const res = await importBackupArchiveOrJson(blob);
    assert.equal(res.ok, true);
    assert.equal(res.appliedItems, 3);
    assert.equal(lsMap.get('retro_theme'), 'emerald');

    const restoredRom = store.get('nds_zip');
    assert.ok(restoredRom instanceof File);
    assert.deepEqual(Array.from(new Uint8Array(await restoredRom.arrayBuffer())), [0x4e, 0x44, 0x53, 0x21]);
    assert.deepEqual(store.get('srm:nds_zip'), srmSave);
    assert.deepEqual(store.get('state:nds_zip:melonds:1').emuState, new Uint8Array([0x4d, 0x45, 0x4c, 0x4e]));
  } finally {
    if (origLSDesc) Object.defineProperty(globalThis, 'localStorage', origLSDesc);
    else delete globalThis.localStorage;
    globalThis.indexedDB = origIDB;
  }
});
