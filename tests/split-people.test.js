// 分帳幫好幾個人代墊
import { describe, expect, test } from 'bun:test';
import { buildSplit, splitShares } from '../src/lib/ledger.js';

describe('splitShares', () => {
  test('沒填的人平分，零頭給最後一個', () => {
    expect(splitShares(300, [null, null])).toEqual([150, 150]);
    expect(splitShares(100, [null, null, null])).toEqual([33.33, 33.33, 33.34]);
  });
  test('有人自己填金額，其他人分剩下的', () => {
    expect(splitShares(300, [200, null, null])).toEqual([200, 50, 50]);
    expect(splitShares(300, [100, 200])).toEqual([100, 200]);
  });
});

describe('buildSplit 多人', () => {
  const base = { accountId: 'card', total: 460, mine: 160, categoryId: 'food', occurredAt: '2026-12-10T10:00:00Z', note: '晚餐', friendsOweId: 'fo' };
  test('每個人一筆轉進應收款', () => {
    const rows = buildSplit({ ...base, people: [{ name: '小明', amount: 150 }, { name: '小華', amount: 150 }] });
    expect(rows.map((r) => [r.type, r.amount, r.counterparty ?? null])).toEqual([['expense', 160, null], ['transfer', 150, '小明'], ['transfer', 150, '小華']]);
    expect(new Set(rows.map((r) => r.group_id)).size).toBe(1);
  });
  test('加起來不對就擋下', () => {
    expect(() => buildSplit({ ...base, people: [{ name: '小明', amount: 100 }, { name: '小華', amount: 150 }] })).toThrow('加起來');
  });
  test('只有一個人跟以前一樣', () => {
    const rows = buildSplit({ ...base, counterparty: '小明' });
    expect(rows.map((r) => [r.type, r.amount, r.counterparty ?? null])).toEqual([['expense', 160, null], ['transfer', 300, '小明']]);
  });
});
