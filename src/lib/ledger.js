// 帳本計算：餘額、月收支、分類占比、趨勢、淨資產。
// 原則：餘額不存，每次都從「期初餘額＋所有交易」重算 → 改舊帳會自動修正。

import { round2 } from './money.js';
import { localDate, monthKey, monthRange, ymd } from './dates.js';

export const ACCOUNT_TYPES = [
  { value: 'cash', label: '現金' },
  { value: 'bank', label: '銀行' },
  { value: 'credit_card', label: '信用卡' },
  { value: 'e_payment', label: '電子支付/儲值' },
  { value: 'brokerage', label: '證券戶' },
  { value: 'friends_owe', label: '應收款' },
  { value: 'loan', label: '借貸' },
  { value: 'other', label: '其他' },
];
/** 照使用者排的順序排帳戶類別（沒排到的照預設順序接在後面） */
export function orderedTypes(order) {
  const pos = new Map((Array.isArray(order) ? order : []).map((v, i) => [v, i]));
  return ACCOUNT_TYPES.map((t, i) => ({ t, k: pos.has(t.value) ? pos.get(t.value) : 100 + i })).sort((a, b) => a.k - b.k).map((x) => x.t);
}
export const accountTypeLabel = (v) => ACCOUNT_TYPES.find((t) => t.value === v)?.label ?? v;
export const TXN_LABEL = { expense: '支出', income: '收入', transfer: '轉帳' };

export const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

/** 一筆交易對各帳戶的影響（帳戶幣別） */
export function effects(t) {
  if (t.type === 'transfer') return [[t.account_id, -Number(t.amount)], [t.to_account_id, Number(t.to_amount)]];
  if (t.type === 'expense') return [[t.account_id, -Number(t.amount)]];
  return [[t.account_id, Number(t.amount)]];
}

/** 每個帳戶的目前餘額（不含未來日期的交易，例如還沒到交割日的股票款） */
export function computeBalances(accounts, txns, asOf = Date.now()) {
  const bal = new Map(accounts.map((a) => [a.id, Number(a.opening_balance) || 0]));
  for (const t of txns) {
    if (asOf != null && Date.parse(t.occurred_at) > asOf) continue;
    for (const [id, d] of effects(t)) if (bal.has(id)) bal.set(id, bal.get(id) + d);
  }
  for (const [k, v] of bal) bal.set(k, round2(v));
  return bal;
}

/** 換成台幣 */
export const twdOf = (t) => Number(t.amount) * Number(t.fx_rate || 1);

/** 這筆要不要算進收支報表：轉帳不算、可選擇排除「例外」。隱藏帳戶的收支照算（隱藏只是不顯示在列表） */
/** includeExceptions：true 含例外、false 不含、'only' 只看例外 */
export function counts(t, accById, includeExceptions = true) {
  if (t.type === 'transfer') return false;
  const a = accById.get(t.account_id);
  if (!a) return false;
  if (!includeExceptions && t.is_exception) return false;
  if (includeExceptions === 'only' && !t.is_exception) return false;
  return true;
}

const inRange = (t, from, to) => {
  const ms = Date.parse(t.occurred_at);
  return ms >= from.getTime() && ms < to.getTime();
};

export function summarize(txns, accById, { from, to, includeExceptions = true }) {
  let income = 0; let expense = 0;
  for (const t of txns) {
    if (!inRange(t, from, to) || !counts(t, accById, includeExceptions)) continue;
    if (t.type === 'income') income += twdOf(t); else expense += twdOf(t);
  }
  return { income: round2(income), expense: round2(expense), net: round2(income - expense) };
}

/**
 * 分類占比。parentId = null 看第一層；傳某個分類 id 就看它的下一層（點圓餅圖往下鑽）。
 * 直接記在上層（沒選到子分類）的金額，會顯示成「○○（未細分）」。
 */
export function categoryBreakdown({ txns, tree, accById, kind, from, to, includeExceptions = true, parentId = null }) {
  const totals = new Map();
  for (const t of txns) {
    if (t.type !== kind || !inRange(t, from, to) || !counts(t, accById, includeExceptions)) continue;
    const chain = tree.chain(t.category_id);
    let bucket;
    if (!parentId) bucket = chain[0]?.id ?? '__unknown';
    else {
      const i = chain.findIndex((n) => n.id === parentId);
      if (i < 0) continue;
      bucket = chain[i + 1]?.id ?? '__self';
    }
    totals.set(bucket, (totals.get(bucket) || 0) + twdOf(t));
  }
  const rows = [...totals].map(([id, total]) => {
    const node = tree.byId.get(id);
    let name = node?.name ?? '未分類';
    if (id === '__self') name = `${tree.byId.get(parentId)?.name ?? ''}（未細分）`;
    return { id, name, total: round2(total), drillable: !!node && node.children.length > 0 };
  });
  rows.sort((a, b) => b.total - a.total);
  return rows;
}

/** 每月收支（台幣） */
export function monthlyTrend(txns, accById, monthKeys, includeExceptions = true) {
  const map = new Map(monthKeys.map((k) => [k, { month: k, income: 0, expense: 0 }]));
  for (const t of txns) {
    if (!counts(t, accById, includeExceptions)) continue;
    const m = map.get(monthKey(t.occurred_at));
    if (m) m[t.type] += twdOf(t);
  }
  return [...map.values()].map((m) => ({
    month: m.month, income: round2(m.income), expense: round2(m.expense), net: round2(m.income - m.expense),
  }));
}

/**
 * 淨資產：未隱藏帳戶的餘額換成台幣；證券戶用股票市值取代帳上餘額。
 * stockValue: Map(證券戶 id → { twd, native })
 */
export function netWorth({ accounts, balances, fx, stockValue }) {
  let total = 0;
  const missingRate = [];
  const rows = [];
  for (const a of accounts) {
    if (a.hidden) continue;
    let native; let twd;
    if (a.type === 'brokerage') {
      const sv = stockValue?.get(a.id);
      native = sv?.native ?? 0;
      twd = sv?.twd ?? 0;
    } else {
      native = balances.get(a.id) ?? 0;
      const rate = fx.latest(a.currency);
      if (rate == null) { missingRate.push(a); twd = 0; } else twd = native * rate;
    }
    total += twd;
    rows.push({ account: a, native: round2(native), twd: round2(twd) });
  }
  return { total: round2(total), rows, missingRate };
}

/** 每月月底的淨資產（最多到今天） */
/**
 * 每月月底淨資產。證券戶：有股票紀錄之後用市值；第一筆股票紀錄之前（例如只記了今天的期初持股），
 * 用帳上金額（轉進去的錢＝成本）代替，不然以前的月份會像是錢憑空不見。
 * stockStart: Map(證券戶 id → 第一筆股票紀錄日期)
 */
export function netWorthSeries({ accounts, txns, monthKeys, fx, stockValueAt, now = new Date(), includeStocks = true, stockStart = null }) {
  const visible = accounts.filter((a) => !a.hidden);
  const bal = new Map(accounts.map((a) => [a.id, Number(a.opening_balance) || 0]));
  const sorted = [...txns].sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
  let p = 0;
  const out = [];
  for (const key of monthKeys) {
    const end = Math.min(monthRange(key).to.getTime() - 1, now.getTime());
    while (p < sorted.length && Date.parse(sorted[p].occurred_at) <= end) {
      for (const [id, d] of effects(sorted[p])) if (bal.has(id)) bal.set(id, bal.get(id) + d);
      p++;
    }
    const endDay = ymd(new Date(end));
    const stock = stockValueAt && includeStocks ? stockValueAt(endDay) : new Map();
    let total = 0;
    for (const a of visible) {
      if (a.type === 'brokerage') {
        if (!includeStocks) continue;
        const start = stockStart ? stockStart.get(a.id) : '';  // 沒給 stockStart：一律用市值
        if (start != null && endDay >= start) { total += stock.get(a.id)?.twd ?? 0; continue; }
      }
      const rate = fx.rateOn(a.currency, endDay) ?? fx.latest(a.currency) ?? 0;
      total += bal.get(a.id) * rate;
    }
    out.push({ month: key, total: round2(total) });
  }
  return out;
}

// ---------------------------------------------------------------------
// 產生交易的小工具（記帳表單、範本、待確認清單、匯入都會用到）
// ---------------------------------------------------------------------

/**
 * 分帳：總額裡「自己的部分」記支出，其餘轉進「應收款」。
 * 帳戶是外幣時，應收款（台幣）收到的金額用匯率換算。
 */
/**
 * 多人代墊：rest＝總額−自己的部分；fixed＝每個人自己填的金額（沒填是 null）。
 * 沒填的人平分剩下的錢（最後一個人吸收零頭）。回傳每個人的金額。
 */
export function splitShares(rest, fixed) {
  const autos = fixed.map((v, i) => (v == null ? i : -1)).filter((i) => i >= 0);
  const left = round2(Number(rest) - fixed.reduce((a, v) => a + (v ?? 0), 0));
  const share = autos.length ? round2(left / autos.length) : 0;
  return fixed.map((v, i) => {
    if (v != null) return round2(v);
    return i === autos[autos.length - 1] ? round2(left - share * (autos.length - 1)) : share;
  });
}

export function buildSplit({ accountId, total, mine, categoryId, occurredAt, note = '', friendsOweId, fxRate = 1, isException = false, counterparty = null, people = null }) {
  const others = round2(Number(total) - Number(mine));
  if (!(Number(total) > 0)) throw new Error('請輸入總額');
  if (Number(mine) < 0 || others < 0) throw new Error('自己的部分不能大於總額');
  const group = uid();
  const rows = [];
  if (Number(mine) > 0) {
    rows.push({
      id: uid(), type: 'expense', occurred_at: occurredAt, account_id: accountId, amount: round2(Number(mine)),
      fx_rate: fxRate, category_id: categoryId, note, is_exception: isException, group_id: group, source: 'split',
    });
  }
  // 幫好幾個人代墊：每個人一筆轉進應收款（應收款頁面按人分）
  const list = people?.length ? people : [{ name: counterparty, amount: others }];
  if (people?.length && Math.abs(round2(people.reduce((a, p) => a + Number(p.amount), 0)) - others) > 0.005) {
    throw new Error('每個人的金額加起來要等於總額減掉自己的部分');
  }
  for (const p of list) {
    const amt = round2(Number(p.amount));
    if (!(amt > 0)) continue;
    rows.push({
      id: uid(), type: 'transfer', occurred_at: occurredAt, account_id: accountId, amount: amt, fx_rate: fxRate,
      to_account_id: friendsOweId, to_amount: round2(amt * fxRate), to_fx_rate: 1,
      note: note ? `${note}（代墊）` : '代墊', is_exception: false, group_id: group, source: 'split', counterparty: (p.name || '').trim() || null,
    });
  }
  return rows;
}

/** 轉帳手續費：拆出一筆「其他支出-手續費」，parent_id 指向轉帳 */
export function buildFee({ transfer, fee, feeCategoryId }) {
  if (!(Number(fee) > 0)) return null;
  return {
    id: uid(), type: 'expense', occurred_at: transfer.occurred_at, account_id: transfer.account_id,
    amount: round2(Number(fee)), fx_rate: transfer.fx_rate ?? 1, category_id: feeCategoryId,
    note: '轉帳手續費', is_exception: false, parent_id: transfer.id, source: transfer.source ?? 'manual',
  };
}

// ---------------------------------------------------------------------
// 外幣

/** 信用卡刷外幣預設的海外交易手續費（%）；其他帳戶 0 */
export const foreignFeeOf = (account) => (account?.foreign_fee_pct != null ? Number(account.foreign_fee_pct)
  : account?.type === 'credit_card' ? 1.5 : 0);

/** 外幣 → 台幣：匯率 × (1 + 手續費%)，四捨五入到元 */
export const foreignToTwd = (amount, rate, feePct = 0) => (amount > 0 && rate > 0 ? Math.round(amount * rate * (1 + feePct / 100)) : null);

/**
 * 外幣帳戶的「換匯成本」匯率（移動平均）：換進來花了多少台幣 ÷ 拿到多少外幣。
 * 用在外幣現金花掉時 → 花掉的台幣＝當初換的台幣，不會因為匯率變動多算少算。
 * 只算 until（YYYY-MM-DD，含）以前的紀錄，excludeId 是正在修改的那筆。沒有換匯紀錄回傳 null。
 */
export function costRate(txns, account, until, excludeId = null) {
  if (!account || account.currency === 'TWD') return 1;
  const list = txns
    .filter((t) => t.id !== excludeId && (t.account_id === account.id || t.to_account_id === account.id) && localDate(t.occurred_at) <= until)
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
  let qty = 0; let cost = 0; let seen = false;
  for (const t of list) {
    const inflow = t.type === 'transfer' ? t.to_account_id === account.id : t.type === 'income';
    if (inflow) {
      const q = Number(t.type === 'transfer' ? t.to_amount : t.amount);
      const twd = Number(t.amount) * Number(t.fx_rate || 1); // 轉帳：轉出那邊付的台幣；收入：當天匯率
      if (q > 0) { qty += q; cost += twd; seen = true; }
    } else {
      const q = Number(t.amount);
      if (qty > 0) { const avg = cost / qty; qty -= q; cost -= q * avg; if (qty <= 1e-9) { qty = 0; cost = 0; } }
    }
  }
  return seen && qty > 0 ? cost / qty : null;
}

/**
 * 平攤：spread_months = N 的支出／收入，在統計裡拆成 N 筆、每月一筆（付款當月起算，日期同一天，月底自動調整）。
 * 帳戶餘額照原本那一筆算；這裡只給報表、預算、首頁本月收支、年度回顧用。
 * 拆出來的每筆帶 spread_of（原本那筆）和 spread_part（第幾期，從 1 算），金額最後一期補尾差。
 */
/**
 * 統計用的交易：平攤拆到各月、退款變成原支出分類的負支出（報表、預算、首頁收支、年度回顧都用這份）。
 * useExceptions=false（設定關掉例外）：全部當一般收支。
 */
export function statView(txns, { useExceptions = true } = {}) {
  const byId = new Map(txns.map((t) => [t.id, t]));
  const out = [];
  for (const t of expandSpread(txns)) {
    let x = t;
    if (t.refund_of) {
      const o = byId.get(t.refund_of);
      x = { ...t, type: 'expense', amount: -Number(t.amount), refund: true, is_exception: o ? !!o.is_exception : !!t.is_exception };
    }
    if (!useExceptions && x.is_exception) x = { ...x, is_exception: false };
    out.push(x);
  }
  return out;
}

/** 這筆支出已經退了多少（原支出帳戶幣別；退到別的帳戶用台幣換回來） */
export function refundedOf(original, txns) {
  let twd = 0;
  for (const t of txns) if (t.refund_of === original.id) twd += twdOf(t);
  const rate = Number(original.fx_rate || 1);
  return round2(twd / rate);
}

export function expandSpread(txns) {
  const out = [];
  for (const t of txns) {
    const n = Number(t.spread_months) || 0;
    if (n < 2 || t.type === 'transfer') { out.push(t); continue; }
    const total = Number(t.amount);
    const each = Math.floor((total / n) * 100) / 100;
    const base = new Date(t.occurred_at);
    for (let i = 0; i < n; i++) {
      const y = base.getFullYear(); const m = base.getMonth() + i;
      const last = new Date(y, m + 1, 0).getDate();
      const d = new Date(y, m, Math.min(base.getDate(), last), base.getHours(), base.getMinutes(), base.getSeconds());
      out.push({
        ...t, id: `${t.id}#${i + 1}`, occurred_at: d.toISOString(),
        amount: i === n - 1 ? round2(total - each * (n - 1)) : each,
        spread_of: t, spread_part: i + 1,
      });
    }
  }
  return out;
}
