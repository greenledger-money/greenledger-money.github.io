// 端對端加密的關卡：登入後、載入資料前。
//   不加密名單（開發者本人）→ 直接進去
//   還沒設定 → 用登入密碼建立鑰匙（剛登入就自動）→ 給一組可選的復原碼 → 把舊資料加密 → 進去
//   設定過 → 這台記得鑰匙、或剛輸入的登入密碼解得開 → 直接進去；不行 → 登入密碼／Face ID／復原碼解鎖
// 鑰匙用三種方式各包一份：登入密碼（主要）、Face ID passkey（選用）、復原碼（備案）。
import { useEffect, useMemo, useState } from 'react';
import { createEncryptedBackend } from '../data/encrypted.js';
import { clearDeviceKey, isMigrated, isSticky, loadDeviceKey, saveDeviceKey, setMigrated, setSticky } from '../data/deviceKey.js';
import { dropPassword, peekPassword } from '../data/pendingPassword.js';
import {
  b64, importDataKey, makeKeyCheck, newDataKeyRaw, newRecoveryCode, normalizeRecoveryCode, randomBytes, replacePasswordWrap,
  unwrapWithPassword, unwrapWithPrf, unwrapWithRecovery, verifyKeyCheck, wrapWithPassword, wrapWithPrf, wrapWithRecovery,
} from '../lib/e2ee.js';
import { createPrfCredential, getPrf, prfSupported } from '../lib/passkeyPrf.js';
import { friendlyError } from '../data/errors.js';

const deviceLabel = () => (/iPad/.test(navigator.userAgent) ? 'iPad' : /iPhone/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : '電腦');
const credIdsOf = (keys) => (keys?.wraps ?? []).filter((w) => w.kind === 'prf').map((w) => w.cred);
const pwWrap = (keys) => (keys?.wraps ?? []).find((w) => w.kind === 'password');
const cancelled = (e) => e?.name === 'NotAllowedError';
const errText = (e) => (cancelled(e) ? '已取消' : e?.code || e?.status ? friendlyError(e) : (e?.message ?? String(e)));

/** 原始鑰匙值 → 記在這台（可以匯出：換密碼時要重新包） */
async function remember(uid, raw) {
  const key = await importDataKey(raw, true);
  await saveDeviceKey(uid, key);
  setSticky(uid);
  return key;
}
const exportRaw = async (key) => new Uint8Array(await crypto.subtle.exportKey('raw', key));

/** 解開之後：剛輸入的登入密碼包不開（改過密碼）就換成新密碼那一份；回傳最新的 keys */
async function syncPassword(backend, user, keys, raw) {
  const pw = peekPassword();
  if (!pw) return keys;
  dropPassword();
  if (await unwrapWithPassword(keys.wraps, pw) && !pwWrap(keys)?.stale) return keys;
  const wraps = await replacePasswordWrap(keys.wraps, raw, pw);
  return backend.e2ee.saveKeys({ user_id: user.id, prf_salt: keys.prf_salt, wraps, key_check: keys.key_check }, false);
}

export function E2EEGate({ backend, user, children }) {
  const e2ee = backend.e2ee;
  const [st, setSt] = useState({ phase: 'check' });

  useEffect(() => {
    let alive = true;
    const set = (v) => alive && setSt(v);
    (async () => {
      const sticky = isSticky(user.id);
      if (!e2ee) { set({ phase: 'ready', key: sticky ? await loadDeviceKey(user.id) : null }); return; }
      let status;
      try { status = await e2ee.status(); } catch (e) {
        // 連不上或資料庫還沒有加密功能：記得是加密帳號就只能用這台記住的鑰匙
        if (sticky) {
          const key = await loadDeviceKey(user.id);
          set(key ? { phase: 'ready', key } : { phase: 'error', text: `連不上伺服器，沒辦法解鎖：${friendlyError(e)}` });
        } else set({ phase: 'ready', key: null });
        return;
      }
      const keys = status.keys;
      if (status.exempt && !sticky && !keys) { set({ phase: 'ready', key: null }); return; }
      if (!keys) {
        if (sticky) { set({ phase: 'error', text: '這個帳號的加密鑰匙不見了。資料還在，但現在沒辦法打開，請聯絡開發者。' }); return; }
        set({ phase: 'setup' });
        return;
      }
      // 1. 這台記得鑰匙
      const dev = await loadDeviceKey(user.id);
      if (dev && await verifyKeyCheck(dev, user.id, keys.key_check)) {
        setSticky(user.id);
        let k = keys;
        try { k = await syncPassword(backend, user, keys, await exportRaw(dev)); } catch { /* 下次再同步 */ }
        set(pwWrap(k)?.stale ? { phase: 'resync', key: dev, keys: k } : { phase: 'opened', key: dev });
        return;
      }
      if (dev) await clearDeviceKey(user.id);
      // 2. 剛輸入的登入密碼
      const pw = peekPassword();
      if (pw) {
        const raw = await unwrapWithPassword(keys.wraps, pw);
        if (raw) {
          dropPassword();
          const key = await remember(user.id, raw);
          if (pwWrap(keys)?.stale) {
            const wraps = keys.wraps.map((w) => (w.kind === 'password' ? { ...w, stale: false } : w));
            await e2ee.saveKeys({ user_id: user.id, prf_salt: keys.prf_salt, wraps, key_check: keys.key_check }, false).catch(() => {});
          }
          set({ phase: 'opened', key });
          return;
        }
        // 登入成功卻解不開＝在別的地方改過密碼：標記，還登入著的手機打開時會請他同步
        if (pwWrap(keys) && !pwWrap(keys).stale) {
          const wraps = keys.wraps.map((w) => (w.kind === 'password' ? { ...w, stale: true } : w));
          await e2ee.saveKeys({ user_id: user.id, prf_salt: keys.prf_salt, wraps, key_check: keys.key_check }, false).catch(() => {});
        }
      }
      set({ phase: 'unlock', keys, changed: !!pw });
    })();
    return () => { alive = false; };
  }, [backend, user.id]);

  // 解開之後：舊資料還沒加密就先轉換
  useEffect(() => {
    if (st.phase !== 'opened') return;
    setSt(isMigrated(user.id) ? { phase: 'ready', key: st.key } : { phase: 'migrate', key: st.key, done: 0, total: 0 });
  }, [st.phase]);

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

  const opened = (key) => setSt({ phase: 'opened', key });
  if (st.phase === 'ready') return children(wrapped);
  if (st.phase === 'check' || st.phase === 'opened') return <div className="auth"><p className="center muted">載入中…</p></div>;
  if (st.phase === 'error') return <Shell title="打不開"><p>{st.text}</p><SignOut backend={backend} /></Shell>;
  if (st.phase === 'setup') return <Setup backend={backend} user={user} onDone={opened} />;
  if (st.phase === 'unlock') return <Unlock backend={backend} user={user} keys={st.keys} changed={st.changed} onDone={opened} />;
  if (st.phase === 'resync') return <Resync backend={backend} user={user} keys={st.keys} devKey={st.key} onDone={() => opened(st.key)} />;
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

const SignOut = ({ backend }) => <button className="btn block" onClick={() => backend.signOut?.()}>登出</button>;

function PasswordInput({ value, onChange, placeholder = '登入密碼' }) {
  return <input className="input" type="password" autoComplete="current-password" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />;
}

/** 顯示復原碼（設定完、重新產生時） */
function RecoveryCodeCard({ code }) {
  const [msg, setMsg] = useState('');
  const copy = () => navigator.clipboard?.writeText(code).then(() => setMsg('已複製'), () => setMsg('複製失敗，請截圖'));
  const share = () => (navigator.share ? navigator.share({ title: 'Mountney 復原碼', text: `Mountney 復原碼：${code}` }).catch(() => {}) : copy());
  return (
    <>
      <div className="card center" style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 20, fontWeight: 700, letterSpacing: 1, lineHeight: 1.6, userSelect: 'all' }}>
        {code.split('-').slice(0, 3).join('-')}<br />{code.split('-').slice(3).join('-')}
      </div>
      <div className="row-flex" style={{ gap: 8 }}>
        <button className="btn grow" onClick={copy}>複製</button>
        <button className="btn grow" onClick={share}>存到備忘錄…</button>
      </div>
      {msg && <div className="small muted center">{msg}</div>}
    </>
  );
}

function Setup({ backend, user, onDone }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [made, setMade] = useState(null);   // { key, code, keys, raw, faceDone }
  const [face, setFace] = useState('');

  async function create(password) {
    setBusy(true); setMsg('');
    try {
      if (!peekPassword() && backend.checkPassword && !(await backend.checkPassword(user.email, password))) throw new Error('密碼不對');
      dropPassword();
      const raw = newDataKeyRaw();
      const code = newRecoveryCode();
      const wraps = [await wrapWithPassword(raw, password), await wrapWithRecovery(raw, code)];
      const tmp = await importDataKey(raw, false);
      const row = { user_id: user.id, prf_salt: b64(randomBytes(32)), wraps, key_check: await makeKeyCheck(tmp, user.id) };
      const keys = await backend.e2ee.saveKeys(row, true);
      const key = await remember(user.id, raw);
      setMade({ key, code, keys, raw });
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  }

  // 剛用密碼登入：不用再問，直接建立
  useEffect(() => { const p = peekPassword(); if (p) create(p); }, []);

  async function addFace() {
    setBusy(true); setFace('');
    try {
      const { credId, prf } = await createPrfCredential({ email: user.email, prfSalt: made.keys.prf_salt });
      const wraps = [...made.keys.wraps, await wrapWithPrf(made.raw, prf, credId, deviceLabel())];
      const keys = await backend.e2ee.saveKeys({ user_id: user.id, prf_salt: made.keys.prf_salt, wraps, key_check: made.keys.key_check }, false);
      setMade((m) => ({ ...m, keys, faceDone: true }));
    } catch (e) { setFace(cancelled(e) ? '已取消' : `Face ID 設定失敗：${e?.message ?? e}`); } finally { setBusy(false); }
  }

  if (made) {
    return (
      <Shell title="加密完成">
        <p>之後用登入密碼或這台手機就能打開，不用另外記什麼。</p>
        <p className="small muted">下面是備用的復原碼：萬一忘記密碼、又沒有任何一台手機登入著，才需要它。建議存到備忘錄或截圖，不存也可以繼續。</p>
        <RecoveryCodeCard code={made.code} />
        {prfSupported() && !made.faceDone && <button className="btn block" disabled={busy} onClick={addFace}>也用 Face ID 解鎖（換手機時刷臉就好）</button>}
        {made.faceDone && <div className="small muted center">已加入 Face ID</div>}
        {face && <div className="error">{face}</div>}
        <button className="btn primary block" disabled={busy} onClick={() => onDone(made.key)}>完成</button>
      </Shell>
    );
  }
  return (
    <Shell title="保護你的資料">
      <p>Mountney 會把你的金額、備註、帳戶和分類名稱加密後才存到伺服器，開發者也看不到內容。</p>
      <p className="small muted">輸入登入密碼就能啟用，之後換手機也是用登入密碼打開。</p>
      <PasswordInput value={pw} onChange={setPw} />
      {msg && <div className="error">{msg}</div>}
      <button className="btn primary block" disabled={busy || !pw} onClick={() => create(pw)}>{busy ? '設定中…' : '啟用加密'}</button>
      <SignOut backend={backend} />
    </Shell>
  );
}

function Unlock({ backend, user, keys, changed, onDone }) {
  const hasFace = prfSupported() && credIdsOf(keys).length > 0;
  const [mode, setMode] = useState(changed ? (hasFace ? 'face' : 'code') : 'password');
  const [pw, setPw] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function open() {
    setBusy(true); setMsg('');
    try {
      let raw = null;
      if (mode === 'password') {
        raw = await unwrapWithPassword(keys.wraps, pw);
        if (!raw) {
          const ok = backend.checkPassword ? await backend.checkPassword(user.email, pw) : false;
          throw new Error(ok ? '你最近改過密碼，舊鑰匙還沒同步。請在還登入著的手機打開 Mountney，或改用 Face ID、復原碼。' : '密碼不對');
        }
      } else if (mode === 'face') {
        const got = await getPrf({ credIds: credIdsOf(keys), prfSalt: keys.prf_salt });
        raw = await unwrapWithPrf(keys.wraps, got.prf, got.credId);
        if (!raw) throw new Error('這把 passkey 解不開，請改用其他方式');
      } else {
        raw = await unwrapWithRecovery(keys.wraps, code);
        if (!raw) throw new Error('復原碼不對');
      }
      const key = await importDataKey(raw, true);
      if (!(await verifyKeyCheck(key, user.id, keys.key_check))) throw new Error('鑰匙對不上');
      if (mode === 'password') dropPassword();
      await syncPassword(backend, user, keys, raw).catch(() => {});
      onDone(await remember(user.id, raw));
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  }

  async function giveUp() {
    if (!window.confirm('確定要放棄舊資料嗎？會刪除這個帳號和所有資料，之後可以用同一個 Email 重新註冊。這個動作不能復原。')) return;
    try { await backend.deleteAccount(); } catch (e) { setMsg(friendlyError(e)); }
  }

  const tabs = [['password', '登入密碼'], ...(hasFace ? [['face', 'Face ID']] : []), ['code', '復原碼']];
  return (
    <Shell title="解鎖你的資料">
      <p>{changed ? '你改過登入密碼，這次要用其他方式解鎖一次，之後就會改用新密碼。' : '你的資料有加密，這台需要解鎖一次，之後會記住。'}</p>
      <div className="row-flex" style={{ gap: 6 }}>
        {tabs.map(([k, label]) => (
          <button key={k} className={`btn small grow${mode === k ? ' primary' : ''}`} onClick={() => { setMode(k); setMsg(''); }}>{label}</button>
        ))}
      </div>
      {mode === 'password' && <PasswordInput value={pw} onChange={setPw} />}
      {mode === 'code' && (
        <input className="input center" style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 17 }} autoCapitalize="characters" autoComplete="off"
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} />
      )}
      {msg && <div className="error">{msg}</div>}
      <button className="btn primary block" disabled={busy || (mode === 'password' && !pw) || (mode === 'code' && !normalizeRecoveryCode(code))} onClick={open}>
        {busy ? '解鎖中…' : mode === 'face' ? '用 Face ID 解鎖' : '解鎖'}
      </button>
      <details className="small muted">
        <summary>都打不開？</summary>
        <p>只要有一台手機還登入著 Mountney，在那台打開就能同步新密碼。真的都沒有，資料就救不回來了（開發者也沒辦法），只能放棄舊資料重新開始。</p>
        <button className="btn small" onClick={giveUp}>放棄舊資料、重新開始</button>
      </details>
      <SignOut backend={backend} />
    </Shell>
  );
}

/** 這台記得鑰匙，但在別的地方改過登入密碼：輸入新密碼同步 */
function Resync({ backend, user, keys, devKey, onDone }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function save() {
    setBusy(true); setMsg('');
    try {
      if (backend.checkPassword && !(await backend.checkPassword(user.email, pw))) throw new Error('密碼不對');
      const wraps = await replacePasswordWrap(keys.wraps, await exportRaw(devKey), pw);
      await backend.e2ee.saveKeys({ user_id: user.id, prf_salt: keys.prf_salt, wraps, key_check: keys.key_check }, false);
      onDone();
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  }
  return (
    <Shell title="同步新密碼">
      <p>你最近改過登入密碼。輸入新密碼，其他裝置之後就能用新密碼打開資料。</p>
      <PasswordInput value={pw} onChange={setPw} placeholder="新的登入密碼" />
      {msg && <div className="error">{msg}</div>}
      <button className="btn primary block" disabled={busy || !pw} onClick={save}>{busy ? '同步中…' : '同步'}</button>
      <button className="btn block" disabled={busy} onClick={onDone}>之後再說</button>
    </Shell>
  );
}

/** 設定 › 加密：狀態、說明、這台加入 Face ID、重新產生復原碼 */
export function EncryptionSettings({ backend, user }) {
  const [keys, setKeys] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [newCode, setNewCode] = useState('');
  useEffect(() => { backend.e2ee?.status().then((s) => setKeys(s.keys)).catch(() => {}); }, [backend]);
  if (!backend.encrypted || !keys) return null;

  const prfCount = keys.wraps.filter((w) => w.kind === 'prf').length;
  async function act(what) {
    setBusy(true); setMsg('');
    try {
      const dev = await loadDeviceKey(user.id);
      if (!dev) throw new Error('這台沒有記住鑰匙，請重新登入');
      const raw = await exportRaw(dev);
      let wraps = keys.wraps;
      if (what === 'face') {
        const { credId, prf } = await createPrfCredential({ email: user.email, prfSalt: keys.prf_salt });
        wraps = [...wraps, await wrapWithPrf(raw, prf, credId, deviceLabel())];
      } else {
        const c = newRecoveryCode();
        wraps = [...wraps.filter((w) => w.kind !== 'recovery'), await wrapWithRecovery(raw, c)];
        setNewCode(c);
      }
      setKeys(await backend.e2ee.saveKeys({ user_id: user.id, prf_salt: keys.prf_salt, wraps, key_check: keys.key_check }, false));
      if (what === 'face') setMsg('這台已經可以用 Face ID 解鎖');
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  }

  return (
    <div className="card" style={{ display: 'grid', gap: 10 }}>
      <div><b>資料已加密</b><div className="small muted">金額、備註、帳戶和分類名稱只有你的裝置解得開。解鎖方式：登入密碼{prfCount ? `、Face ID（${prfCount} 台）` : ''}、復原碼。</div></div>
      {newCode && <><RecoveryCodeCard code={newCode} /><div className="small muted center">新的復原碼，舊的已經失效。</div></>}
      {msg && <div className={msg.startsWith('這台') ? 'small muted' : 'error'}>{msg}</div>}
      {prfSupported() && <button className="btn" disabled={busy} onClick={() => act('face')}>這台加入 Face ID 解鎖</button>}
      <button className="btn" disabled={busy} onClick={() => act('code')}>重新產生復原碼</button>
      <details className="small muted">
        <summary>忘記密碼怎麼辦？</summary>
        <ol style={{ paddingLeft: 18, margin: '6px 0' }}>
          <li>在登入畫面按「忘記密碼」，用信裡的連結設新密碼。</li>
          <li>有手機還登入著：打開它，輸入新密碼同步就好。</li>
          <li>沒有：用新密碼登入，再用 Face ID 或復原碼解鎖一次，之後就改用新密碼。</li>
          <li>以上都沒有：資料救不回來（開發者也沒辦法），只能重新開始。</li>
        </ol>
      </details>
    </div>
  );
}
