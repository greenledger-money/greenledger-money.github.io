// 這台裝置記住的資料鑰匙（IndexedDB，不可匯出的 CryptoKey）：沒網路時也能讀寫。
// 還有「舊資料已經加密完」的記號，加密完就不再檢查。

const DB = 'mountney-e2ee';
const STORE = 'keys';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req?.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally { db.close(); }
}

export async function loadDeviceKey(uid) {
  try { return (await tx('readonly', (s) => s.get(uid))) ?? null; } catch { return null; }
}
export async function saveDeviceKey(uid, key) {
  try { await tx('readwrite', (s) => s.put(key, uid)); return true; } catch { return false; }
}
export async function clearDeviceKey(uid) {
  try { await tx('readwrite', (s) => s.delete(uid)); } catch { /* 沒有就算了 */ }
}

const MIGRATED = (uid) => `mountney.e2ee.migrated.${uid}`;
export const isMigrated = (uid) => { try { return localStorage.getItem(MIGRATED(uid)) === '1'; } catch { return false; } };
export const setMigrated = (uid) => { try { localStorage.setItem(MIGRATED(uid), '1'); } catch { /* ignore */ } };
