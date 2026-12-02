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
    external: ['@capacitor/*'],
  });
  const code = res.outputFiles[0].text;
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

  const origLS = globalThis.localStorage;
  const origIDB = globalThis.indexedDB;
  const lsMap = new Map([['retro_games', JSON.stringify([{ id: 'g1', title: 'HeartGold', core: 'melonds', real: true }])]]);
  globalThis.localStorage = {
    getItem: (k) => lsMap.get(k) ?? null,
    setItem: (k, v) => lsMap.set(k, String(v)),
    removeItem: (k) => lsMap.delete(k),
  };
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
    globalThis.localStorage = origLS;
    globalThis.indexedDB = origIDB;
  }
});
