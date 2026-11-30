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
