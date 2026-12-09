// 退款、例外開關、應收款命名、本機模式的規則。資料都是假的。
import { describe, expect, test } from 'bun:test';
import { statView, refundedOf, summarize, categoryBreakdown, computeBalances } from '../src/lib/ledger.js';
import { buildTree } from '../src/lib/categories.js';
import { missingSystemRows, defaultAccountRows } from '../src/lib/defaults.js';
import { planDelete } from '../src/data/relations.js';

const cats = [
  { id: 'food', name: '飲食', kind: 'expense', parent_id: null },
  { id: 'shop', name: '購物', kind: 'expense', parent_id: null },
  { id: 'pay', name: '薪水', kind: 'income', parent_id: null },
];
const accounts = [
  { id: 'card', name: '信用卡', type: 'credit_card', currency: 'TWD', opening_balance: 0 },
  { id: 'cash', name: '現金', type: 'cash', currency: 'TWD', opening_balance: 1000 },
];
const accById = new Map(accounts.map((a) => [a.id, a]));
const tree = buildTree(cats);
const at = (s) => new Date(s).toISOString();
const range = { from: new Date('2026-12-01T00:00:00'), to: new Date('2027-01-01T00:00:00') };

const buy = { id: 'b1', type: 'expense', account_id: 'card', amount: 1000, fx_rate: 1, category_id: 'shop', occurred_at: at('2026-12-02T10:00:00'), is_exception: true };
const lunch = { id: 'l1', type: 'expense', account_id: 'cash', amount: 120, fx_rate: 1, category_id: 'food', occurred_at: at('2026-12-03T12:00:00'), is_exception: false };
const salary = { id: 's1', type: 'income', account_id: 'cash', amount: 30000, fx_rate: 1, category_id: 'pay', occurred_at: at('2026-12-05T09:00:00'), is_exception: false };
const refund = { id: 'r1', type: 'income', account_id: 'card', amount: 300, fx_rate: 1, category_id: 'shop', refund_of: 'b1', occurred_at: at('2026-12-06T09:00:00'), is_exception: false };
const txns = [buy, lunch, salary, refund];

describe('退款', () => {
  test('統計時變成原分類的負支出，收入不會變多', () => {
    const s = summarize(statView(txns), accById, { ...range });
    expect(s.income).toBe(30000);
    expect(s.expense).toBe(820);
  });
  test('分類報表：購物扣掉退款', () => {
    const rows = categoryBreakdown({ txns: statView(txns), tree, accById, kind: 'expense', ...range });
    expect(rows.find((r) => r.id === 'shop').total).toBe(700);
  });
  test('退款跟著原支出算例外', () => {
    const v = statView(txns).find((t) => t.id === 'r1');
    expect(v.is_exception).toBe(true);
    const s = summarize(statView(txns), accById, { ...range, includeExceptions: false });
    expect(s.expense).toBe(120);
  });
  test('餘額：退回的帳戶加回去', () => {
    const bal = computeBalances(accounts, txns, null);
    expect(bal.get('card')).toBe(-700);
  });
  test('已退金額（含退到別的外幣帳戶）', () => {
    const usd = { id: 'r2', type: 'income', account_id: 'x', amount: 10, fx_rate: 32, refund_of: 'b1' };
    expect(refundedOf(buy, [refund, usd])).toBe(620);
  });
  test('刪原支出時退款一起刪', () => {
    const plan = planDelete({ transactions: txns, dividends: [], stock_trades: [] }, 'transactions', ['b1']);
    expect([...plan.remove.transactions].sort()).toEqual(['b1', 'r1']);
  });
});

describe('例外開關', () => {
  test('關掉例外：統計全部當一般收支', () => {
    const v = statView(txns, { useExceptions: false });
    expect(v.some((t) => t.is_exception)).toBe(false);
    const s = summarize(v, accById, { ...range, includeExceptions: false });
    expect(s.expense).toBe(820);
  });
  test('原始資料不會被改掉', () => {
    statView(txns, { useExceptions: false });
    expect(buy.is_exception).toBe(true);
  });
});

describe('應收款', () => {
  test('新帳號的系統帳戶叫「應收款」', () => {
    expect(defaultAccountRows().find((a) => a.system_key === 'friends_owe').name).toBe('應收款');
  });
  test('舊的「朋友欠我」帳戶沒有系統標記時，補上標記而不是另外建一個', () => {
    const plan = missingSystemRows([{ id: 'old', name: '朋友欠我', type: 'friends_owe' }], []);
    expect(plan.updateAccounts).toEqual([{ id: 'old', patch: { system_key: 'friends_owe' } }]);
    expect(plan.insertAccounts).toHaveLength(0);
  });
});
