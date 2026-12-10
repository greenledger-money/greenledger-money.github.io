// 資料加密：加解密、哪些欄位加密。只用 WebCrypto，瀏覽器和 Bun 都能跑。
//
// 做法：
//   - 每個人一把鑰匙（AES-256-GCM，登入後跟伺服器的 e2ee_key() 拿），敏感欄位打包成 JSON 加密，存在每列的 enc 欄位。
//   - 加密時把「表名:id」當附加資料（AAD），伺服器把 A 列的 enc 搬到 B 列會解不開。

const te = new TextEncoder();
const td = new TextDecoder();
export const ENC_PREFIX = 'v1.';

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
  accounts: { name: P.name, opening_balance: P.zero, card_keys: P.arr, icon: P.nul },
  categories: { name: P.name, icon: P.nul },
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
