// 整個 app 的資料中心：載入資料、算出餘額／淨資產／持股，提供所有「寫入」動作。
// 畫面只透過 useLedger() 拿資料、呼叫 actions，不直接碰後端。

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { TABLES, applyDelete, planDelete } from './data/relations.js';
import { friendlyError } from './data/errors.js';
import { OFFLINE_TABLES, applyOp, applyOps, flushOps, isNetworkError, readOutbox, stampRows, writeOutbox } from './data/outbox.js';
import { buildTree } from './lib/categories.js';
import { makeFx } from './lib/fx.js';
import { computeBalances, netWorth, netWorthSeries, buildSplit, buildFee, statView, refundedOf, uid } from './lib/ledger.js';
import { runFifo, makePriceBook, valuePositions, stockValueByAccount, tradeNetAmount, realizedTxnPlan, botTradeForm } from './lib/stocks.js';
import { dueOccurrences, rescheduleIndex, splitMine } from './lib/recurring.js';
import { prepaidEnd, renewedEnd } from './lib/subscriptions.js';
import { DEFAULT_SETTINGS, defaultAccountRows, defaultCategoryRows, missingSystemRows } from './lib/defaults.js';
import { CURRENCIES, round2 } from './lib/money.js';
import { addDays, startOfDayIso, todayStr } from './lib/dates.js';

const Ctx = createContext(null);
export const useLedger = () => useContext(Ctx);

const snapKey = (id) => `ledger.snapshot.${id}`;
const isNetwork = isNetworkError;

function mergeById(list, rows) {
  const key = (r) => r.id ?? r.user_id;
  const map = new Map(list.map((r) => [key(r), r]));
  rows.forEach((r) => map.set(key(r), r));
  return [...map.values()];
}

export const remember = {
  get(k, d = null) { try { return JSON.parse(localStorage.getItem(`ledger.pref.${k}`)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`ledger.pref.${k}`, JSON.stringify(v)); } catch { /* ignore */ } },
};

export function LedgerProvider({ backend, user, children }) {
  const [tables, setTables] = useState(null);
  const [shared, setShared] = useState({ fx_rates: [], stock_prices: [] });
  // 匯率、股價讀完了沒（讀完之前不要說「缺少匯率」）
  const [sharedReady, setSharedReady] = useState(false);
  const [status, setStatus] = useState({ loading: true, error: null, offline: false });
  const tablesRef = useRef(null);
  tablesRef.current = tables;
  const sharedRef = useRef(shared);
  sharedRef.current = shared;
  // 每次寫入都先算出新的資料，同步放進 tablesRef，下一個動作讀到的一定是最新的
  // writes 記錄寫入次數：背景重新載入時如果中途有寫入，就再載一次，避免剛記的帳被舊資料蓋掉
  const writes = useRef(0);
  const commit = (fn) => { writes.current += 1; const next = fn(tablesRef.current); tablesRef.current = next; setTables(next); };

  // ---------- 離線待上傳 ----------
  const statusRef = useRef(status);
  statusRef.current = status;
  const outbox = useRef(readOutbox(user.id));
  const [queued, setQueued] = useState(outbox.current.length);
  const setOutbox = (ops) => { outbox.current = ops; writeOutbox(user.id, ops); setQueued(ops.length); };
  /** 交易在沒網路（或前面還有沒傳完的）時先排隊；回傳 true 表示已排隊 */
  const shouldQueue = (table) => OFFLINE_TABLES.has(table) && (statusRef.current.offline || outbox.current.length > 0);
  const enqueue = (op) => {
    setOutbox([...outbox.current, op]);
    commit((t) => applyOp(t, op));
    flush();
  };
  const flushing = useRef(null);
  const flush = useCallback(() => {
    if (flushing.current || !outbox.current.length || backend.offline) return flushing.current;
    flushing.current = (async () => {
      try {
        while (outbox.current.length) {
          const ops = outbox.current;
          const { remaining, failed } = await flushOps(backend, ops);
          // 上傳期間又有新的排進來：保留新的
          const added = outbox.current.slice(ops.length);
          setOutbox([...remaining, ...added]);
          if (failed.length) {
            setStatus((s) => ({ ...s, warning: `有 ${failed.length} 筆離線記的帳上傳失敗：${friendlyError(failed[0].error)}` }));
          }
          if (remaining.length) return false;
        }
        if (statusRef.current.offline) setStatus((s) => ({ ...s, offline: false }));
        return true;
      } finally { flushing.current = null; }
    })();
    return flushing.current;
  }, [backend]);

  // ---------- 低階寫入（同步畫面上的資料） ----------
  const guard = (table) => {
    if (table && OFFLINE_TABLES.has(table)) return;
    if (statusRef.current.offline) throw new Error('離線中：記帳可以，其他設定要等有網路再改');
  };

  const insertRows = useCallback(async (table, rows, opts) => {
    guard(table);
    if (!rows.length) return [];
    const queue = () => {
      const stamped = stampRows(rows, user.id);
      enqueue({ op: 'insert', table, rows: stamped });
      const confirmed = new Set(stamped.map((r) => r.pending_item_id).filter(Boolean));
      if (confirmed.size) commit((t) => ({ ...t, pending_items: t.pending_items.map((p) => (confirmed.has(p.id) ? { ...p, status: 'confirmed' } : p)) }));
      return stamped;
    };
    if (shouldQueue(table)) return queue();
    let saved;
    try { saved = await backend.insert(table, rows, opts); } catch (e) {
      if (OFFLINE_TABLES.has(table) && isNetwork(e)) { setStatus((s) => ({ ...s, offline: true })); return queue(); }
      throw e;
    }
    commit((t) => {
      let next = { ...t, [table]: mergeById(t[table], saved) };
      // 資料庫觸發器會把確認過的待確認項目改成「已確認」，畫面同步一下
      const confirmed = new Set(saved.map((r) => r.pending_item_id).filter(Boolean));
      if (confirmed.size) {
        next = { ...next, pending_items: next.pending_items.map((p) => (confirmed.has(p.id) ? { ...p, status: 'confirmed' } : p)) };
      }
      return next;
    });
    return saved;
  }, [backend, status.offline]);

  const updateRow = useCallback(async (table, id, patch) => {
    guard(table);
    const queue = () => { enqueue({ op: 'update', table, id, patch }); return tablesRef.current[table].find((r) => r.id === id); };
    if (shouldQueue(table)) return queue();
    let row;
    try { row = await backend.update(table, id, patch); } catch (e) {
      if (OFFLINE_TABLES.has(table) && isNetwork(e)) { setStatus((s) => ({ ...s, offline: true })); return queue(); }
      throw e;
    }
    commit((t) => ({ ...t, [table]: mergeById(t[table], [row]) }));
    return row;
  }, [backend, status.offline]);

  const removeRows = useCallback(async (table, ids) => {
    guard(table);
    if (!ids.length) return;
    const plan = planDelete(tablesRef.current, table, ids);
    if (plan.blocked) throw new Error(plan.blocked);
    if (shouldQueue(table)) { enqueue({ op: 'remove', table, ids }); return; }
    try { await backend.remove(table, ids); } catch (e) {
      if (OFFLINE_TABLES.has(table) && isNetwork(e)) { setStatus((s) => ({ ...s, offline: true })); enqueue({ op: 'remove', table, ids }); return; }
      throw e;
    }
    commit((t) => applyDelete(t, plan));
  }, [backend, status.offline]);

  // ---------- 載入 ----------
  const loadShared = useCallback(async (t) => {
    // 常用幣別都載入（刷卡、記外幣時隨時可能用到），再加上帳戶、交易用到的
    const currencies = [...new Set([...CURRENCIES, ...t.accounts.map((a) => a.currency), ...t.stock_trades.map((x) => x.currency),
      ...t.transactions.map((x) => x.orig_currency).filter(Boolean)])].filter((c) => c !== 'TWD');
    const symbols = [...new Set(t.stock_trades.map((x) => x.symbol))];
    // 股價從第一筆股票交易開始（淨資產走勢要用當時的市價），沒有交易就只抓近一年
    const first = t.stock_trades.reduce((m, x) => (x.trade_date < m ? x.trade_date : m), addDays(todayStr(), -400));
    const since = addDays(first, -14);
    const sh = await backend.loadShared({ currencies, symbols, since });
    setShared(sh);
    setSharedReady(true);
    sharedRef.current = sh;
    return sh;
  }, [backend]);

  /** 第一次登入：建立設定、預設帳戶與分類；之後每次檢查系統項目還在 */
  async function bootstrap(t) {
    if (!t.profiles.length) {
      const created = await backend.insert('profiles', [{ settings: {} }], { ignoreDuplicates: true, onConflict: 'user_id' });
      if (created.length) {
        t.profiles = created;
        if (!t.accounts.length) t.accounts = await backend.insert('accounts', defaultAccountRows());
        if (!t.categories.length) t.categories = await backend.insert('categories', defaultCategoryRows());
      } else {
        return backend.loadAll(); // 另一台裝置剛好同時建好了
      }
    }
    const plan = missingSystemRows(t.accounts, t.categories);
    if (plan.insertAccounts.length) t.accounts = [...t.accounts, ...await backend.insert('accounts', plan.insertAccounts)];
    for (const u of plan.updateAccounts) t.accounts = mergeById(t.accounts, [await backend.update('accounts', u.id, u.patch)]);
    for (const u of plan.updateCategories) t.categories = mergeById(t.categories, [await backend.update('categories', u.id, u.patch)]);
    if (plan.insertCategories.length) t.categories = [...t.categories, ...await backend.insert('categories', plan.insertCategories)];
    return t;
  }

  /** 打開 app 時：把到期但還沒產生的固定收支補進待確認清單 */
  async function syncRecurring(t) {
    const today = todayStr();
    for (const rule of t.recurring_rules) {
      const due = dueOccurrences(rule, today);
      if (!due.length) continue;
      await insertRows('pending_items', due.map((o) => ({
        source: 'recurring', recurring_id: rule.id, occurrence_index: o.k, due_date: o.date, payload: {},
      })), { ignoreDuplicates: true, onConflict: 'recurring_id,due_date' });
      await updateRow('recurring_rules', rule.id, { next_index: due[due.length - 1].k + 1 });
    }
  }

  /** 賣出的已實現損益記進月收支（每次用 FIFO 重算，跟現有交易比對後只寫有變的） */
  async function syncRealized() {
    const t = tablesRef.current;
    const key = (k) => t.categories.find((c) => c.system_key === k)?.id;
    const fx = makeFx(sharedRef.current.fx_rates);
    const curOf = (id) => t.accounts.find((a) => a.id === id)?.currency;
    const plan = realizedTxnPlan({ trades: t.stock_trades, txns: t.transactions, gainCatId: key('stock_gain'), lossCatId: key('stock_loss'), rateFor: fx.rateOn, accountCurrency: curOf });
    if (plan.insert.length) await insertRows('transactions', plan.insert);
    for (const u of plan.update) await updateRow('transactions', u.id, u.patch);
    for (const l of plan.link) await updateRow('stock_trades', l.tradeId, { pnl_txn_id: l.txnId });
    if (plan.remove.length) await removeRows('transactions', plan.remove);
  }

  const load = useCallback(async () => {
    // 先用上次存在這台裝置的資料把畫面打開，再到背景抓最新的換上去
    let cached = null;
    if (backend.kind === 'supabase' && !tablesRef.current) {
      try { cached = JSON.parse(localStorage.getItem(snapKey(user.id)) || 'null'); } catch { /* ignore */ }
    }
    if (cached?.tables) {
      cached.tables = applyOps(cached.tables, outbox.current);
      tablesRef.current = cached.tables; setTables(cached.tables);
      sharedRef.current = cached.shared; setShared(cached.shared);
      if (cached.shared?.fx_rates?.length) setSharedReady(true);
      setStatus({ loading: false, refreshing: true, error: null, offline: false });
    } else if (!tablesRef.current) {
      setStatus((s) => ({ ...s, loading: true, error: null }));
    }
    try {
      // 先把離線時記的帳傳上去，再抓最新資料
      if (outbox.current.length && (await flush()) === false) throw new Error('offline');
      let t;
      for (let i = 0; i < 3; i++) {
        const before = writes.current;
        t = await backend.loadAll();
        if (writes.current === before) break;
      }
      t = await bootstrap(t);
      setTables(t);
      tablesRef.current = t;
      // 股價、匯率讀不到不影響記帳：顯示提醒，其他照常（固定收支、股票損益照樣同步）
      let sh = { fx_rates: [], stock_prices: [] };
      let warning = null;
      try { sh = await loadShared(t); } catch (e) { warning = `股價、匯率讀取失敗：${friendlyError(e)}`; console.error(e); }
      setStatus({ loading: false, refreshing: false, error: null, offline: false, warning });
      if (backend.kind === 'supabase') {
        try { localStorage.setItem(snapKey(user.id), JSON.stringify({ tables: t, shared: sh, at: Date.now() })); } catch { /* 太大就不存 */ }
      }
      await syncRecurring(t);
      await syncRealized();
    } catch (e) {
      let snap = null;
      try { snap = JSON.parse(localStorage.getItem(snapKey(user.id)) || 'null'); } catch { /* ignore */ }
      if (snap && isNetwork(e)) {
        const offTables = applyOps(snap.tables, outbox.current);
        tablesRef.current = offTables; setTables(offTables); setShared(snap.shared);
        setStatus({ loading: false, refreshing: false, error: null, offline: true, snapshotAt: snap.at });
      } else if (cached?.tables) {
        // 已經用快取打開了：不要整個畫面變錯誤頁，顯示提醒就好
        setStatus({ loading: false, refreshing: false, error: null, offline: false, warning: `更新失敗：${friendlyError(e)}` });
      } else {
        setStatus({ loading: false, error: friendlyError(e), offline: false });
      }
    }
  }, [backend, user?.id]);

  useEffect(() => { load(); }, [load]);

  // 開著的時候：每 10 分鐘更新股價；切回 app 時（超過 2 分鐘沒看）整份重新抓，別台裝置記的帳也會出現
  const lastLoad = useRef(Date.now());
  useEffect(() => {
    if (backend.kind !== 'supabase') return undefined;
    const prices = setInterval(() => {
      if (document.visibilityState === 'visible' && tablesRef.current) loadShared(tablesRef.current).catch(() => {});
    }, 10 * 60e3);
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastLoad.current < 2 * 60e3) return;
      lastLoad.current = Date.now();
      load();
    };
    document.addEventListener('visibilitychange', onVisible);
    // 網路回來：先上傳離線記的帳，再整份重新抓
    const onOnline = () => {
      if (backend.offline) { location.reload(); return; }
      lastLoad.current = Date.now();
      load();
    };
    window.addEventListener('online', onOnline);
    return () => { clearInterval(prices); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onOnline); };
  }, [backend, load, loadShared]);

  // ---------- 衍生資料 ----------
  const derived = useMemo(() => {
    if (!tables) return null;
    const accounts = [...tables.accounts].sort((a, b) => (a.sort_order - b.sort_order) || String(a.created_at).localeCompare(String(b.created_at)));
    const accById = new Map(accounts.map((a) => [a.id, a]));
    const tree = buildTree(tables.categories);
    const fx = makeFx(shared.fx_rates);
    const priceBook = makePriceBook(shared.stock_prices, tables.manual_prices);
    const balances = computeBalances(accounts, tables.transactions);
    const positions = runFifo(tables.stock_trades);
    const holdings = valuePositions(positions, priceBook, fx);
    const stockValue = stockValueByAccount(holdings);
    // 證券戶市值換成證券戶的幣別（台幣交割的美股戶顯示台幣）
    for (const [id, v] of stockValue) {
      const acc = accById.get(id);
      const rate = !acc || acc.currency === 'TWD' ? 1 : fx.latest(acc.currency);
      if (rate) v.native = Math.round((v.twd / rate) * 100) / 100;
    }
    // 股票成交日就算進持股，交割款要到交割日才扣；淨資產先把「已成交、待交割」的款項算進去，避免重複計算
    const today = todayStr();
    const tradeDateOf = new Map(tables.stock_trades.flatMap((t) => [[t.settlement_txn_id, t.trade_date], [t.pnl_txn_id, t.trade_date]]).filter(([id]) => id));
    const worthTxns = tables.transactions.map((t) => (tradeDateOf.has(t.id) ? { ...t, occurred_at: startOfDayIso(tradeDateOf.get(t.id)) } : t));
    const worthBalances = computeBalances(accounts, worthTxns.filter((t) => Date.parse(t.occurred_at) <= Date.now() || (tradeDateOf.get(t.id) ?? '9999') <= today), null);
    const unsettled = new Map(accounts.map((a) => [a.id, Math.round((worthBalances.get(a.id) - balances.get(a.id)) * 100) / 100]).filter(([, v]) => v !== 0));
    const worth = netWorth({ accounts, balances: worthBalances, fx, stockValue });
    const worthStocks = worth.rows.filter((r) => r.account.type === 'brokerage').reduce((x, r) => x + r.twd, 0);
    const worthNoStocks = Math.round((worth.total - worthStocks) * 100) / 100;
    const stockValueAt = (date) => stockValueByAccount(valuePositions(runFifo(tables.stock_trades, { until: date }), priceBook, fx, date));
    const stockStart = new Map();
    for (const t of tables.stock_trades) {
      const cur = stockStart.get(t.brokerage_account_id);
      if (!cur || t.trade_date < cur) stockStart.set(t.brokerage_account_id, t.trade_date);
    }
    const worthSeries = (monthKeys, includeStocks = true) => netWorthSeries({
      accounts, txns: worthTxns, monthKeys, fx, stockValueAt, includeStocks, stockStart,
    });
    const settings = { ...DEFAULT_SETTINGS, ...(tables.profiles[0]?.settings ?? {}) };
    // 設定關掉「例外」：統計全部當一般收支，首頁／報表也不再分含不含
    const useExc = settings.useExceptions !== false;
    const pending = tables.pending_items.filter((p) => p.status === 'pending').sort((a, b) => a.due_date.localeCompare(b.due_date));
    const txns = [...tables.transactions].sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
    // 統計用：平攤的支出拆到後面幾個月、退款變成負支出（報表、預算、首頁本月收支、年度回顧）
    const statTxns = statView(txns, { useExceptions: useExc }).sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
    return {
      ...tables, transactions: txns, statTxns, accounts, accById, tree, fx, priceBook, balances, positions, holdings,
      stockValue, worth, worthStocks, worthNoStocks, stockValueAt, worthSeries, settings, useExc, ratesReady: sharedReady, pending, unsettled, worthTxns,
      friendsOwe: accounts.find((a) => a.system_key === 'friends_owe'),
      feeCat: tree.bySystemKey('fee'), dividendCat: tree.bySystemKey('dividend'),
      rateFor: (currency, date) => fx.rateOn(currency, date),
    };
  }, [tables, shared, sharedReady]);

  // ---------- 動作 ----------
  const actions = useMemo(() => {
    if (!derived) return null;
    const d = derived;
    const T = () => tablesRef.current;

    /** 記帳表單存檔（新增或修改）。form.split = { mine } 代表分帳 */
    async function saveTxn(form, original) {
      const base = {
        type: form.type, occurred_at: form.occurred_at, account_id: form.account_id,
        amount: round2(Number(form.amount)), fx_rate: Number(form.fx_rate) || 1,
        note: (form.note ?? '').trim(), is_exception: !!form.is_exception,
      };
      if (form.counterparty !== undefined || original?.counterparty) base.counterparty = form.counterparty || null;
      // 平攤 N 個月（只影響統計）
      if (form.spread_months !== undefined || original?.spread_months) {
        const n = Math.round(Number(form.spread_months) || 0);
        base.spread_months = form.type !== 'transfer' && n >= 2 ? Math.min(n, 60) : null;
      }
      // 台幣帳戶付外幣：留原本的外幣金額
      const orig = form.type !== 'transfer' && form.orig_currency && Number(form.orig_amount) > 0;
      if (orig || original?.orig_currency) {
        base.orig_currency = orig ? form.orig_currency : null;
        base.orig_amount = orig ? round2(Number(form.orig_amount)) : null;
      }
      if (form.type === 'transfer') {
        Object.assign(base, { to_account_id: form.to_account_id, to_amount: round2(Number(form.to_amount)), to_fx_rate: Number(form.to_fx_rate) || 1, category_id: null });
      } else {
        Object.assign(base, { category_id: form.category_id, to_account_id: null, to_amount: null, to_fx_rate: null });
      }
      const fee = Number(form.fee) || 0;
      if (!original) {
        let rows;
        if (form.split && form.type === 'expense') {
          rows = buildSplit({
            accountId: base.account_id, total: base.amount, mine: Number(form.split.mine), categoryId: base.category_id,
            occurredAt: base.occurred_at, note: base.note, friendsOweId: d.friendsOwe.id, fxRate: base.fx_rate, isException: base.is_exception,
            counterparty: base.counterparty, people: form.split.people ?? null,
          });
          if (base.spread_months) rows.filter((r) => r.type === 'expense').forEach((r) => { r.spread_months = base.spread_months; });
          rows[0].pending_item_id = form.pending_item_id ?? null; // 固定收支分帳：確認待確認項目
        } else {
          const row = { id: uid(), ...base, source: form.source ?? 'manual', pending_item_id: form.pending_item_id ?? null };
          rows = [row];
          if (form.type === 'transfer' && fee > 0) rows.push(buildFee({ transfer: row, fee, feeCategoryId: d.feeCat.id }));
        }
        await insertRows('transactions', rows);
        // 刷卡自動記帳：記住「銀行消費類別 → 你的分類」，下次同類別自動帶入
        const p = form.pending_item_id && T().pending_items.find((x) => x.id === form.pending_item_id);
        const bc = p?.source === 'card' ? p.payload?.bank_category : null;
        if (bc && base.category_id && (d.settings.bankCatMap ?? {})[bc] !== base.category_id) {
          await updateSettings({ bankCatMap: { ...(d.settings.bankCatMap ?? {}), [bc]: base.category_id } });
        }
      } else {
        const refunds = T().transactions.filter((t) => t.refund_of === original.id);
        if (refunds.length && form.type !== 'expense') throw new Error('這筆有退款，不能改成收入或轉帳');
        await updateRow('transactions', original.id, base);
        // 退款跟著原支出的分類
        for (const r of refunds) if (r.category_id !== base.category_id) await updateRow('transactions', r.id, { category_id: base.category_id });
        const child = T().transactions.find((t) => t.parent_id === original.id);
        if (form.type === 'transfer' && fee > 0) {
          if (child) await updateRow('transactions', child.id, { amount: round2(fee), occurred_at: base.occurred_at, account_id: base.account_id, fx_rate: base.fx_rate });
          else await insertRows('transactions', [buildFee({ transfer: { ...original, ...base }, fee, feeCategoryId: d.feeCat.id })]);
        } else if (child) await removeRows('transactions', [child.id]);
      }
      remember.set('lastAccount', base.account_id);
      if (base.category_id) remember.set(`lastCategory.${base.type}`, base.category_id);
    }

    /** 退款：記成退回帳戶的收入、分類沿用原支出；統計時當成原分類的負支出。refund 有值就是修改 */
    async function saveRefund(form, refund) {
      const o = form.original;
      const amount = round2(Number(form.amount));
      if (!(amount > 0)) throw new Error('請輸入退款金額');
      const acc = d.accById.get(form.account_id);
      if (!acc) throw new Error('請選擇退回帳戶');
      let fx = 1;
      if (form.account_id === o.account_id) fx = Number(o.fx_rate) || 1;
      else if (acc.currency !== 'TWD') {
        fx = d.rateFor(acc.currency, form.occurred_at.slice(0, 10)) ?? d.fx.latest(acc.currency);
        if (!fx) throw new Error(`找不到 ${acc.currency} 匯率`);
      }
      const others = T().transactions.filter((t) => t.refund_of === o.id && t.id !== refund?.id);
      const left = round2(Number(o.amount) - refundedOf(o, others));
      const asOrig = round2((amount * fx) / (Number(o.fx_rate) || 1));
      if (asOrig > left + 0.005) throw new Error(`最多只能再退 ${left}`);
      const row = {
        type: 'income', refund_of: o.id, category_id: o.category_id, account_id: acc.id, amount, fx_rate: fx,
        occurred_at: form.occurred_at, note: (form.note ?? '').trim(), is_exception: !!o.is_exception,
        to_account_id: null, to_amount: null, to_fx_rate: null,
      };
      if (refund) await updateRow('transactions', refund.id, row);
      else await insertRows('transactions', [{ id: uid(), ...row, source: 'manual' }]);
    }

    /** 刪交易：分帳的兩筆一起刪；轉帳的手續費由資料庫一起刪 */
    async function deleteTxn(t) {
      const ids = t.group_id ? T().transactions.filter((x) => x.group_id === t.group_id).map((x) => x.id) : [t.id];
      await removeRows('transactions', ids);
    }

    async function saveAccount(form, original) {
      const row = {
        name: form.name.trim(), type: form.type, currency: form.currency, icon: form.icon || null,
        opening_balance: round2(Number(form.opening_balance) || 0), hidden: !!form.hidden,
      };
      // 海外交易手續費：空白＝預設（信用卡 1.5%）
      const fee = form.foreign_fee_pct === '' || form.foreign_fee_pct == null ? null : Number(form.foreign_fee_pct);
      if (fee != null && !(fee >= 0 && fee <= 10)) throw new Error('海外交易手續費請填 0～10');
      if (form.type === 'credit_card' || original?.foreign_fee_pct != null) row.foreign_fee_pct = form.type === 'credit_card' ? fee : null;
      // 刷卡自動記帳對應的卡：末四碼、錢包卡片名稱
      if (form.card_text !== undefined) {
        const keys = [...new Set(String(form.card_text).split(/[、,，;；\n]+/).map((x) => x.trim()).filter(Boolean))];
        if (keys.length > 20) throw new Error('卡片最多 20 個');
        if (keys.length || original?.card_keys?.length) row.card_keys = keys;
      }
      // 同名檢查（加密帳號的名稱在資料庫是亂碼，資料庫擋不到，要在這裡擋）
      if (T().accounts.some((a) => a.id !== original?.id && a.name === row.name)) throw new Error('已經有同名的帳戶');
      if (original) return updateRow('accounts', original.id, row);
      return (await insertRows('accounts', [{ ...row, sort_order: d.accounts.length }]))[0];
    }

    async function saveCategory(form, original) {
      const row = { name: form.name.trim(), parent_id: form.parent_id || null, kind: form.kind, archived: !!form.archived, icon: form.icon || null };
      if (T().categories.some((c) => c.id !== original?.id && c.name === row.name && c.kind === row.kind && (c.parent_id ?? null) === row.parent_id)) {
        throw new Error('同一層已經有同名的分類');
      }
      if (original) return updateRow('categories', original.id, row);
      return (await insertRows('categories', [{ ...row, sort_order: 50 }]))[0];
    }

    async function saveTemplate(form, original) {
      const row = {
        name: form.name.trim(), mode: form.mode, type: form.type, account_id: form.account_id || null,
        to_account_id: form.type === 'transfer' ? form.to_account_id || null : null,
        category_id: form.type === 'transfer' ? null : form.category_id || null,
        amount: form.amount === '' || form.amount == null ? null : round2(Number(form.amount)),
        note: (form.note ?? '').trim(), is_exception: !!form.is_exception,
      };
      if (original) return updateRow('templates', original.id, row);
      return (await insertRows('templates', [row]))[0];
    }

    /** 一鍵範本直接記帳（用現在時間、自動帶匯率） */
    async function useInstantTemplate(tpl) {
      const acc = d.accById.get(tpl.account_id);
      const to = d.accById.get(tpl.to_account_id);
      const today = todayStr();
      const rate = d.rateFor(acc.currency, today);
      if (rate == null) throw new Error(`${acc.currency} 找不到匯率，請用一般記帳手動填`);
      const form = {
        type: tpl.type, amount: tpl.amount, account_id: tpl.account_id, category_id: tpl.category_id,
        occurred_at: new Date().toISOString(), note: tpl.note, is_exception: tpl.is_exception, fx_rate: rate, source: 'template',
      };
      if (tpl.type === 'transfer') {
        const toRate = d.rateFor(to.currency, today);
        if (toRate == null) throw new Error(`${to.currency} 找不到匯率，請用一般記帳手動填`);
        Object.assign(form, { to_account_id: to.id, to_fx_rate: toRate, to_amount: round2(tpl.amount * rate / toRate) });
      }
      await saveTxn(form);
    }

    async function saveRecurring(form, original) {
      const row = {
        name: form.name.trim(), type: form.type, account_id: form.account_id,
        to_account_id: form.type === 'transfer' ? form.to_account_id : null,
        category_id: form.type === 'transfer' ? null : form.category_id,
        amount: round2(Number(form.amount)), note: (form.note ?? '').trim(),
        interval_unit: form.interval_unit, interval_count: Number(form.interval_count) || 1,
        start_date: form.start_date, end_date: form.end_date || null, active: !!form.active,
        split: form.type === 'expense' && form.split ? form.split : null,
      };
      let saved;
      if (original) {
        // 改了起始日或週期：還沒確認的待確認是照舊日期產生的，刪掉；
        // 之後從「已確認／跳過的最後一天」之後、而且不早於今天的那一次重新開始
        const changed = original.start_date !== row.start_date || original.interval_unit !== row.interval_unit
          || Number(original.interval_count) !== row.interval_count;
        if (changed) {
          const items = T().pending_items.filter((p) => p.recurring_id === original.id);
          const stale = items.filter((p) => p.status === 'pending').map((p) => p.id);
          if (stale.length) await removeRows('pending_items', stale);
          row.next_index = rescheduleIndex(row, items.filter((p) => p.status !== 'pending').map((p) => p.due_date), todayStr());
        }
        saved = await updateRow('recurring_rules', original.id, row);
      } else saved = (await insertRows('recurring_rules', [row]))[0];
      await syncRecurring({ ...T(), recurring_rules: [saved] });
      // 標成訂閱的：名稱、金額、帳戶、分類跟著固定收支走
      for (const s of T().subscriptions.filter((x) => x.recurring_id === saved.id)) {
        await updateRow('subscriptions', s.id, { name: saved.name.slice(0, 40), amount: saved.amount, account_id: saved.account_id, category_id: saved.category_id ?? s.category_id, end_date: saved.end_date ?? null });
      }
      if (form.subscription !== undefined && saved.type === 'expense') await setRecurringSubscription(saved, !!form.subscription);
      return saved;
    }

    /** 確認待確認項目（固定收支一鍵確認；外幣找不到匯率時請畫面改用表單） */
    async function confirmRecurring(item) {
      const rule = T().recurring_rules.find((r) => r.id === item.recurring_id);
      if (!rule) throw new Error('找不到這個固定收支');
      const acc = d.accById.get(rule.account_id);
      const rate = d.rateFor(acc.currency, item.due_date);
      if (rate == null) throw new Error('NEED_FORM');
      const form = {
        type: rule.type, amount: rule.amount, account_id: rule.account_id, category_id: rule.category_id,
        occurred_at: startOfDayIso(item.due_date), note: rule.note || rule.name, is_exception: false, fx_rate: rate,
        source: 'recurring', pending_item_id: item.id,
      };
      if (rule.split && rule.type === 'expense') {
        form.split = { mine: splitMine(rule.amount, rule.split) };
        form.counterparty = rule.split.who || null;
      }
      if (rule.type === 'transfer') {
        const to = d.accById.get(rule.to_account_id);
        const toRate = d.rateFor(to.currency, item.due_date);
        if (toRate == null) throw new Error('NEED_FORM');
        Object.assign(form, { to_account_id: to.id, to_fx_rate: toRate, to_amount: round2(rule.amount * rate / toRate) });
      }
      await saveTxn(form);
    }

    const skipPending = (item) => updateRow('pending_items', item.id, { status: 'skipped' });

    /** 股票成交：寫成交紀錄，並在交割日產生交割戶扣款／入帳（轉帳，不算收支） */
    async function saveTrade(form, original) {
      const trade = {
        brokerage_account_id: form.brokerage_account_id, market: form.market, symbol: form.symbol.trim().toUpperCase(),
        name: (form.name ?? '').trim(), kind: form.kind, side: form.side, trade_date: form.trade_date,
        settle_date: form.side === 'opening' ? null : form.settle_date || null,
        shares: Number(form.shares), price: Number(form.price), fee: Number(form.fee) || 0, tax: Number(form.tax) || 0,
        currency: form.currency, settlement_account_id: form.side === 'opening' ? null : form.settlement_account_id || null,
        settle_amount: null, order_no: form.order_no?.trim() || null, note: (form.note ?? '').trim(),
      };
      let txn = null;
      if (trade.settlement_account_id) {
        const net = tradeNetAmount(trade);
        const settleAcc = d.accById.get(trade.settlement_account_id);
        const date = trade.settle_date || trade.trade_date;
        const settleRate = settleAcc.currency === 'TWD' ? 1 : d.rateFor(settleAcc.currency, date);
        const typed = Number(form.settle_amount) || 0; // 對帳單上實際扣／入的金額（交割戶幣別）
        const tradeRate = trade.currency === 'TWD' ? 1
          : d.rateFor(trade.currency, date) ?? (typed && settleRate && net ? (typed * settleRate) / net : null);
        if (!tradeRate || !settleRate) throw new Error(`找不到 ${trade.currency} 匯率，請填實際扣款／入帳金額`);
        const settleAmount = settleAcc.currency === trade.currency ? net : round2(typed || net * tradeRate / settleRate);
        // 證券戶那一邊用證券戶的幣別記（台幣證券戶裡的美股 → 記台幣）
        const brkAcc = d.accById.get(trade.brokerage_account_id);
        const brkSame = brkAcc.currency === trade.currency;
        const brkRate = brkSame ? tradeRate : brkAcc.currency === settleAcc.currency ? settleRate : (d.rateFor(brkAcc.currency, date) ?? tradeRate);
        const brkAmount = brkSame ? net : brkAcc.currency === settleAcc.currency ? settleAmount : round2(net * tradeRate / brkRate);
        trade.settle_amount = settleAmount;
        const label = `${trade.side === 'buy' ? '買進' : '賣出'} ${trade.symbol}${trade.name ? ` ${trade.name}` : ''} ${trade.shares} 股`;
        txn = trade.side === 'buy'
          ? { account_id: settleAcc.id, amount: settleAmount, fx_rate: settleRate, to_account_id: trade.brokerage_account_id, to_amount: brkAmount, to_fx_rate: brkRate }
          : { account_id: trade.brokerage_account_id, amount: brkAmount, fx_rate: brkRate, to_account_id: settleAcc.id, to_amount: settleAmount, to_fx_rate: settleRate };
        Object.assign(txn, { type: 'transfer', category_id: null, occurred_at: startOfDayIso(date), note: label, source: 'stock', is_exception: false });
      }
      if (!original) {
        const [t] = txn ? await insertRows('transactions', [{ id: uid(), ...txn }]) : [null];
        let saved;
        try {
          saved = (await insertRows('stock_trades', [{ ...trade, settlement_txn_id: t?.id ?? null, pending_item_id: form.pending_item_id ?? null }]))[0];
        } catch (e) {
          if (t) await removeRows('transactions', [t.id]);
          throw e;
        }
        await syncRealized();
        return saved;
      }
      let txnId = original.settlement_txn_id;
      if (txn && txnId) await updateRow('transactions', txnId, txn);
      else if (txn) txnId = (await insertRows('transactions', [{ id: uid(), ...txn }]))[0].id;
      else if (txnId) { await removeRows('transactions', [txnId]); txnId = null; }
      const saved = await updateRow('stock_trades', original.id, { ...trade, settlement_txn_id: txnId });
      await syncRealized();
      return saved;
    }

    async function deleteTrade(trade) {
      const ids = [trade.settlement_txn_id, trade.pnl_txn_id].filter(Boolean);
      await removeRows('stock_trades', [trade.id]);
      if (ids.length) await removeRows('transactions', ids);
      await syncRealized(); // 刪掉一筆買進，後面賣出的成本會變
    }

    /** 股利：實拿金額記成收入「投資收入-股利」，總額與預扣存在股利紀錄 */
    async function saveDividend(form, original) {
      const gross = round2(Number(form.gross)); const withholding = round2(Number(form.withholding) || 0);
      const nhi = round2(Number(form.nhi_premium) || 0);
      const net = round2(gross - withholding - nhi);
      if (net < 0) throw new Error('預扣稅＋二代健保不能大於股利總額');
      const dep = d.accById.get(form.deposit_account_id);
      const rateDiv = d.rateFor(form.currency, form.pay_date);
      const rateDep = d.rateFor(dep.currency, form.pay_date);
      if (rateDiv == null || rateDep == null) throw new Error('找不到當天匯率');
      const amount = dep.currency === form.currency ? net : round2(net * rateDiv / rateDep);
      const txn = {
        type: 'income', occurred_at: startOfDayIso(form.pay_date), account_id: dep.id, amount, fx_rate: rateDep,
        category_id: d.dividendCat.id, note: `${form.symbol} 股利`, source: 'dividend', is_exception: false,
        to_account_id: null, to_amount: null, to_fx_rate: null,
      };
      const div = {
        brokerage_account_id: form.brokerage_account_id, market: form.market, symbol: form.symbol.trim().toUpperCase(),
        pay_date: form.pay_date, gross, withholding, nhi_premium: nhi, currency: form.currency, note: (form.note ?? '').trim(),
      };
      if (original) {
        await updateRow('transactions', original.transaction_id, txn);
        return updateRow('dividends', original.id, div);
      }
      const [t] = await insertRows('transactions', [{ id: uid(), ...txn, pending_item_id: form.pending_item_id ?? null }]);
      try {
        return (await insertRows('dividends', [{ ...div, transaction_id: t.id }]))[0];
      } catch (e) { await removeRows('transactions', [t.id]); throw e; }
    }

    const deleteDividend = (div) => removeRows('transactions', [div.transaction_id]);

    /** 排序：照 ids 的順序把 sort_order 設成 0, 1, 2…（只寫有變的） */
    async function reorder(table, ids) {
      for (let i = 0; i < ids.length; i++) {
        const r = T()[table].find((x) => x.id === ids[i]);
        if (r && r.sort_order !== i) await updateRow(table, ids[i], { sort_order: i });
      }
    }

    async function saveManualPrice({ market, symbol, price_date, close }) {
      // 同一天已經有就更新（加密帳號的代號在資料庫是亂碼，不能靠資料庫比對）
      const old = T().manual_prices.find((p) => p.market === market && p.symbol === symbol && p.price_date === price_date);
      if (old) return updateRow('manual_prices', old.id, { close: Number(close) });
      return (await insertRows('manual_prices', [{ market, symbol, price_date, close: Number(close) }], { onConflict: 'user_id,market,symbol,price_date' }))[0];
    }

    /** 分類「一律算例外」：開關設定，applyPast 時把過去還沒標例外的也一起改 */
    async function setCategoryException(catId, on, applyPast = false) {
      const cur = d.settings.exceptionCats ?? [];
      const next = on ? [...new Set([...cur, catId])] : cur.filter((x) => x !== catId);
      await updateSettings({ exceptionCats: next });
      if (!on || !applyPast) return 0;
      const ids = pastNotException(catId).map((t) => t.id);
      if (!ids.length) return 0;
      guard();
      const saved = await backend.updateMany('transactions', ids, { is_exception: true });
      commit((t) => ({ ...t, transactions: mergeById(t.transactions, saved) }));
      return saved.length;
    }

    /** 這個分類（含子分類）過去還沒標例外的支出 */
    function pastNotException(catId) {
      const set = d.tree.descendants(catId);
      return T().transactions.filter((t) => t.type !== 'transfer' && set.has(t.category_id) && !t.is_exception);
    }

    async function updateSettings(patch) {
      const p = T().profiles[0];
      return updateRow('profiles', p.user_id, { settings: { ...(p.settings ?? {}), ...patch } });
    }

    /** 大量寫入（匯入用），每 500 筆回報進度 */
    async function bulkInsert(table, rows, onProgress) {
      guard();
      const out = [];
      for (let i = 0; i < rows.length; i += 500) {
        out.push(...await backend.insert(table, rows.slice(i, i + 500)));
        onProgress?.(Math.min(rows.length, i + 500), rows.length);
      }
      commit((t) => ({ ...t, [table]: mergeById(t[table], out) }));
      return out;
    }

    /**
     * 查帳機器人送來的成交：照「記一筆成交」存好。
     * 用小樹點數折抵的，交割戶會被扣一筆轉帳，另外記一筆收入「點數折抵」把它補回來。
     */
    async function applyBrokerPending(item) {
      const p = item.payload ?? {};
      // 股息：記成股利（交割戶收入）；預扣稅＝總額－實拿
      if (p.kind === 'dividend') {
        return saveDividend({
          brokerage_account_id: p.brokerage_account_id, market: p.market, symbol: p.symbol, pay_date: p.pay_date,
          gross: p.gross, withholding: round2(Number(p.gross) - Number(p.net)), nhi_premium: 0, currency: p.currency,
          deposit_account_id: p.settlement_account_id, note: '查帳機器人', pending_item_id: item.id,
        });
      }
      const saved = await saveTrade(botTradeForm(p, item.id, d.settings));
      const points = Number(p.points) || 0;
      if (points > 0 && saved.settlement_account_id) {
        let cat = d.categories.find((c) => c.kind === 'income' && !c.archived && c.name === '點數折抵');
        if (!cat) [cat] = await insertRows('categories', [{ id: uid(), kind: 'income', name: '點數折抵', parent_id: null, sort_order: 99 }]);
        await insertRows('transactions', [{
          id: uid(), type: 'income', occurred_at: startOfDayIso(saved.settle_date || saved.trade_date), account_id: saved.settlement_account_id,
          amount: points, fx_rate: 1, category_id: cat.id, note: `小樹點數折抵 ${saved.symbol}`, source: 'stock', is_exception: false,
        }]);
      }
      return saved;
    }

    // ---------- 訂閱 ----------
    /** 一次付：記一筆支出（平攤 N 個月），到期日＝起算日＋N 個月的前一天 */
    async function paySubscription(sub, { date, amount }) {
      const acc = d.accById.get(sub.account_id);
      const rate = acc.currency === 'TWD' ? 1 : d.rateFor(acc.currency, date);
      if (rate == null) throw new Error(`找不到 ${acc.currency} 匯率`);
      await saveTxn({
        type: 'expense', amount, account_id: sub.account_id, category_id: sub.category_id, occurred_at: startOfDayIso(date),
        note: `${sub.name}（${sub.period_months} 個月）`, is_exception: false, fx_rate: rate,
        spread_months: sub.period_months >= 2 ? sub.period_months : null, source: 'manual',
      });
    }

    async function saveSubscription(form, original) {
      const row = {
        name: form.name.trim(), billing: form.billing, amount: round2(Number(form.amount)),
        period_months: form.billing === 'prepaid' ? Math.max(1, Math.round(Number(form.period_months) || 1)) : 1,
        account_id: form.account_id, category_id: form.category_id, start_date: form.start_date, note: (form.note ?? '').trim(),
      };
      if (original) {
        // 每月扣款：金額、帳戶、分類同步到固定收支（之後的扣款才會用新的）
        if (original.recurring_id && row.billing === 'monthly') {
          const rule = T().recurring_rules.find((r) => r.id === original.recurring_id);
          if (rule) await updateRow('recurring_rules', rule.id, { name: row.name, amount: row.amount, account_id: row.account_id, category_id: row.category_id });
        }
        return updateRow('subscriptions', original.id, { ...row, start_date: original.start_date });
      }
      if (row.billing === 'monthly') {
        const rule = await saveRecurring({
          name: row.name, type: 'expense', account_id: row.account_id, category_id: row.category_id, amount: row.amount,
          note: '訂閱', interval_unit: 'month', interval_count: 1, start_date: row.start_date, end_date: '', active: true,
        });
        return (await insertRows('subscriptions', [{ ...row, recurring_id: rule.id, end_date: null }]))[0];
      }
      if (form.record !== false) await paySubscription(row, { date: row.start_date, amount: row.amount });
      return (await insertRows('subscriptions', [{ ...row, recurring_id: null, end_date: prepaidEnd(row.start_date, row.period_months) }]))[0];
    }

    /** 停訂（每月扣款）：固定收支設結束日，之後不再產生 */
    async function stopSubscription(sub, date) {
      if (sub.recurring_id) await updateRow('recurring_rules', sub.recurring_id, { end_date: date });
      return updateRow('subscriptions', sub.id, { end_date: date });
    }

    /** 重新訂閱（每月扣款）：固定收支從新的日期再開始 */
    async function restartSubscription(sub, date) {
      const rule = T().recurring_rules.find((r) => r.id === sub.recurring_id);
      if (rule) await saveRecurring({ ...rule, amount: String(rule.amount), start_date: date, end_date: '', active: true }, rule);
      else {
        const r = await saveRecurring({
          name: sub.name, type: 'expense', account_id: sub.account_id, category_id: sub.category_id, amount: sub.amount,
          note: '訂閱', interval_unit: 'month', interval_count: 1, start_date: date, end_date: '', active: true,
        });
        await updateRow('subscriptions', sub.id, { recurring_id: r.id });
      }
      return updateRow('subscriptions', sub.id, { end_date: null, start_date: date });
    }

    /** 續訂（一次付）：再記一筆，到期日往後延 */
    async function renewSubscription(sub, { date, amount, months }) {
      const m = Math.max(1, Math.round(Number(months) || sub.period_months));
      const next = { ...sub, period_months: m, amount: round2(Number(amount)) };
      await paySubscription(next, { date, amount: next.amount });
      return updateRow('subscriptions', sub.id, { amount: next.amount, period_months: m, end_date: renewedEnd(sub, date, m) });
    }

    /** 固定收支標成訂閱／取消標記（取消只拿掉訂閱，固定收支照舊） */
    async function setRecurringSubscription(rule, on) {
      const linked = T().subscriptions.filter((s) => s.recurring_id === rule.id);
      if (on && !linked.length) {
        if (rule.type !== 'expense') throw new Error('只有支出的固定收支可以當訂閱');
        return (await insertRows('subscriptions', [{
          name: rule.name.slice(0, 40), billing: 'monthly', amount: rule.amount, period_months: 1, account_id: rule.account_id,
          category_id: rule.category_id, recurring_id: rule.id, start_date: rule.start_date, end_date: rule.end_date ?? null, note: '',
        }]))[0];
      }
      if (!on && linked.length) await removeRows('subscriptions', linked.map((s) => s.id));
      return null;
    }

    /** 刪除訂閱：已記的帳不動；每月扣款的固定收支一起刪（還沒確認的待確認項目也會刪） */
    async function deleteSubscription(sub) {
      await removeRows('subscriptions', [sub.id]);
      if (sub.recurring_id) await removeRows('recurring_rules', [sub.recurring_id]);
    }

    return {
      saveSubscription, setRecurringSubscription, stopSubscription, restartSubscription, renewSubscription, deleteSubscription,
      applyBrokerPending,
      setCategoryException, pastNotException,
      saveTxn, saveRefund, deleteTxn, saveAccount, saveCategory, saveTemplate, useInstantTemplate, saveRecurring,
      confirmRecurring, skipPending, saveTrade, deleteTrade, saveDividend, deleteDividend, saveManualPrice,
      updateSettings, bulkInsert, insertRows, updateRow, removeRows, reorder, reload: load,
    };
  }, [derived, insertRows, updateRow, removeRows, load]);

  // 查帳機器人送來、資料齊全的券商成交：打開 app 時自動入帳（失敗的留在待確認讓人檢查）
  const autoTried = useRef(new Set());
  useEffect(() => {
    if (!derived || !actions || backend.kind !== 'supabase') return;
    const todo = derived.pending.filter((p) => p.source === 'broker' && p.payload?.auto && !autoTried.current.has(p.id));
    if (!todo.length) return;
    todo.forEach((p) => autoTried.current.add(p.id));
    (async () => {
      for (const p of todo.sort((a, b) => String(a.payload.trade_date).localeCompare(String(b.payload.trade_date)))) {
        try { await actions.applyBrokerPending(p); } catch (e) { console.warn('查帳機器人成交自動入帳失敗', p.id, e); }
      }
    })();
  }, [derived, actions, backend.kind]);

  // 股票頁開著時每分鐘重讀股價（排程盤中每 10 分鐘寫一次）
  const refreshPrices = useCallback(() => (tablesRef.current ? loadShared(tablesRef.current) : Promise.resolve()), [loadShared]);

  const fullStatus = useMemo(() => ({ ...status, queued }), [status, queued]);
  const value = useMemo(() => ({ backend, user, status: fullStatus, data: derived, actions, refreshPrices }), [backend, user, fullStatus, derived, actions, refreshPrices]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export { TABLES };
