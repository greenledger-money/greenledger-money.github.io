// 端對端加密的關卡：登入後、載入資料前。
//   不加密名單（開發者本人）→ 直接進去
//   還沒設定 → 設定 Face ID＋復原碼 → 把舊資料加密 → 進去
//   設定過 → 這台記得鑰匙就直接進去；不記得 → Face ID 或復原碼解鎖
import { useEffect, useMemo, useState } from 'react';
import { createEncryptedBackend } from '../data/encrypted.js';
import { clearDeviceKey, isMigrated, isSticky, loadDeviceKey, saveDeviceKey, setMigrated, setSticky } from '../data/deviceKey.js';
import {
  b64, importDataKey, makeKeyCheck, newDataKeyRaw, newRecoveryCode, normalizeRecoveryCode, randomBytes,
  unwrapWithPrf, unwrapWithRecovery, verifyKeyCheck, wrapWithPrf, wrapWithRecovery,
} from '../lib/e2ee.js';
import { createPrfCredential, getPrf, prfSupported } from '../lib/passkeyPrf.js';
import { friendlyError } from '../data/errors.js';

const deviceLabel = () => (/iPad/.test(navigator.userAgent) ? 'iPad' : /iPhone/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : '電腦');
const credIdsOf = (keys) => (keys?.wraps ?? []).filter((w) => w.kind === 'prf').map((w) => w.cred);

/** 用原始鑰匙值做出可用的 CryptoKey，記在這台，回傳 */
async function remember(uid, raw) {
  const key = await importDataKey(raw, false);
  await saveDeviceKey(uid, key);
  setSticky(uid);
  return key;
}

/** Face ID 或復原碼 → 原始鑰匙值（新增解鎖方式、重新產生復原碼時用） */
export async function unlockRaw(keys, { code } = {}) {
  if (code != null) {
    const raw = await unwrapWithRecovery(keys.wraps, code);
    if (!raw) throw new Error('復原碼不對');
    return raw;
  }
  const got = await getPrf({ credIds: credIdsOf(keys), prfSalt: keys.prf_salt });
  const raw = await unwrapWithPrf(keys.wraps, got.prf, got.credId);
  if (!raw) throw new Error('這把 passkey 解不開，請改用復原碼');
  return raw;
}

export function E2EEGate({ backend, user, children }) {
  const e2ee = backend.e2ee;
  const [st, setSt] = useState({ phase: 'check' });

  useEffect(() => {
    let alive = true;
    (async () => {
      const sticky = isSticky(user.id);
      if (!e2ee) {
        // 沒網路的唯讀模式：只看快取，不用鑰匙
        if (alive) setSt({ phase: 'ready', key: null });
        return;
      }
      let status;
      try { status = await e2ee.status(); } catch (e) {
        if (!alive) return;
        // 資料庫還沒有加密功能（舊版）或連不上：記得是加密帳號就不能用明文寫
        if (sticky) {
          const key = await loadDeviceKey(user.id);
          setSt(key ? { phase: 'ready', key } : { phase: 'error', text: `連不上伺服器，沒辦法解鎖：${friendlyError(e)}` });
        } else setSt({ phase: 'ready', key: null });
        return;
      }
      if (!alive) return;
      if (status.exempt && !sticky && !status.keys) { setSt({ phase: 'ready', key: null }); return; }
      if (!status.keys) {
        if (sticky) { setSt({ phase: 'error', text: '這個帳號的加密鑰匙不見了。資料還在，但現在沒辦法打開，請聯絡開發者。' }); return; }
        setSt({ phase: 'setup' });
        return;
      }
      const key = await loadDeviceKey(user.id);
      if (key && await verifyKeyCheck(key, user.id, status.keys.key_check)) { setSticky(user.id); setSt({ phase: 'opened', key, keys: status.keys }); return; }
      if (key) await clearDeviceKey(user.id);
      setSt({ phase: 'unlock', keys: status.keys });
    })();
    return () => { alive = false; };
  }, [backend, user.id]);

  // 解開之後：舊資料還沒加密就先轉換
  useEffect(() => {
    if (st.phase !== 'opened') return;
    if (isMigrated(user.id)) { setSt({ phase: 'ready', key: st.key }); return; }
    setSt({ phase: 'migrate', key: st.key, done: 0, total: 0 });
  }, [st.phase]);

  const wrapped = useMemo(() => {
    if (st.phase !== 'ready' && st.phase !== 'migrate') return null;
    if (!st.key) return backend;
    return createEncryptedBackend(backend, { key: st.key, userId: user.id, onSymbols: e2ee?.trackSymbols });
  }, [st.phase === 'ready' || st.phase === 'migrate' ? st.key : null, backend]);

  useEffect(() => {
    if (st.phase !== 'migrate' || !wrapped) return;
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
  }, [st.phase === 'migrate' ? st.key : null, wrapped, st.retry]);

  if (st.phase === 'ready') return children(st.key ? wrapped : backend, st.key ? { keyed: true } : null);
  if (st.phase === 'check' || st.phase === 'opened') return <div className="auth"><p className="center muted">載入中…</p></div>;
  if (st.phase === 'error') return <Shell title="打不開"><p>{st.text}</p><SignOut backend={backend} /></Shell>;
  if (st.phase === 'setup') return <Setup backend={backend} user={user} onDone={(key) => setSt({ phase: 'opened', key })} />;
  if (st.phase === 'unlock') return <Unlock backend={backend} user={user} keys={st.keys} onDone={(key) => setSt({ phase: 'opened', key })} />;
  if (st.phase === 'migrate') {
    return (
      <Shell title="正在加密你的資料">
        <p>第一次設定，要把之前記的資料全部加密，請不要關掉 app。</p>
        <p className="center" style={{ fontSize: 22, fontWeight: 700 }}>{st.total ? `${st.done} / ${st.total}` : '準備中…'}</p>
        {st.error && <><div className="error">{st.error}</div><button className="btn primary block" onClick={() => setSt((s) => ({ ...s, error: null, retry: (s.retry ?? 0) + 1 }))}>再試一次</button></>}
      </Shell>
    );
  }
  return null;
}

function Shell({ title, children }) {
  return (
    <div className="auth">
      <div className="brand"><h1>{title}</h1></div>
      <div className="form" style={{ gap: 14 }}>{children}</div>
    </div>
  );
}

function SignOut({ backend }) {
  return <button className="btn block" onClick={() => backend.signOut?.()}>登出</button>;
}

function Setup({ backend, user, onDone }) {
  const [step, setStep] = useState('intro');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [ctx, setCtx] = useState(null);   // { raw, prfSalt, wraps, code }
  const [last4, setLast4] = useState('');

  async function start(withFaceId) {
    setBusy(true); setMsg('');
    try {
      const raw = newDataKeyRaw();
      const prfSalt = b64(randomBytes(32));
      const wraps = [];
      if (withFaceId) {
        const { credId, prf } = await createPrfCredential({ email: user.email, prfSalt });
        wraps.push(await wrapWithPrf(raw, prf, credId, deviceLabel()));
      }
      const code = newRecoveryCode();
      wraps.push(await wrapWithRecovery(raw, code));
      setCtx({ raw, prfSalt, wraps, code });
      setStep('code');
    } catch (e) {
      setMsg(e?.name === 'NotAllowedError' ? '已取消。要用 Face ID 請再按一次。' : `Face ID 設定失敗：${e?.message ?? e}`);
    } finally { setBusy(false); }
  }

  async function finish() {
    if (last4.toUpperCase().replace(/[^A-Z0-9]/g, '') !== ctx.code.replace(/-/g, '').slice(-4)) { setMsg('最後 4 碼不對，請確認你有存好復原碼'); return; }
    setBusy(true); setMsg('');
    try {
      const tmp = await importDataKey(ctx.raw, false);
      const key_check = await makeKeyCheck(tmp, user.id);
      await backend.e2ee.saveKeys({ user_id: user.id, prf_salt: ctx.prfSalt, wraps: ctx.wraps, key_check }, true);
      onDone(await remember(user.id, ctx.raw));
    } catch (e) { setMsg(friendlyError(e)); } finally { setBusy(false); }
  }

  if (step === 'intro') {
    return (
      <Shell title="保護你的資料">
        <p>Mountney 會把你的金額、備註、帳戶和分類名稱加密後才存到伺服器。鑰匙只在你的手機上，開發者也看不到內容。</p>
        <p className="small muted">設定一次就好：用 Face ID 解鎖，另外給你一組復原碼，換手機或 Face ID 不能用時才需要。</p>
        {msg && <div className="error">{msg}</div>}
        {prfSupported() && <button className="btn primary block" disabled={busy} onClick={() => start(true)}>{busy ? '設定中…' : '用 Face ID 設定'}</button>}
        <button className="btn block" disabled={busy} onClick={() => start(false)}>只用復原碼</button>
        <SignOut backend={backend} />
      </Shell>
    );
  }
  return (
    <Shell title="存好你的復原碼">
      <p>換手機或 Face ID 不能用時，要靠這組碼才打得開資料。<b>只會顯示這一次</b>，弄丟了連開發者也救不回來。</p>
      <div className="card center" style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 20, fontWeight: 700, letterSpacing: 1, lineHeight: 1.6, userSelect: 'all' }}>
        {ctx.code.split('-').slice(0, 3).join('-')}<br />{ctx.code.split('-').slice(3).join('-')}
      </div>
      <button className="btn block" onClick={() => navigator.clipboard?.writeText(ctx.code).then(() => setMsg('已複製，記得貼到備忘錄或密碼 App'), () => setMsg('複製失敗，請截圖'))}>複製</button>
      <p className="small muted">截圖或存到「密碼」App 都可以。存好後輸入最後 4 碼確認：</p>
      <input className="input center" style={{ fontSize: 20, letterSpacing: 4 }} maxLength={4} autoCapitalize="characters" autoComplete="off" value={last4} onChange={(e) => setLast4(e.target.value)} placeholder="最後 4 碼" />
      {msg && <div className={msg.startsWith('已複製') ? 'small muted center' : 'error'}>{msg}</div>}
      <button className="btn primary block" disabled={busy || last4.length < 4} onClick={finish}>{busy ? '儲存中…' : '我存好了'}</button>
    </Shell>
  );
}

function Unlock({ backend, user, keys, onDone }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [useCode, setUseCode] = useState(!prfSupported() || !credIdsOf(keys).length);
  const [code, setCode] = useState('');
  const [raw, setRaw] = useState(null);   // 用復原碼解開後，問要不要這台也用 Face ID

  async function open(withCode) {
    setBusy(true); setMsg('');
    try {
      const r = await unlockRaw(keys, withCode ? { code } : {});
      const key = await importDataKey(r, false);
      if (!(await verifyKeyCheck(key, user.id, keys.key_check))) throw new Error('鑰匙對不上');
      if (withCode && prfSupported()) { setRaw(r); return; }
      onDone(await remember(user.id, r));
    } catch (e) {
      setMsg(e?.name === 'NotAllowedError' ? '已取消' : (e?.message ?? String(e)));
      if (!withCode) setUseCode(true);
    } finally { setBusy(false); }
  }

  async function addFaceId(yes) {
    setBusy(true); setMsg('');
    try {
      if (yes) {
        const { credId, prf } = await createPrfCredential({ email: user.email, prfSalt: keys.prf_salt });
        const wraps = [...keys.wraps, await wrapWithPrf(raw, prf, credId, deviceLabel())];
        await backend.e2ee.saveKeys({ user_id: user.id, prf_salt: keys.prf_salt, wraps, key_check: keys.key_check }, false);
      }
      onDone(await remember(user.id, raw));
    } catch (e) {
      setMsg(e?.name === 'NotAllowedError' ? '已取消，可以之後再到設定加。' : friendlyError(e));
      onDone(await remember(user.id, raw));
    } finally { setBusy(false); }
  }

  if (raw) {
    return (
      <Shell title="解開了">
        <p>這台以後要用 Face ID 解鎖嗎？</p>
        {msg && <div className="error">{msg}</div>}
        <button className="btn primary block" disabled={busy} onClick={() => addFaceId(true)}>這台也用 Face ID</button>
        <button className="btn block" disabled={busy} onClick={() => addFaceId(false)}>先不要</button>
      </Shell>
    );
  }
  return (
    <Shell title="解鎖你的資料">
      <p>你的資料有加密，這台需要解鎖一次，之後會記住。</p>
      {!useCode && <button className="btn primary block" disabled={busy} onClick={() => open(false)}>{busy ? '解鎖中…' : '用 Face ID 解鎖'}</button>}
      {useCode && (
        <>
          <input className="input center" style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 17 }} autoCapitalize="characters" autoComplete="off"
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn primary block" disabled={busy || !normalizeRecoveryCode(code)} onClick={() => open(true)}>{busy ? '解鎖中…' : '用復原碼解鎖'}</button>
        </>
      )}
      {msg && <div className="error">{msg}</div>}
      {!useCode && <button className="btn block" onClick={() => setUseCode(true)}>改用復原碼</button>}
      {useCode && prfSupported() && credIdsOf(keys).length > 0 && <button className="btn block" onClick={() => { setUseCode(false); setMsg(''); }}>改用 Face ID</button>}
      <SignOut backend={backend} />
    </Shell>
  );
}

/** 設定 › 加密：狀態、這台加入 Face ID、重新產生復原碼 */
export function EncryptionSettings({ backend, user }) {
  const [keys, setKeys] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [code, setCode] = useState('');      // 舊復原碼（Face ID 不能用時）
  const [askCode, setAskCode] = useState(null);   // 'face'｜'code'：等使用者輸入舊復原碼
  const [newCode, setNewCode] = useState('');
  useEffect(() => { backend.e2ee?.status().then((s) => setKeys(s.keys)).catch(() => {}); }, [backend]);
  if (!backend.encrypted || !keys) return null;

  const prfCount = keys.wraps.filter((w) => w.kind === 'prf').length;
  async function act(what, withCode) {
    setBusy(true); setMsg('');
    try {
      const raw = await unlockRaw(keys, withCode ? { code } : {});
      let wraps = keys.wraps;
      if (what === 'face') {
        const { credId, prf } = await createPrfCredential({ email: user.email, prfSalt: keys.prf_salt });
        wraps = [...wraps, await wrapWithPrf(raw, prf, credId, deviceLabel())];
      } else {
        const c = newRecoveryCode();
        wraps = [...wraps.filter((w) => w.kind !== 'recovery'), await wrapWithRecovery(raw, c)];
        setNewCode(c);
      }
      const saved = await backend.e2ee.saveKeys({ user_id: user.id, prf_salt: keys.prf_salt, wraps, key_check: keys.key_check }, false);
      setKeys(saved); setAskCode(null); setCode('');
      setMsg(what === 'face' ? '這台已經可以用 Face ID 解鎖' : '');
    } catch (e) {
      if (!withCode && e?.name !== 'NotAllowedError' && what) { setAskCode(what); setMsg('Face ID 解不開，請輸入目前的復原碼'); }
      else setMsg(e?.name === 'NotAllowedError' ? '已取消' : (e?.message ?? String(e)));
    } finally { setBusy(false); }
  }

  return (
    <div className="card" style={{ display: 'grid', gap: 10 }}>
      <div><b>資料已加密</b><div className="small muted">金額、備註、帳戶和分類名稱只有你的裝置解得開。Face ID 解鎖：{prfCount} 台裝置。</div></div>
      {newCode && (
        <div className="card center" style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontWeight: 700, fontSize: 17, userSelect: 'all' }}>
          {newCode}<div className="small muted" style={{ fontFamily: 'inherit', fontWeight: 400 }}>新的復原碼，舊的已經失效。只顯示這一次。</div>
        </div>
      )}
      {askCode && (
        <>
          <input className="input center" style={{ fontFamily: 'ui-monospace, Menlo, monospace' }} autoCapitalize="characters" autoComplete="off"
            placeholder="目前的復原碼" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn primary" disabled={busy || !normalizeRecoveryCode(code)} onClick={() => act(askCode, true)}>確認</button>
        </>
      )}
      {msg && <div className={msg.startsWith('這台') ? 'small muted' : 'error'}>{msg}</div>}
      {!askCode && prfSupported() && <button className="btn" disabled={busy} onClick={() => act('face')}>這台加入 Face ID 解鎖</button>}
      {!askCode && <button className="btn" disabled={busy} onClick={() => act('code')}>重新產生復原碼</button>}
    </div>
  );
}
