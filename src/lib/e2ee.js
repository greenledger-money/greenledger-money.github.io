// 端對端加密：資料鑰匙、加解密、包鑰匙、復原碼。只用 WebCrypto，瀏覽器和 Bun 都能跑。
//
// 做法：
//   - 每個人一把隨機的資料鑰匙（AES-256-GCM），敏感欄位打包成 JSON 加密，存在每列的 enc 欄位。
//   - 加密時把「表名:id」當附加資料（AAD），伺服器把 A 列的 enc 搬到 B 列會解不開。
//   - 資料鑰匙本身用「Face ID（passkey PRF）」或「復原碼」各包一份，存在 user_keys。

const te = new TextEncoder();
const td = new TextDecoder();
export const ENC_PREFIX = 'v1.';
const CHECK_TEXT = 'mountney-key-check';

export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

export function b64(bytes) {
  let s = '';
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const b64u = (bytes) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s) => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));

/** 新的資料鑰匙（32 bytes 原始值，只在設定和新增解鎖方式時短暫存在記憶體） */
export const newDataKeyRaw = () => randomBytes(32);

/** 原始值 → 加解密用的 CryptoKey；extractable=false 的可以存進 IndexedDB 但讀不出原始值 */
export const importDataKey = (raw, extractable = false) =>
  crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt']);

export async function encryptJSON(key, obj, aad) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, te.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return ENC_PREFIX + b64(out);
}

export async function decryptJSON(key, enc, aad) {
  if (typeof enc !== 'string' || !enc.startsWith(ENC_PREFIX)) throw new Error('加密格式不對');
  const buf = unb64(enc.slice(ENC_PREFIX.length));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12), additionalData: te.encode(aad) }, key, buf.subarray(12));
  return JSON.parse(td.decode(pt));
}

/** 用來確認鑰匙對不對：加密一段固定文字存在 user_keys.key_check */
export const makeKeyCheck = (key, userId) => encryptJSON(key, { t: CHECK_TEXT }, `check:${userId}`);
export async function verifyKeyCheck(key, userId, check) {
  try { return (await decryptJSON(key, check, `check:${userId}`))?.t === CHECK_TEXT; } catch { return false; }
}

// ---------------------------------------------------------------------
// 包鑰匙：秘密（PRF 輸出或復原碼）→ HKDF → AES-GCM 加密資料鑰匙原始值

async function wrappingKey(secret, salt, info) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode(info) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function wrapRaw(raw, secret, salt, info) {
  const k = await wrappingKey(secret, salt, info);
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, raw));
  return { iv: b64(iv), ct: b64(ct) };
}

export async function unwrapRaw({ iv, ct }, secret, salt, info) {
  const k = await wrappingKey(secret, salt, info);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, k, unb64(ct)));
}

// ---------------------------------------------------------------------
// 復原碼：24 個字（6 組 4 碼），32 個不容易看錯的字元，120 位元

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newRecoveryCode() {
  const r = randomBytes(24);
  const chars = Array.from(r, (b) => ALPHABET[b & 31]);
  return chars.join('').match(/.{4}/g).join('-');
}

/** 使用者輸入的復原碼 → 標準格式；不合法回傳 null */
export function normalizeRecoveryCode(input) {
  const s = String(input ?? '').toUpperCase().replace(/O/g, '0').replace(/I/g, '1').replace(/[^A-Z0-9]/g, '');
  if (s.length !== 24 || [...s].some((c) => !ALPHABET.includes(c))) return null;
  return s.match(/.{4}/g).join('-');
}

export const recoverySecret = (code) => te.encode(normalizeRecoveryCode(code) ?? '');

export async function wrapWithRecovery(raw, code) {
  const salt = randomBytes(16);
  return { kind: 'recovery', salt: b64(salt), ...(await wrapRaw(raw, recoverySecret(code), salt, 'mountney-recovery-v1')), at: new Date().toISOString() };
}

export async function unwrapWithRecovery(wraps, code) {
  if (!normalizeRecoveryCode(code)) return null;
  for (const w of wraps.filter((x) => x.kind === 'recovery')) {
    try { return await unwrapRaw(w, recoverySecret(code), unb64(w.salt), 'mountney-recovery-v1'); } catch { /* 下一個 */ }
  }
  return null;
}

// 登入密碼：PBKDF2 60 萬次 → 32 bytes → 再包一次（跟 PRF、復原碼同一套）
export const PBKDF2_ITER = 600000;
async function passwordSecret(password, salt, iter) {
  const base = await crypto.subtle.importKey('raw', te.encode(String(password).normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, 256));
}

export async function wrapWithPassword(raw, password, iter = PBKDF2_ITER) {
  const salt = randomBytes(16);
  const secret = await passwordSecret(password, salt, iter);
  return { kind: 'password', salt: b64(salt), iter, ...(await wrapRaw(raw, secret, salt, 'mountney-password-v1')), at: new Date().toISOString() };
}

export async function unwrapWithPassword(wraps, password) {
  for (const w of wraps.filter((x) => x.kind === 'password')) {
    try {
      const salt = unb64(w.salt);
      return await unwrapRaw(w, await passwordSecret(password, salt, w.iter ?? PBKDF2_ITER), salt, 'mountney-password-v1');
    } catch { /* 下一個 */ }
  }
  return null;
}

/** 換掉密碼那一份（其他解鎖方式保留） */
export async function replacePasswordWrap(wraps, raw, password, iter) {
  return [...wraps.filter((w) => w.kind !== 'password'), await wrapWithPassword(raw, password, iter)];
}

export async function wrapWithPrf(raw, prfOutput, credId, label) {
  const salt = randomBytes(16);
  return { kind: 'prf', cred: credId, salt: b64(salt), ...(await wrapRaw(raw, new Uint8Array(prfOutput), salt, 'mountney-prf-v1')), label, at: new Date().toISOString() };
}

export async function unwrapWithPrf(wraps, prfOutput, credId) {
  for (const w of wraps.filter((x) => x.kind === 'prf' && (!credId || x.cred === credId))) {
    try { return await unwrapRaw(w, new Uint8Array(prfOutput), unb64(w.salt), 'mountney-prf-v1'); } catch { /* 下一個 */ }
  }
  return null;
}

// ---------------------------------------------------------------------
// 哪些欄位加密、加密後原欄位放什麼（佔位值要通過資料庫的檢查，也要跟 e2ee_guard 的規則一致）

const rnd = (n, set) => Array.from(randomBytes(n), (b) => set[b % set.length]).join('');
export const placeholderName = () => `~${rnd(10, 'abcdefghijklmnopqrstuvwxyz0123456789')}`;
export const placeholderSymbol = () => `Z${rnd(10, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')}`;

const keep = (v, ph) => (v === null || v === undefined ? v : ph);
const P = {
  zero: (v) => keep(v, 0), one: (v) => keep(v, 1), nul: () => null, empty: () => '',
  name: () => placeholderName(), symbol: () => placeholderSymbol(), obj: () => ({}), arr: () => [],
};

/** 每張表：加密的欄位 → 佔位值 */
export const SECRET_FIELDS = {
  profiles: { settings: P.obj },
  accounts: { name: P.name, opening_balance: P.zero, card_keys: P.arr },
  categories: { name: P.name },
  transactions: { amount: P.zero, fx_rate: P.one, to_amount: P.zero, to_fx_rate: P.one, note: P.empty, counterparty: P.nul, orig_currency: P.nul, orig_amount: P.nul },
  templates: { name: P.name, amount: P.zero, note: P.empty },
  recurring_rules: { name: P.name, amount: P.zero, note: P.empty, split: P.nul },
  subscriptions: { name: P.name, amount: P.zero, note: P.empty },
  stock_trades: { symbol: P.symbol, name: P.nul, shares: P.one, price: P.zero, fee: P.zero, tax: P.zero, settle_amount: P.nul, order_no: P.nul, note: P.empty },
  dividends: { symbol: P.symbol, gross: P.zero, withholding: P.zero, nhi_premium: P.zero, note: P.empty },
  manual_prices: { symbol: P.symbol, close: P.zero },
  pending_items: { payload: P.obj },
};

export const rowKey = (table, row) => (table === 'profiles' ? row.user_id : row.id);
export const aadOf = (table, key) => `${table}:${key}`;
