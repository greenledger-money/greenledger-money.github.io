// 從 Money+ 匯入。
// Money+ 匯出（CSV 或 Excel）：最上面是「匯出統計」，接著「紀錄明細」，表頭是
// 日期、類別、金額、類型、帳戶、成員、貨幣、帳本、備註、轉入帳戶。
// 日期有時間（2026-12-05 15:17:08）；金額都是正數，類型是 支出／收入／轉帳；轉帳一列就是一筆（帳戶 → 轉入帳戶）。

import { num } from './money.js';
import { normDate, summarizeItems } from './cwimport.js';

const NEED = ['日期', '類別', '金額', '類型', '帳戶'];

/** 這份表格是不是 Money+ 匯出的：找得到 Money+ 的表頭列就是 */
export function findMoneyPlusHeader(rows) {
  return rows.findIndex((r) => {
    const h = r.map((x) => String(x ?? '').trim());
    return NEED.every((n) => h.includes(n)) && h.includes('轉入帳戶');
  });
}

/** 'YYYY-MM-DD HH:mm:ss'（當地時間）→ ISO；沒有時間就 null（照 00:00） */
function localIso(text) {
  const m = String(text ?? '').trim().match(/^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function analyzeMoneyPlus(rows) {
  const hi = findMoneyPlusHeader(rows);
  if (hi < 0) throw new Error('這不像 Money+ 匯出的檔案（找不到「日期、類別、金額、類型、帳戶、轉入帳戶」這列表頭）');
  const header = rows[hi].map((x) => String(x ?? '').trim());
  const col = (name) => header.indexOf(name);
  const c = { date: col('日期'), cat: col('類別'), amount: col('金額'), type: col('類型'), account: col('帳戶'), cur: col('貨幣'), book: col('帳本'), note: col('備註'), to: col('轉入帳戶') };
  const get = (r, k) => (c[k] >= 0 ? String(r[c[k]] ?? '').trim() : '');

  const items = [];
  const records = [];
  const warnings = [];
  const books = new Set();
  let transfers = 0;
  rows.slice(hi + 1).forEach((r, i) => {
    const line = hi + i + 2;
    if (!r.some((x) => String(x ?? '').trim())) return; // 空白列
    const date = normDate(get(r, 'date'));
    if (!date) { warnings.push(`第 ${line} 行：日期看不懂（${get(r, 'date')}）`); return; }
    const amount = Math.abs(num(get(r, 'amount')));
    if (!(amount > 0)) { warnings.push(`第 ${line} 行：金額是 0 或看不懂，略過`); return; }
    const typeText = get(r, 'type');
    const currency = (get(r, 'cur') || 'TWD').toUpperCase();
    const at = localIso(get(r, 'date'));
    const note = get(r, 'note');
    if (get(r, 'book')) books.add(get(r, 'book'));
    records.push({ date });
    if (/轉帳/.test(typeText)) {
      const from = get(r, 'account'); const to = get(r, 'to');
      if (!from || !to) { warnings.push(`第 ${line} 行：轉帳少了轉出或轉入帳戶，略過`); return; }
      items.push({ type: 'transfer', date, at, currency, from, to, amount, toAmount: amount, fee: 0, feeAccount: from, note, lines: [line] });
      transfers++;
      return;
    }
    const type = /收入/.test(typeText) ? 'income' : /支出/.test(typeText) ? 'expense' : null;
    if (!type) { warnings.push(`第 ${line} 行：類型看不懂（${typeText}），略過`); return; }
    const account = get(r, 'account');
    if (!account) { warnings.push(`第 ${line} 行：沒有帳戶，略過`); return; }
    items.push({ type, date, at, currency, account, main: get(r, 'cat') || '未分類', sub: '', amount, note, lines: [line] });
  });
  if (!items.length) throw new Error('檔案裡沒有可以匯入的紀錄');
  if (books.size > 1) warnings.unshift(`這份檔案有 ${books.size} 個帳本（${[...books].join('、')}），會全部匯進來`);
  return { ...summarizeItems({ items, records, transfers, warnings }), format: 'moneyplus' };
}
