// 待確認補猜帳戶和分類（加密帳號伺服器看不到內容時用）。資料都是假的。
import { describe, expect, test } from 'bun:test';
import { guessInbox } from '../src/lib/inboxGuess.js';

const data = {
  accounts: [{ id: 'card', name: '信用卡', card_keys: ['1234'] }, { id: 'cash', name: '現金', card_keys: [] }],
  categories: [{ id: 'food', name: '飲食', kind: 'expense' }, { id: 'drink', name: '飲料', kind: 'expense' }, { id: 'pay', name: '薪水', kind: 'income' }],
  transactions: [
    { id: 't1', type: 'expense', category_id: 'drink', note: '星巴克', occurred_at: '2026-11-01T02:00:00Z', amount: 150, account_id: 'card' },
    { id: 't2', type: 'expense', category_id: 'food', note: '全家', occurred_at: '2026-12-09T03:00:00Z', amount: 89, account_id: 'card' },
  ],
  settings: { bankCatMap: { 超市: 'food' }, defaultAccountId: 'cash' },
};

describe('補猜', () => {
  test('刷卡：末四碼對帳戶、同店家對分類', () => {
    const p = guessInbox({ id: 'p', source: 'card', payload: { last4: '1234', merchant: '星巴克', amount: 120, at: '2026-12-10T02:00:00Z' } }, data);
    expect(p.payload).toMatchObject({ account_id: 'card', category_id: 'drink', maybe_dup: false });
  });
  test('刷卡：店家沒記過就用銀行類別', () => {
    expect(guessInbox({ id: 'p', source: 'card', payload: { merchant: '新店家', bank_category: '超市', amount: 1 } }, data).payload.category_id).toBe('food');
  });
  test('刷卡：同天同金額同帳戶標可能重複', () => {
    expect(guessInbox({ id: 'p', source: 'card', payload: { last4: '1234', merchant: '全家', amount: 89, at: '2026-12-09T05:00:00Z' } }, data).payload.maybe_dup).toBe(true);
  });
  test('伺服器已經猜好的不改', () => {
    expect(guessInbox({ id: 'p', source: 'card', payload: { account_id: 'cash', category_id: 'food', last4: '1234', merchant: '星巴克' } }, data).payload)
      .toMatchObject({ account_id: 'cash', category_id: 'food' });
  });
  test('捷徑：分類名稱、預設帳戶', () => {
    expect(guessInbox({ id: 'p', source: 'shortcut', payload: { type: 'income', category: '薪水', amount: 1 } }, data).payload)
      .toMatchObject({ category_id: 'pay', account_id: 'cash' });
  });
  test('其他來源原樣', () => {
    const p = { id: 'p', source: 'recurring', payload: {} };
    expect(guessInbox(p, data)).toBe(p);
  });
});
