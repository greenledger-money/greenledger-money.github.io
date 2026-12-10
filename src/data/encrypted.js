// 加密帳號的後端：包在 Supabase（或試用）後端外面。
// 寫入時把敏感欄位打包加密成 enc、原欄位換成佔位值；讀出時解開還原。頁面和統計完全不知道有加密。
// 沒有 enc 的列（還沒轉換的舊資料、伺服器產生的待確認）原樣傳過去。

import { SECRET_FIELDS, aadOf, decryptJSON, encryptJSON, rowKey } from '../lib/e2ee.js';
import { clearDeviceKey } from './deviceKey.js';

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));
const uuid = () => crypto.randomUUID();

export function createEncryptedBackend(inner, { key, userId, onSymbols }) {
  /** 每列解開後的秘密欄位：table → key → { 欄位: 值 }；部分更新時要用完整的內容重新加密 */
  const cache = new Map();
  const memo = (table) => { if (!cache.has(table)) cache.set(table, new Map()); return cache.get(table); };

  const fieldsOf = (table) => SECRET_FIELDS[table];

  async function decryptRow(table, row) {
    const f = fieldsOf(table);
    if (!f || !row) return row;
    const k = rowKey(table, row);
    if (!row.enc) { memo(table).set(k, pick(row, Object.keys(f))); return row; }
    const secret = await decryptJSON(key, row.enc, aadOf(table, k));
    memo(table).set(k, secret);
    const { enc, ...rest } = row;
    return { ...rest, ...secret };
  }
  const decryptRows = (table, rows) => Promise.all((rows ?? []).map((r) => decryptRow(table, r)));

  /** 完整的一列 → 要寫進資料庫的樣子（有 enc、原欄位是佔位值） */
  async function encryptRow(table, row) {
    const f = fieldsOf(table);
    if (!f) return row;
    // pending_items：伺服器產生的（刷卡、捷徑）不加密；app 自己產生的（固定收支）才加密
    if (table === 'pending_items' && row.source && row.source !== 'recurring') return row;
    const out = { ...row };
    if (table === 'profiles') out.user_id ??= userId;
    else out.id ??= uuid();
    const k = rowKey(table, out);
    const secret = pick(row, Object.keys(f));
    for (const [col, ph] of Object.entries(f)) if (col in out) out[col] = ph(out[col]);
    out.enc = await encryptJSON(key, secret, aadOf(table, k));
    memo(table).set(k, secret);
    return out;
  }

  /** 部分更新：跟快取裡的完整秘密合併後重新加密 */
  async function encryptPatch(table, id, patch) {
    const f = fieldsOf(table);
    if (!f) return patch;
    const cols = Object.keys(patch).filter((c) => c in f);
    if (!cols.length) return patch;
    let base = memo(table).get(id);
    if (!base && inner.getRow) {
      const row = await inner.getRow(table, id);
      if (row?.enc) base = await decryptJSON(key, row.enc, aadOf(table, id));
      else if (row) base = pick(row, Object.keys(f));
    }
    if (!base) throw new Error('找不到這筆資料的加密內容，請重新整理');
    const secret = { ...base, ...pick(patch, cols) };
    const out = { ...patch };
    for (const c of cols) out[c] = f[c](patch[c]);
    out.enc = await encryptJSON(key, secret, aadOf(table, id));
    memo(table).set(id, secret);
    return out;
  }

  return {
    ...inner,
    encrypted: true,

    /** 登出時讓這台忘記鑰匙，下次登入要再解鎖 */
    async signOut(...a) {
      await clearDeviceKey(userId);
      return inner.signOut(...a);
    },

    async loadAll() {
      const t = await inner.loadAll();
      const out = {};
      for (const [table, rows] of Object.entries(t)) out[table] = await decryptRows(table, rows);
      return out;
    },

    async insert(table, rows, opts) {
      if (onSymbols && (table === 'stock_trades' || table === 'dividends' || table === 'manual_prices')) {
        const items = rows.filter((r) => r.symbol).map((r) => ({ market: r.market, symbol: r.symbol, since: r.trade_date ?? r.pay_date ?? r.price_date ?? null }));
        if (items.length) await onSymbols(items).catch(() => {});
      }
      const enc = await Promise.all(rows.map((r) => encryptRow(table, r)));
      return decryptRows(table, await inner.insert(table, enc, opts));
    },

    async update(table, id, patch) {
      return decryptRow(table, await inner.update(table, id, await encryptPatch(table, id, patch)));
    },

    async updateMany(table, ids, patch) {
      const f = fieldsOf(table);
      if (f && Object.keys(patch).some((c) => c in f)) {
        const out = [];
        for (const id of ids) out.push(await this.update(table, id, patch));
        return out;
      }
      return decryptRows(table, await inner.updateMany(table, ids, patch));
    },

    /** 把還沒加密的舊資料整列加密寫回去；onProgress(done, total) */
    async encryptLegacy(tables, onProgress) {
      const jobs = [];
      for (const [table, rows] of Object.entries(tables)) {
        if (!fieldsOf(table)) continue;
        for (const r of rows ?? []) {
          if (r.enc) continue;
          if (table === 'pending_items' && (r.source !== 'recurring' || r.status !== 'pending')) continue;
          if (table === 'profiles' && (!r.settings || !Object.keys(r.settings).length)) continue;
          jobs.push([table, r]);
        }
      }
      if (onSymbols) {
        const items = ['stock_trades', 'dividends', 'manual_prices'].flatMap((t) => (tables[t] ?? []).filter((r) => r.symbol && !r.enc)
          .map((r) => ({ market: r.market, symbol: r.symbol, since: r.trade_date ?? r.pay_date ?? r.price_date ?? null })));
        for (let i = 0; i < items.length; i += 300) await onSymbols(items.slice(i, i + 300)).catch(() => {});
      }
      let done = 0;
      onProgress?.(0, jobs.length);
      const byTable = new Map();
      for (const [table, r] of jobs) { if (!byTable.has(table)) byTable.set(table, []); byTable.get(table).push(r); }
      // 父列先寫（分類的 parent、交易的 parent_id 都只是 id，不影響），順序照 TABLES 就好
      for (const [table, rows] of byTable) {
        for (let i = 0; i < rows.length; i += 200) {
          const chunk = await Promise.all(rows.slice(i, i + 200).map((r) => encryptRow(table, r)));
          await inner.insert(table, chunk, { onConflict: table === 'profiles' ? 'user_id' : 'id' });
          done += chunk.length;
          onProgress?.(done, jobs.length);
        }
      }
      return jobs.length;
    },

    // 測試用
    _encryptRow: encryptRow,
    _decryptRow: decryptRow,
  };
}
