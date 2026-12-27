// ---------------- ROM storage (IndexedDB) ----------------
let dbPromise: Promise<IDBDatabase> | null = null;

export const idbOpen = (): Promise<IDBDatabase> => {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((res, rej) => {
    const r = indexedDB.open('retro_station', 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains('roms')) {
        r.result.createObjectStore('roms');
      }
    };
    r.onblocked = () => {
      dbPromise = null;
      rej(new Error('IndexedDB blocked by another tab'));
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onclose = () => { dbPromise = null; };
      db.onversionchange = () => { db.close(); dbPromise = null; };
      res(db);
    };
    r.onerror = () => {
      dbPromise = null;
      rej(r.error);
    };
  });
  return dbPromise;
};

export const idbPut = async (key: string, blob: any): Promise<boolean> => {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction('roms', 'readwrite');
    tx.objectStore('roms').put(blob, key);
    tx.oncomplete = () => res(true);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new DOMException('Transaction aborted', 'AbortError'));
  });
};

export const idbGet = async (key: string): Promise<any> => {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction('roms');
    const q = tx.objectStore('roms').get(key);
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
    tx.onabort = () => rej(tx.error || new DOMException('Transaction aborted', 'AbortError'));
  });
};

export const idbDelete = async (key: string): Promise<boolean> => {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction('roms', 'readwrite');
    tx.objectStore('roms').delete(key);
    tx.oncomplete = () => res(true);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new DOMException('Transaction aborted', 'AbortError'));
  });
};

export const idbDeleteGameData = async (gameId: string): Promise<void> => {
  const keys = [
    gameId,
    `rom:${gameId}`,
    `enhanced:${gameId}`,
    `enhanced_prev:${gameId}`,
    `enhanced_tmp:${gameId}`,
    `srm:${gameId}`,
    `srm_backup:${gameId}`,
    `rtc:${gameId}`,
    `autosave:${gameId}`,
    `cover:${gameId}`,
    `state:${gameId}:1`,
    `state:${gameId}:2`,
    `state:${gameId}:3`,
    `state:${gameId}:4`,
  ];
  const statePrefix = `state:${gameId}:`;
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction('roms', 'readwrite');
    const store = tx.objectStore('roms');
    for (const k of keys) store.delete(k);
    const range = IDBKeyRange.bound(statePrefix, statePrefix + '\uffff', false, true);
    const req = store.openKeyCursor(range);
    req.onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursor | null>).result;
      if (cursor) {
        store.delete(cursor.key);
        cursor.continue();
      }
    };
    req.onerror = () => rej(req.error);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new DOMException('Transaction aborted', 'AbortError'));
  });
};

export const idbGetEntriesByPrefix = async (prefix: string): Promise<Array<[string, any]>> => {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const entries: Array<[string, any]> = [];
    const tx = db.transaction('roms', 'readonly');
    const range = IDBKeyRange.bound(prefix, prefix + '\uffff', false, true);
    const req = tx.objectStore('roms').openCursor(range);
    req.onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
      if (cursor) {
        entries.push([String(cursor.key), cursor.value]);
        cursor.continue();
      } else {
        res(entries);
      }
    };
    req.onerror = () => rej(req.error);
    tx.onabort = () => rej(tx.error || new DOMException('Transaction aborted', 'AbortError'));
  });
};

export async function idbGetKeysByPrefix(prefix: string): Promise<string[]> {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction('roms', 'readonly');
    const range = IDBKeyRange.bound(prefix, prefix + '\uffff', false, true);
    const q = tx.objectStore('roms').getAllKeys(range);
    q.onsuccess = () => {
      const keys = ((q.result as any[]) || []).map(String);
      res(keys);
    };
    q.onerror = () => rej(q.error);
    tx.onabort = () => rej(tx.error || new DOMException('Transaction aborted', 'AbortError'));
  });
}

export const idbGetAllKeys = async (): Promise<string[]> => {
  const db = (await idbOpen()) as IDBDatabase;
  return new Promise((res, rej) => {
    const tx = db.transaction('roms', 'readonly');
    const q = tx.objectStore('roms').getAllKeys();
    q.onsuccess = () => {
      const keys = ((q.result as any[]) || []).map(String);
      res(keys);
    };
    q.onerror = () => rej(q.error);
    tx.onabort = () => rej(tx.error || new DOMException('Transaction aborted', 'AbortError'));
  });
};
