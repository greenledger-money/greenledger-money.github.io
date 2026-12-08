// 查帳機器人送來的成交怎麼變成表單
import { test, expect } from 'bun:test';
test('查帳機器人的成交 → 記一筆成交的表單', async () => {
  const { botTradeForm } = await import('../src/lib/stocks.js');
  const f = botTradeForm({ market: 'TW', symbol: '00830', name: '國泰費城半導體', side: 'buy', trade_date: '2026-10-19', shares: 2, price: 82.08, fee: 1, points: 165,
    brokerage_account_id: 'brk', settlement_account_id: 'set', order_no: '20261019-p016B' }, 'p1', { twSettleDays: 2 });
  expect(f).toMatchObject({ market: 'TW', symbol: '00830', kind: 'etf', currency: 'TWD', settle_date: '2026-10-21', shares: 2, fee: 1, tax: 0, pending_item_id: 'p1', order_no: '20261019-p016B' });
  const u = botTradeForm({ market: 'US', symbol: 'qqqm', side: 'buy', trade_date: '2026-10-05', settle_date: '2026-10-06', shares: 0.97194, price: 308.66, fee: 0.1, settle_amount: 9527 }, 'p2');
  expect(u).toMatchObject({ symbol: 'QQQM', currency: 'USD', settle_date: '2026-10-06', settle_amount: 9527, kind: 'stock' });
});

test('今日漲跌：跟前一個有股價的日子比', async () => {
  const { dayChange, makePriceBook } = await import('../src/lib/stocks.js');
  const pb = makePriceBook([
    { market: 'TW', symbol: '2330', price_date: '2026-12-04', close: 1000 },
    { market: 'TW', symbol: '2330', price_date: '2026-12-07', close: 1050 },
  ]);
  const row = { market: 'TW', symbol: '2330', price: 1050, priceDate: '2026-12-07', priceSource: 'auto', shares: 10, rate: 1 };
  expect(dayChange(row, pb)).toEqual({ prev: 1000, change: 50, pct: 0.05, valueTwd: 500 }); // 週一跟上週五比
  expect(dayChange({ ...row, priceDate: '2026-12-04', price: 1000 }, pb)).toBe(null); // 前面沒有股價
  expect(dayChange({ ...row, priceSource: 'cost' }, pb)).toBe(null);
});

test('固定收支分帳：自己出多少', async () => {
  const { splitMine } = await import('../src/lib/recurring.js');
  expect(splitMine(390, { mode: 'equal', people: 4 })).toBe(97.5);
  expect(splitMine(12000, { mode: 'fixed', mine: 6000 })).toBe(6000);
  expect(splitMine(500, { mode: 'fixed', mine: 800 })).toBe(500);   // 不會超過總額
  expect(splitMine(500, null)).toBe(500);
});

test('平攤：拆到之後每個月，金額補尾差，月底自動調整', async () => {
  const { expandSpread } = await import('../src/lib/ledger.js');
  const local = (y, m, d) => new Date(y, m - 1, d, 12, 0).toISOString();
  const t = { id: 'hair', type: 'expense', amount: 1000, fx_rate: 1, occurred_at: local(2026, 1, 31), spread_months: 3 };
  const parts = expandSpread([t, { id: 'x', type: 'expense', amount: 50, occurred_at: local(2026, 2, 1) }]);
  expect(parts.length).toBe(4);
  const hair = parts.filter((p) => p.spread_of === t);
  expect(hair.map((p) => p.amount)).toEqual([333.33, 333.33, 333.34]);
  expect(hair.map((p) => { const d = new Date(p.occurred_at); return `${d.getMonth() + 1}/${d.getDate()}`; })).toEqual(['1/31', '2/28', '3/31']);
  expect(hair.map((p) => p.spread_part)).toEqual([1, 2, 3]);
  expect(parts.find((p) => p.id === 'x').spread_of).toBe(undefined);
  expect(expandSpread([{ ...t, type: 'transfer' }]).length).toBe(1); // 轉帳不平攤
});

test('訂閱：到期日、每月換算、快到期提醒、停訂', async () => {
  const { prepaidEnd, subscriptionStatus, expiringSoon } = await import('../src/lib/subscriptions.js');
  expect(prepaidEnd('2026-12-08', 5)).toBe('2027-05-07');
  expect(prepaidEnd('2026-01-31', 1)).toBe('2026-02-27');
  const pre = { billing: 'prepaid', amount: 900, period_months: 3, start_date: '2026-10-01', end_date: '2026-12-31' };
  expect(subscriptionStatus(pre, null, '2026-12-28')).toMatchObject({ active: true, monthly: 300, due: '2026-12-31', daysLeft: 3 });
  expect(subscriptionStatus(pre, null, '2027-01-01').active).toBe(false);
  expect(expiringSoon([pre], '2026-12-24').length).toBe(1);
  expect(expiringSoon([pre], '2026-12-20').length).toBe(0);
  const rule = { active: true, amount: 390, start_date: '2026-11-05', interval_unit: 'month', interval_count: 1, next_index: 2, end_date: null };
  const mon = { billing: 'monthly', amount: 390, recurring_id: 'r', end_date: null };
  expect(subscriptionStatus(mon, rule, '2026-12-08')).toMatchObject({ active: true, monthly: 390, due: '2027-01-05' });
  expect(subscriptionStatus({ ...mon, end_date: '2026-12-01' }, { ...rule, end_date: '2026-12-01' }, '2026-12-08').active).toBe(false);
  expect(subscriptionStatus({ ...mon, end_date: '2026-12-08' }, { ...rule, end_date: '2026-12-08' }, '2026-12-08').active).toBe(false); // 今天停訂
});

test('訂閱續訂：還沒到期就接在後面', async () => {
  const { renewedEnd } = await import('../src/lib/subscriptions.js');
  const sub = { end_date: '2027-05-07' };
  expect(renewedEnd(sub, '2026-12-08', 5)).toBe('2027-10-07');
  expect(renewedEnd(sub, '2027-06-01', 1)).toBe('2027-06-30'); // 過期才續：從付款日算
});

test('固定收支換算每月', async () => {
  const { monthlyOf, subscriptionStatus } = await import('../src/lib/subscriptions.js');
  expect(monthlyOf({ amount: 1200, interval_unit: 'year', interval_count: 1 })).toBe(100);
  expect(monthlyOf({ amount: 300, interval_unit: 'month', interval_count: 3 })).toBe(100);
  expect(monthlyOf({ amount: 390, interval_unit: 'month', interval_count: 1 })).toBe(390);
  const rule = { active: true, amount: 1200, start_date: '2026-03-01', interval_unit: 'year', interval_count: 1, next_index: 1, end_date: null };
  expect(subscriptionStatus({ billing: 'monthly', amount: 999 }, rule, '2026-12-08')).toMatchObject({ active: true, monthly: 100, due: '2027-03-01' });
});

test('固定收支改日期：不補過去、接在已確認之後', async () => {
  const { rescheduleIndex, occurrenceDate } = await import('../src/lib/recurring.js');
  const rule = (start) => ({ start_date: start, interval_unit: 'month', interval_count: 1 });
  // 泡泡：起始日改成 12/16 → 第一次就是 12/16
  expect(occurrenceDate(rule('2026-12-16'), rescheduleIndex(rule('2026-12-16'), [], '2026-12-08'))).toBe('2026-12-16');
  // Yt：起始日改回 11/26 → 不補 11/26，下次 12/26
  expect(occurrenceDate(rule('2026-11-26'), rescheduleIndex(rule('2026-11-26'), [], '2026-12-08'))).toBe('2026-12-26');
  // 已經確認過 1/26 → 從 2/26 開始
  expect(occurrenceDate(rule('2026-11-26'), rescheduleIndex(rule('2026-11-26'), ['2027-01-26'], '2026-12-08'))).toBe('2027-02-26');
  // 今天剛好是扣款日 → 包含今天
  expect(occurrenceDate(rule('2026-11-08'), rescheduleIndex(rule('2026-11-08'), [], '2026-12-08'))).toBe('2026-12-08');
});

test('訂閱有分帳：每月只算自己出的', async () => {
  const { monthlyOf } = await import('../src/lib/subscriptions.js');
  expect(monthlyOf({ amount: 630, interval_unit: 'month', interval_count: 1, split: { mode: 'fixed', mine: 285 } })).toBe(285);
  expect(monthlyOf({ amount: 1200, interval_unit: 'year', interval_count: 1, split: { mode: 'equal', people: 4 } })).toBe(25);
});
