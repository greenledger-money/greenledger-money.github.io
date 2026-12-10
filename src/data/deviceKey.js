// 這台裝置記住的資料鑰匙（IndexedDB，不可匯出的 CryptoKey），和「這個帳號是加密的」記號。
// 記號存在 localStorage：就算伺服器說「不用加密」，有記號的帳號這台照樣加密，避免被偷偷關掉。

const DB = 'mountney-e2ee';
const STORE = 'keys';
const STICKY = (uid) => `mountney.e2ee.${uid}`;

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

export const isSticky = (uid) => { try { return localStorage.getItem(STICKY(uid)) === '1'; } catch { return false; } };
export const setSticky = (uid) => { try { localStorage.setItem(STICKY(uid), '1'); } catch { /* ignore */ } };

const MIGRATED = (uid) => `mountney.e2ee.migrated.${uid}`;
export const isMigrated = (uid) => { try { return localStorage.getItem(MIGRATED(uid)) === '1'; } catch { return false; } };
export const setMigrated = (uid) => { try { localStorage.setItem(MIGRATED(uid), '1'); } catch { /* ignore */ } };
