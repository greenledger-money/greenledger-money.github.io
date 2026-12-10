// 端對端加密：加解密、包鑰匙、復原碼、加密後端的包裝層。資料都是假的。
import { describe, expect, test } from 'bun:test';
import {
  decryptJSON, encryptJSON, importDataKey, makeKeyCheck, newDataKeyRaw, newRecoveryCode, normalizeRecoveryCode,
  unwrapWithPrf, unwrapWithRecovery, verifyKeyCheck, wrapWithPrf, wrapWithRecovery,
} from '../src/lib/e2ee.js';
import { createEncryptedBackend } from '../src/data/encrypted.js';

const key = async () => importDataKey(newDataKeyRaw());

describe('加解密', () => {
  test('來回一樣；換一列的 AAD 解不開', async () => {
    const k = await key();
    const enc = await encryptJSON(k, { amount: 120, note: '午餐' }, 'transactions:a');
    expect(enc.startsWith('v1.')).toBe(true);
    expect(enc).not.toContain('午餐');
    expect(await decryptJSON(k, enc, 'transactions:a')).toEqual({ amount: 120, note: '午餐' });
    await expect(decryptJSON(k, enc, 'transactions:b')).rejects.toThrow();
  });
  test('別人的鑰匙解不開', async () => {
    const enc = await encryptJSON(await key(), { a: 1 }, 'x');
    await expect(decryptJSON(await key(), enc, 'x')).rejects.toThrow();
  });
  test('key_check', async () => {
    const k = await key();
    const c = await makeKeyCheck(k, 'u1');
    expect(await verifyKeyCheck(k, 'u1', c)).toBe(true);
    expect(await verifyKeyCheck(await key(), 'u1', c)).toBe(false);
    expect(await verifyKeyCheck(k, 'u2', c)).toBe(false);
  });
});

describe('復原碼與 Face ID 包鑰匙', () => {
  test('復原碼格式', () => {
    const c = newRecoveryCode();
    expect(c).toMatch(/^([A-HJ-NP-Z2-9]{4}-){5}[A-HJ-NP-Z2-9]{4}$/);
    expect(normalizeRecoveryCode(c.toLowerCase().replace(/-/g, ' '))).toBe(c);
    expect(normalizeRecoveryCode('ABCD')).toBe(null);
  });
  test('復原碼解得開、打錯解不開', async () => {
    const raw = newDataKeyRaw();
    const code = newRecoveryCode();
    const w = await wrapWithRecovery(raw, code);
    expect([...(await unwrapWithRecovery([w], code.toLowerCase()))]).toEqual([...raw]);
    const wrong = code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A');
    expect(await unwrapWithRecovery([w], wrong)).toBe(null);
  });
  test('登入密碼：對的解得開、錯的不行、換密碼只換那一份', async () => {
    const { wrapWithPassword, unwrapWithPassword, replacePasswordWrap } = await import('../src/lib/e2ee.js');
    const raw = newDataKeyRaw();
    const code = newRecoveryCode();
    let wraps = [await wrapWithPassword(raw, 'hunter22pw', 1000), await wrapWithRecovery(raw, code)];
    expect([...(await unwrapWithPassword(wraps, 'hunter22pw'))]).toEqual([...raw]);
    expect(await unwrapWithPassword(wraps, 'hunter22PW')).toBe(null);
    wraps = await replacePasswordWrap(wraps, raw, 'new-pass-99', 1000);
    expect(wraps.filter((w) => w.kind === 'password').length).toBe(1);
    expect(await unwrapWithPassword(wraps, 'hunter22pw')).toBe(null);
    expect([...(await unwrapWithPassword(wraps, 'new-pass-99'))]).toEqual([...raw]);
    expect([...(await unwrapWithRecovery(wraps, code))]).toEqual([...raw]);
  });
  test('PRF：同一把 passkey 的輸出解得開，別把的不行', async () => {
    const raw = newDataKeyRaw();
    const prf = crypto.getRandomValues(new Uint8Array(32));
    const w = await wrapWithPrf(raw, prf, 'cred-1', 'iPhone');
    expect([...(await unwrapWithPrf([w], prf, 'cred-1'))]).toEqual([...raw]);
    expect(await unwrapWithPrf([w], crypto.getRandomValues(new Uint8Array(32)), 'cred-1')).toBe(null);
    expect(await unwrapWithPrf([w], prf, 'cred-2')).toBe(null);
  });
});

// 假的後端：存什麼回什麼，順便檢查寫進去的列沒有明文
function fakeInner() {
  const db = {};
  const T = (t) => (db[t] ??= new Map());
  return {
    db,
    async loadAll() { return Object.fromEntries(Object.keys(db).map((t) => [t, [...T(t).values()]])); },
    async insert(t, rows) { return rows.map((r) => { const id = t === 'profiles' ? r.user_id : r.id; const v = { ...(T(t).get(id) ?? {}), ...r }; T(t).set(id, v); return { ...v }; }); },
    async update(t, id, patch) { const v = { ...T(t).get(id), ...patch }; T(t).set(id, v); return { ...v }; },
    async updateMany(t, ids, patch) { return ids.map((id) => { const v = { ...T(t).get(id), ...patch }; T(t).set(id, v); return { ...v }; }); },
    async remove(t, ids) { ids.forEach((id) => T(t).delete(id)); },
  };
}

describe('加密後端', () => {
  test('寫進去的是佔位值＋enc，讀回來是原本的', async () => {
    const inner = fakeInner();
    const be = createEncryptedBackend(inner, { key: await key(), userId: 'u1' });
    const [acc] = await be.insert('accounts', [{ name: '玉山', type: 'bank', currency: 'TWD', opening_balance: 5000, card_keys: ['1234'] }]);
    expect(acc).toMatchObject({ name: '玉山', opening_balance: 5000, card_keys: ['1234'] });
    const stored = inner.db.accounts.get(acc.id);
    expect(stored.name).toMatch(/^~[0-9a-z]{10}$/);
    expect(stored.opening_balance).toBe(0);
    expect(stored.card_keys).toEqual([]);
    expect(JSON.stringify(stored)).not.toContain('玉山');

    const [t] = await be.insert('transactions', [{ type: 'expense', account_id: acc.id, category_id: 'c', amount: 120, fx_rate: 1, to_amount: null, to_fx_rate: null, note: '拉麵', counterparty: '一蘭', occurred_at: '2026-12-01T04:00:00Z' }]);
    const st = inner.db.transactions.get(t.id);
    expect(st).toMatchObject({ amount: 0, fx_rate: 1, to_amount: null, to_fx_rate: null, note: '', counterparty: null, type: 'expense', occurred_at: '2026-12-01T04:00:00Z' });
    expect(JSON.stringify(st)).not.toMatch(/拉麵|一蘭|120/);

  });

  test('部分更新會保留沒改到的秘密欄位', async () => {
    const k = await key();
    const inner = fakeInner();
    const be = createEncryptedBackend(inner, { key: k, userId: 'u1' });
    const [t] = await be.insert('transactions', [{ type: 'expense', account_id: 'a', category_id: 'c', amount: 120, fx_rate: 1, note: '拉麵', counterparty: '一蘭' }]);
    const u = await be.update('transactions', t.id, { amount: 150 });
    expect(u).toMatchObject({ amount: 150, note: '拉麵', counterparty: '一蘭' });
    const ex = await be.updateMany('transactions', [t.id], { is_exception: true });
    expect(ex[0]).toMatchObject({ amount: 150, note: '拉麵', is_exception: true });
    // 另一個 session 讀全部
    const fresh = createEncryptedBackend(inner, { key: k, userId: 'u1' });
    const all = await fresh.loadAll();
    expect(all.transactions[0]).toMatchObject({ amount: 150, note: '拉麵', counterparty: '一蘭', is_exception: true });
    expect(all.transactions[0].enc).toBeUndefined();
  });

  test('設定、股票、伺服器產生的待確認', async () => {
    const inner = fakeInner();
    const be = createEncryptedBackend(inner, { key: await key(), userId: 'u1' });
    const [p] = await be.insert('profiles', [{ settings: { theme: 'girly', bankCatMap: { 星巴克: 'x' } } }], { onConflict: 'user_id' });
    expect(p.settings.bankCatMap.星巴克).toBe('x');
    expect(inner.db.profiles.get('u1').settings).toEqual({});
    const [s] = await be.insert('stock_trades', [{ market: 'TW', symbol: '2330', side: 'buy', shares: 10, price: 1000, fee: 20, tax: 0, order_no: 'A1' }]);
    expect(inner.db.stock_trades.get(s.id).symbol).toMatch(/^Z[0-9A-Z]{10}$/);
    expect(inner.db.stock_trades.get(s.id).shares).toBe(1);
    expect(s.symbol).toBe('2330');
    const [card] = await be.insert('pending_items', [{ source: 'card', payload: { amount: 9 } }]);
    expect(inner.db.pending_items.get(card.id ?? [...inner.db.pending_items.keys()][0]).payload).toEqual({ amount: 9 });
  });

  test('舊資料轉換：只轉沒有 enc 的', async () => {
    const k = await key();
    const inner = fakeInner();
    inner.db.transactions = new Map([['t1', { id: 't1', type: 'expense', amount: 50, fx_rate: 1, note: '舊', counterparty: null }]]);
    inner.db.pending_items = new Map([['p1', { id: 'p1', source: 'card', payload: { amount: 9 } }]]);
    const be = createEncryptedBackend(inner, { key: k, userId: 'u1' });
    const n = await be.encryptLegacy(await inner.loadAll());
    expect(n).toBe(1);
    expect(inner.db.transactions.get('t1')).toMatchObject({ amount: 0, note: '' });
    expect(inner.db.pending_items.get('p1').enc).toBeUndefined();
    expect((await be.loadAll()).transactions[0]).toMatchObject({ amount: 50, note: '舊' });
    expect(await be.encryptLegacy(await inner.loadAll())).toBe(0);
  });
});
