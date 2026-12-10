// 資料加密的關卡：登入後、載入資料前，使用者看不到它。
//   不加密名單（開發者本人）→ 直接進去
//   其他人 → 跟伺服器拿自己的鑰匙（這台也記一份，沒網路時用）→ 第一次把舊資料加密 → 進去
import { useEffect, useMemo, useState } from 'react';
import { createEncryptedBackend } from '../data/encrypted.js';
import { clearDeviceKey, isMigrated, loadDeviceKey, saveDeviceKey, setMigrated } from '../data/deviceKey.js';
import { importDataKey, unb64 } from '../lib/e2ee.js';
import { friendlyError } from '../data/errors.js';

export function E2EEGate({ backend, user, children }) {
  const e2ee = backend.e2ee;
  const [st, setSt] = useState({ phase: 'check' });

  useEffect(() => {
    let alive = true;
    const set = (v) => alive && setSt(v);
    (async () => {
      let r = null;
      try { r = e2ee ? await e2ee.key() : null; } catch { r = null; }
      if (r?.exempt) { await clearDeviceKey(user.id); set({ phase: 'ready', key: null }); return; }
      let key = null;
      if (r?.key) {
        key = await importDataKey(unb64(r.key), false);
        await saveDeviceKey(user.id, key);
      } else {
        key = await loadDeviceKey(user.id);   // 沒網路：用這台記住的
      }
      if (!key) { set({ phase: 'ready', key: null }); return; }
      set(r?.key && !isMigrated(user.id) ? { phase: 'migrate', key, done: 0, total: 0 } : { phase: 'ready', key });
    })();
    return () => { alive = false; };
  }, [backend, user.id]);

  const live = st.phase === 'ready' || st.phase === 'migrate' ? st.key : null;
  const wrapped = useMemo(() => (live ? createEncryptedBackend(backend, { key: live, userId: user.id, onSymbols: e2ee?.trackSymbols }) : backend), [live, backend]);

  useEffect(() => {
    if (st.phase !== 'migrate') return;
    let alive = true;
    (async () => {
      try {
        const raw = await backend.loadAll();
        await wrapped.encryptLegacy(raw, (done, total) => alive && setSt((s) => ({ ...s, done, total })));
        setMigrated(user.id);
        if (alive) setSt({ phase: 'ready', key: st.key });
      } catch (e) {
        if (alive) setSt((s) => ({ ...s, error: friendlyError(e) }));
      }
    })();
    return () => { alive = false; };
  }, [st.phase === 'migrate' ? st.key : null, st.retry]);

  if (st.phase === 'ready') return children(wrapped);
  if (st.phase === 'migrate') {
    return (
      <div className="auth">
        <div className="brand"><h1>正在加密你的資料</h1></div>
        <div className="form" style={{ gap: 14 }}>
          <p>更新後第一次打開，要把之前記的資料加密，請不要關掉 app。</p>
          <p className="center" style={{ fontSize: 22, fontWeight: 700 }}>{st.total ? `${st.done} / ${st.total}` : '準備中…'}</p>
          {st.error && <><div className="error">{st.error}</div><button className="btn primary block" onClick={() => setSt((s) => ({ ...s, error: null, retry: (s.retry ?? 0) + 1 }))}>再試一次</button></>}
        </div>
      </div>
    );
  }
  return <div className="auth"><p className="center muted">載入中…</p></div>;
}
